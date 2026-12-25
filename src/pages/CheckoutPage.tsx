import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  Banknote,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  CreditCard,
  Info,
  Loader2,
  Lock,
  MapPin,
  Package,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Tag,
  Truck,
  X,
} from "lucide-react";
import type {
  PaymentMethod,
  PaymentOption,
  ShippingCalculationResult,
} from "../../shared/shippingTypes";
import { normalizePaymentMethodLabel } from "../../shared/paymentTypes";
import { RouteSkeleton } from "../components/RouteSkeleton";
import { formatPrice, formatWeightGrams, INDIAN_STATES } from "../data/products";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import {
  attachRazorpayOrderToPendingOrder,
  confirmPendingOrderAtomically,
  deriveRazorpayOrderDocId,
  fetchCustomerOrders,
  fetchUserAddresses,
  findExistingOrderByRazorpayPaymentId,
  markPendingOrderFailed,
  saveUserAddress,
  type CustomerAddress,
} from "../services/firebaseStore";
import { ArrowLeftIcon, ArrowRightIcon } from "../components/Icons";
import { ResilientImage } from "../components/ResilientImage";
import {
  calculateShippingApi,
  createPendingPrepaidOrderServerApi,
  placeCodOrderServerApi,
  submitOrderApi,
} from "../services/shippingApi";
import {
  fetchRazorpayStatus,
  openRazorpayPaymentFlow,
  type RazorpayFlowError,
  type RazorpayStatusResponse,
} from "../services/razorpayClient";
import {
  checkRazorpayPaymentStatusApi,
  clearPendingPaymentRecovery,
  createPaymentAttempt,
  generatePaymentAttemptId,
  linkPaymentAttemptToOrder,
  loadPendingPaymentRecovery,
  recordClientPaymentAttemptFailed,
  saveLastPaymentSession,
  savePendingPaymentRecovery,
  savePendingVerificationSession,
  updatePaymentAttemptOutcome,
  updatePendingPaymentRecovery,
  type PendingPaymentRecoveryRecord,
} from "../services/paymentStore";
import {
  AuthSessionError,
  buildInvalidSessionLoginUrl,
  classifyInvalidAuthError,
} from "../utils/authSession";

interface FormState {
  email: string;
  phone: string;
  firstName: string;
  lastName: string;
  address: string;
  apartment: string;
  city: string;
  state: string;
  postal: string;
}

type FormErrors = Partial<Record<keyof FormState, string>>;

const CHECKOUT_STEPS = [
  { id: "bag", label: "Bag" },
  { id: "delivery", label: "Delivery" },
  { id: "payment", label: "Payment" },
  { id: "confirmation", label: "Confirmation" },
] as const;

export function CheckoutPage() {
  const {
    products,
    cartLines,
    cartReady,
    itemCount,
    subtotal,
    freeShippingThreshold,
    freeShippingLabel,
    shippingConfig,
    savedPincode,
    setSavedPincode,
    navigate,
    closeDrawer,
    completeOrder,
    showToast,
  } = useCart();
  const {
    user,
    isVerified,
    profile,
    loginWithGoogle,
    resendVerificationEmail,
    refreshAuthUser,
    verifyActiveAuthSession,
    forceInvalidateSession,
  } = useAuth();

  const empty = itemCount === 0 || cartLines.length === 0;
  useRevealObserver(`checkout-${empty}`);

  const [form, setForm] = useState<FormState>(() => {
    const nameParts = (profile?.displayName || user?.displayName || "").trim().split(/\s+/);
    return {
      email: user?.email || "",
      phone: profile?.phone || "",
      firstName: nameParts[0] || "",
      lastName: nameParts.slice(1).join(" ") || "",
      address: "",
      apartment: "",
      city: "",
      state: "",
      postal: savedPincode || profile?.defaultPincode || "",
    };
  });
  const [errors, setErrors] = useState<FormErrors>({});
  const [savedAddresses, setSavedAddresses] = useState<CustomerAddress[]>([]);
  const [addressesLoading, setAddressesLoading] = useState(false);
  const [selectedAddressId, setSelectedAddressId] = useState<string>("new");
  const [showNewAddressForm, setShowNewAddressForm] = useState(true);
  const [saveNewAddress, setSaveNewAddress] = useState(true);
  const [newAddressLabel, setNewAddressLabel] = useState("Home");
  const addressesLoadedUidRef = useRef<string | null>(null);

  const [promoInput, setPromoInput] = useState("");
  const [appliedPromo, setAppliedPromo] = useState("");
  const [paymentOption, setPaymentOption] = useState<PaymentOption>("upi");
  const paymentMethod: PaymentMethod = paymentOption === "cod" ? "cod" : "prepaid";
  const [selectedCourierId, setSelectedCourierId] = useState("");
  const [quote, setQuote] = useState<ShippingCalculationResult | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  const [weightExpanded, setWeightExpanded] = useState(false);
  const [mobileSummaryOpen, setMobileSummaryOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitStage, setSubmitStage] = useState<"idle" | "paying" | "saving">("idle");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitErrorPaymentId, setSubmitErrorPaymentId] = useState<string>("");
  const [pendingRecovery, setPendingRecovery] = useState<PendingPaymentRecoveryRecord | null>(null);
  const [recoveringPayment, setRecoveringPayment] = useState(false);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [recoveryPopupDismissed, setRecoveryPopupDismissed] = useState(false);
  const [razorpayStatus, setRazorpayStatus] = useState<RazorpayStatusResponse>({
    configured: false,
    mode: null,
    keyId: null,
  });
  const submitLockRef = useRef(false);
  const orderCompletedRef = useRef(false);
  const autoRecoveryRanUidRef = useRef<string | null>(null);
  const idempotencyOrderIdRef = useRef<string>(
    `ord-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  );
  const paymentAttemptCountRef = useRef(0);

  // Redirect to Shopping Bag (/cart) whenever the cart is empty after hydration,
  // including real-time removals (drawer/other tabs) and page refreshes on /checkout.
  useEffect(() => {
    if (!cartReady) return;
    if (orderCompletedRef.current || submitLockRef.current || submitting || recoveringPayment) return;
    if (pendingRecovery) return;
    if (empty) {
      closeDrawer();
      navigate("/cart", { replace: true });
    }
  }, [cartReady, empty, submitting, recoveringPayment, pendingRecovery, closeDrawer, navigate]);

  useEffect(() => {
    let cancelled = false;
    void fetchRazorpayStatus().then((status) => {
      if (!cancelled) setRazorpayStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Reset checkout locks cleanly if customer returns via browser Back button (bfcache)
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        submitLockRef.current = false;
        setSubmitting(false);
        setSubmitStage("idle");
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const attemptRecoverPendingPayment = async (
    record: PendingPaymentRecoveryRecord,
    manual = false
  ) => {
    if (!user || !isVerified || recoveringPayment) return;
    setRecoveringPayment(true);
    setRecoveryNotice(null);
    try {
      // 1. Check if an order already exists for this payment ID (prevents duplicate orders)
      if (record.razorpayPaymentId) {
        const existingOrder = await findExistingOrderByRazorpayPaymentId(
          user.uid,
          record.razorpayPaymentId
        );
        if (existingOrder) {
          await linkPaymentAttemptToOrder(
            record.attemptId,
            existingOrder.id,
            existingOrder.orderNumber
          ).catch(() => undefined);
          saveLastPaymentSession({
            attemptId: record.attemptId,
            orderId: existingOrder.id,
            items: record.itemSnapshots,
            email: record.email,
          });
          clearPendingPaymentRecovery(user.uid);
          setPendingRecovery(null);
          orderCompletedRef.current = true;
          completeOrder(existingOrder, record.attemptId);
          return;
        }
      }

      // 2. Verify authoritative status with Razorpay API
      const idToken = await user.getIdToken(true);
      const checked = await checkRazorpayPaymentStatusApi(idToken, {
        paymentId: record.razorpayPaymentId,
        razorpayOrderId: record.razorpayOrderId,
      });

      if (
        checked.verified &&
        checked.status === "Success" &&
        checked.rawGatewayStatus === "captured" &&
        checked.paymentId
      ) {
        const verifiedPayId = checked.paymentId;
        const verifiedRzpOrderId = checked.razorpayOrderId || record.razorpayOrderId;
        await updatePaymentAttemptOutcome(record.attemptId, {
          paymentId: verifiedPayId,
          method: checked.method,
          paymentMethodDetail: checked.paymentMethodDetail,
          methodProvider: checked.methodProvider,
          transactionRef: checked.transactionRef,
          status: "Success",
          rawGatewayStatus: "captured",
          verificationSource: "razorpay_status_check",
          verified: true,
          mode: checked.mode,
        }).catch(() => undefined);

        const existingAfterCheck = await findExistingOrderByRazorpayPaymentId(
          user.uid,
          verifiedPayId
        );
        const orderRecord =
          existingAfterCheck ||
          (await submitOrderApi({
            uid: user.uid,
            email: record.email,
            phone: record.phone,
            address: record.address,
            items: record.items,
            discountCode: record.discountCode,
            paymentMethod: "prepaid",
            paymentOption: record.paymentOption,
            selectedCourierId: record.selectedCourierId,
            products,
            razorpayOrderId: verifiedRzpOrderId,
            razorpayPaymentId: verifiedPayId,
            razorpayMode: checked.mode,
            idempotencyOrderId: deriveRazorpayOrderDocId(verifiedPayId),
          }));

        await linkPaymentAttemptToOrder(
          record.attemptId,
          orderRecord.id,
          orderRecord.orderNumber
        ).catch(() => undefined);

        saveLastPaymentSession({
          attemptId: record.attemptId,
          orderId: orderRecord.id,
          items: record.itemSnapshots,
          email: record.email,
        });
        clearPendingPaymentRecovery(user.uid);
        setPendingRecovery(null);
        setSubmitError(null);
        setSubmitErrorPaymentId("");
        orderCompletedRef.current = true;
        showToast("Payment verified and order recovered!");
        completeOrder(orderRecord, record.attemptId);
        return;
      }

      if (checked.status === "Failed") {
        await updatePaymentAttemptOutcome(record.attemptId, {
          paymentId: checked.paymentId || record.razorpayPaymentId,
          method: checked.method,
          paymentMethodDetail: checked.paymentMethodDetail,
          methodProvider: checked.methodProvider,
          transactionRef: checked.transactionRef,
          status: "Failed",
          rawGatewayStatus: "failed",
          failureReason: checked.failureReason || "Payment declined by Razorpay.",
          failureCode: checked.failureCode || "payment_failed",
          verificationSource: "razorpay_status_check",
          verified: false,
        }).catch(() => undefined);
        clearPendingPaymentRecovery(user.uid);
        setPendingRecovery(null);
        setSubmitError(null);
        setSubmitErrorPaymentId("");
        if (manual) {
          showToast("Previous payment did not succeed. You can safely try again.");
        }
        return;
      }

      if (checked.paymentId && checked.paymentId !== record.razorpayPaymentId) {
        updatePendingPaymentRecovery(user.uid, { razorpayPaymentId: checked.paymentId });
        setPendingRecovery({ ...record, razorpayPaymentId: checked.paymentId });
      }
      if (manual) {
        setRecoveryNotice(
          "Payment is still awaiting confirmation from Razorpay. Do not pay again—check back shortly."
        );
      }
    } catch (err) {
      if (manual) {
        setRecoveryNotice(
          err instanceof Error
            ? err.message
            : "Could not verify your previous payment right now. Do not pay again—please retry shortly."
        );
      }
    } finally {
      setRecoveringPayment(false);
    }
  };

  // Automatically check for an unrecovered Razorpay payment when a verified user lands on /checkout
  useEffect(() => {
    if (!user || !isVerified || products.length === 0) return;
    const saved = loadPendingPaymentRecovery(user.uid);
    if (!saved) return;
    if (saved.razorpayPaymentId) {
      void findExistingOrderByRazorpayPaymentId(user.uid, saved.razorpayPaymentId)
        .then((existing) => {
          if (existing && (existing.orderStatus === "confirmed" || existing.paymentStatus === "Paid")) {
            clearPendingPaymentRecovery(user.uid);
            setPendingRecovery(null);
            return;
          }
          setPendingRecovery(saved);
          if (autoRecoveryRanUidRef.current === `${user.uid}:${saved.attemptId}`) return;
          autoRecoveryRanUidRef.current = `${user.uid}:${saved.attemptId}`;
          void attemptRecoverPendingPayment(saved, false);
        })
        .catch(() => {
          setPendingRecovery(saved);
          if (autoRecoveryRanUidRef.current !== `${user.uid}:${saved.attemptId}`) {
            autoRecoveryRanUidRef.current = `${user.uid}:${saved.attemptId}`;
            void attemptRecoverPendingPayment(saved, false);
          }
        });
    } else {
      setPendingRecovery(saved);
      if (autoRecoveryRanUidRef.current !== `${user.uid}:${saved.attemptId}`) {
        autoRecoveryRanUidRef.current = `${user.uid}:${saved.attemptId}`;
        void attemptRecoverPendingPayment(saved, false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid, isVerified, products.length]);

  // Hydrate contact & saved addresses once per verified signed-in user
  useEffect(() => {
    if (!user) return;
    const nameParts = (profile?.displayName || user.displayName || "").trim().split(/\s+/);
    setForm((prev) => ({
      ...prev,
      email: prev.email || user.email || "",
      phone: prev.phone || profile?.phone || "",
      firstName: prev.firstName || nameParts[0] || "",
      lastName: prev.lastName || nameParts.slice(1).join(" ") || "",
      postal: prev.postal || profile?.defaultPincode || "",
    }));

    if (isVerified && addressesLoadedUidRef.current !== user.uid) {
      addressesLoadedUidRef.current = user.uid;
      setAddressesLoading(true);
      fetchUserAddresses(user.uid)
        .then((addrs) => {
          setSavedAddresses(addrs);
          const def = addrs.find((a) => a.isDefault) || addrs[0];
          if (def) {
            setSelectedAddressId(def.id);
            setShowNewAddressForm(false);
            setForm((prev) => ({
              ...prev,
              firstName: def.firstName,
              lastName: def.lastName,
              phone: def.phone || prev.phone,
              address: def.address,
              apartment: def.apartment || "",
              city: def.city,
              state: def.state,
              postal: def.postal,
            }));
          } else {
            setSelectedAddressId("new");
            setShowNewAddressForm(true);
          }
        })
        .catch(() => {
          addressesLoadedUidRef.current = null;
        })
        .finally(() => setAddressesLoading(false));
    }
  }, [user, isVerified, profile]);

  const itemPayload = useMemo(
    () => cartLines.map((l) => ({ id: l.product.id, qty: l.qty })),
    [cartLines]
  );
  const itemKey = useMemo(() => JSON.stringify(itemPayload), [itemPayload]);
  const prevItemKeyRef = useRef(itemKey);
  useEffect(() => {
    if (prevItemKeyRef.current !== itemKey) {
      prevItemKeyRef.current = itemKey;
      idempotencyOrderIdRef.current = `ord-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      paymentAttemptCountRef.current = 0;
    }
  }, [itemKey]);
  const cleanPostal = form.postal.replace(/\D/g, "").slice(0, 6);
  const validPinLength = cleanPostal.length === 6 && /^[1-9]/.test(cleanPostal);

  // Live stock issues detected from real-time Firestore products listener (zero extra reads)
  const stockIssues = useMemo(
    () =>
      cartLines
        .filter((line) => !line.product.isAvailable || line.product.stock < line.qty)
        .map((line) =>
          !line.product.isAvailable || line.product.stock <= 0
            ? `${line.product.name} is currently out of stock.`
            : `${line.product.name} only has ${line.product.stock} bag${line.product.stock === 1 ? "" : "s"} left (you have ${line.qty} in bag).`
        ),
    [cartLines]
  );

  // Debounced shipping quote calculation
  useEffect(() => {
    if (empty) {
      setQuote(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      const pinToCheck = validPinLength ? cleanPostal : "";
      if (validPinLength) {
        setSavedPincode(cleanPostal);
      }

      setQuoteLoading(true);
      setQuoteError(null);

      calculateShippingApi({
        items: itemPayload,
        destinationPincode: pinToCheck,
        discountCode: appliedPromo,
        paymentMethod,
        selectedCourierId: selectedCourierId || undefined,
        products,
      })
        .then((res) => {
          if (cancelled) return;
          setQuote(res);
          if (res.selectedCourierId && res.selectedCourierId !== selectedCourierId) {
            setSelectedCourierId(res.selectedCourierId);
          }
          if (paymentOption === "cod" && !res.codAvailable && res.destinationPincode) {
            setPaymentOption("upi");
          }
        })
        .catch((err) => {
          if (cancelled) return;
          setQuoteError(err instanceof Error ? err.message : "Could not calculate shipping rate.");
        })
        .finally(() => {
          if (!cancelled) setQuoteLoading(false);
        });
    }, validPinLength ? 160 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemKey, validPinLength ? cleanPostal : "", appliedPromo, paymentMethod, selectedCourierId, empty, products.length]);

  const validateSingleField = (key: keyof FormState, value: string): string | undefined => {
    const clean = value.trim();
    switch (key) {
      case "email":
        return !clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)
          ? "Enter a valid email address."
          : undefined;
      case "phone":
        return clean && !/^[6-9][0-9]{9}$/.test(clean)
          ? "Enter a valid 10-digit Indian mobile number."
          : undefined;
      case "firstName":
        return !clean ? "First name is required." : undefined;
      case "lastName":
        return !clean ? "Last name is required." : undefined;
      case "address":
        return !clean ? "Street address is required." : undefined;
      case "city":
        return !clean ? "City is required." : undefined;
      case "state":
        return !clean ? "Select a state or union territory." : undefined;
      case "postal":
        return !/^[1-9][0-9]{5}$/.test(value.replace(/\D/g, ""))
          ? "Enter a valid 6-digit Indian PIN code."
          : undefined;
      default:
        return undefined;
    }
  };

  const updateField = (key: keyof FormState, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setSubmitError(null);
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const handleBlur = (key: keyof FormState) => {
    const msg = validateSingleField(key, form[key]);
    setErrors((prev) => {
      const next = { ...prev };
      if (msg) next[key] = msg;
      else delete next[key];
      return next;
    });
  };

  const selectSavedAddress = (addr: CustomerAddress) => {
    setSelectedAddressId(addr.id);
    setShowNewAddressForm(false);
    setSubmitError(null);
    setForm((prev) => ({
      ...prev,
      firstName: addr.firstName,
      lastName: addr.lastName,
      phone: addr.phone || prev.phone,
      address: addr.address,
      apartment: addr.apartment || "",
      city: addr.city,
      state: addr.state,
      postal: addr.postal,
    }));
    setErrors({});
  };

  const openNewAddressEntry = () => {
    setSelectedAddressId("new");
    setShowNewAddressForm(true);
    setSubmitError(null);
    const nameParts = (profile?.displayName || user?.displayName || "").trim().split(/\s+/);
    setForm((prev) => ({
      ...prev,
      firstName: nameParts[0] || "",
      lastName: nameParts.slice(1).join(" ") || "",
      address: "",
      apartment: "",
      city: "",
      state: "",
      postal: "",
    }));
    setErrors({});
  };

  const handleApplyPromo = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = promoInput.trim().toUpperCase();
    setAppliedPromo(trimmed);
  };

  const validate = (): FormErrors => {
    const keys: (keyof FormState)[] = [
      "email",
      "phone",
      "firstName",
      "lastName",
      "address",
      "city",
      "state",
      "postal",
    ];
    const next: FormErrors = {};
    keys.forEach((k) => {
      const msg = validateSingleField(k, form[k]);
      if (msg) next[k] = msg;
    });
    return next;
  };

  const scrollToFirstError = (nextErrors: FormErrors) => {
    const order: (keyof FormState)[] = [
      "email",
      "phone",
      "firstName",
      "lastName",
      "address",
      "city",
      "state",
      "postal",
    ];
    const idMap: Record<keyof FormState, string> = {
      email: "ckEmail",
      phone: "ckPhone",
      firstName: "ckFirst",
      lastName: "ckLast",
      address: "ckAddress",
      apartment: "ckApt",
      city: "ckCity",
      state: "ckState",
      postal: "ckZip",
    };
    const firstKey = order.find((k) => nextErrors[k]);
    if (!firstKey) return;
    if (firstKey !== "email" && firstKey !== "phone") {
      setShowNewAddressForm(true);
    }
    window.setTimeout(() => {
      const el = document.getElementById(idMap[firstKey]);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.focus({ preventScroll: true });
      }
    }, 40);
  };

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (submitLockRef.current || submitting || recoveringPayment) return;

    setSubmitError(null);
    setSubmitErrorPaymentId("");
    if (empty) {
      setSubmitError("Your shopping bag is empty. Add coffee before placing an order.");
      return;
    }
    if (!user || !isVerified) {
      setSubmitError("Please sign in with a verified account to place your order.");
      return;
    }
    if (stockIssues.length > 0) {
      setSubmitError(stockIssues[0]);
      showToast(stockIssues[0]);
      return;
    }
    const nextErrors = validate();
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      scrollToFirstError(nextErrors);
      showToast("Please check the highlighted fields.");
      return;
    }
    if (quote && !quote.serviceable) {
      const msg = quote.unavailableReason || "Delivery is unavailable for this PIN code.";
      setSubmitError(msg);
      showToast(msg);
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    setSubmitStage(paymentOption !== "cod" && razorpayStatus.configured ? "paying" : "saving");
    try {
      const authCheck = await verifyActiveAuthSession({ requireVerified: true });
      if (!authCheck.ok) {
        showToast(authCheck.message);
        if (authCheck.code !== "AUTH_UNVERIFIED") {
          navigate(buildInvalidSessionLoginUrl("/checkout", authCheck.code), { replace: true });
        } else {
          setSubmitError(authCheck.message);
        }
        return;
      }

      let verifiedRazorpay:
        | {
            orderId: string;
            paymentId: string;
            mode: "test" | "live";
            orderConfirmedServerSide?: boolean;
            serverOrderOutcome?: string;
            serverOrderId?: string;
          }
        | undefined;
      let activePaymentAttemptId: string | null = null;
      const customerDisplayName =
        `${form.firstName.trim()} ${form.lastName.trim()}`.trim() || "DAYMARK Customer";
      const attemptedItemsSnapshot = cartLines.map(({ product, qty }) => ({
        id: product.id,
        name: product.name,
        qty,
        unitPrice: product.price,
        image: product.image,
        fallbackImage: product.fallbackImage,
        bg: product.bg,
      }));

      let pendingOrderId: string | undefined;
      let pendingOrderNumber: string | undefined;

      if (paymentOption !== "cod" && razorpayStatus.configured) {
        const idToken = await authCheck.user.getIdToken();
        const nextAttemptNumber = paymentAttemptCountRef.current + 1;
        paymentAttemptCountRef.current = nextAttemptNumber;
        let attemptId = generatePaymentAttemptId();
        activePaymentAttemptId = attemptId;

        // 1. Create pending order in Firestore BEFORE initiating Razorpay checkout.
        //    No stock is deducted and the shopping bag stays intact until verified confirmation.
        const candidatePendingOrderId = idempotencyOrderIdRef.current;
        const pendingOrder = await createPendingPrepaidOrderServerApi(idToken, {
          orderId: candidatePendingOrderId,
          email: form.email.trim(),
          phone: form.phone.trim() || undefined,
          address: {
            firstName: form.firstName.trim(),
            lastName: form.lastName.trim(),
            address: form.address.trim(),
            apartment: form.apartment.trim() || undefined,
            city: form.city.trim(),
            state: form.state.trim(),
            postal: cleanPostal,
          },
          items: itemPayload,
          paymentOption: paymentOption === "card" ? "card" : "upi",
          discountCode: appliedPromo || undefined,
          selectedCourierId: selectedCourierId || undefined,
        });
        pendingOrderId = pendingOrder.id;
        pendingOrderNumber = pendingOrder.orderNumber;

        const paymentResult = await openRazorpayPaymentFlow({
          idToken,
          getFreshIdToken: () => authCheck.user.getIdToken(true),
          amountInRupees: pendingOrder.finalTotal || finalTotal,
          receipt: `dm-${Date.now().toString(36)}`,
          paymentOption,
          customerName: customerDisplayName,
          customerEmail: form.email.trim(),
          customerPhone: form.phone.trim() || undefined,
          description: `${itemCount} DAYMARK coffee item${itemCount === 1 ? "" : "s"} (${pendingOrderNumber})`,
          orderId: pendingOrderId,
          orderNumber: pendingOrderNumber,
          timeoutSeconds: 300,
          callbacks: {
            onAttemptCreated: async ({
              razorpayOrderId,
              amountInRupees,
              mode,
              method,
              attemptId: serverAttemptId,
              serverSynced,
            }) => {
              const resolvedAttemptId = serverAttemptId || attemptId;
              attemptId = resolvedAttemptId;
              activePaymentAttemptId = resolvedAttemptId;
              const recoveryDraft: PendingPaymentRecoveryRecord = {
                attemptId: resolvedAttemptId,
                orderId: pendingOrderId,
                orderNumber: pendingOrderNumber,
                uid: authCheck.user.uid,
                razorpayOrderId,
                amountInRupees,
                paymentOption: paymentOption === "card" ? "card" : "upi",
                mode,
                email: form.email.trim(),
                phone: form.phone.trim() || undefined,
                address: {
                  firstName: form.firstName.trim(),
                  lastName: form.lastName.trim(),
                  address: form.address.trim(),
                  apartment: form.apartment.trim() || undefined,
                  city: form.city.trim(),
                  state: form.state.trim(),
                  postal: cleanPostal,
                },
                items: itemPayload,
                itemSnapshots: attemptedItemsSnapshot,
                discountCode: appliedPromo || undefined,
                selectedCourierId: selectedCourierId || undefined,
                createdAt: new Date().toISOString(),
              };
              savePendingPaymentRecovery(recoveryDraft);
              if (!serverSynced) {
                if (pendingOrderId) {
                  await attachRazorpayOrderToPendingOrder(pendingOrderId, razorpayOrderId, mode);
                }
                await createPaymentAttempt({
                  attemptId: resolvedAttemptId,
                  orderId: pendingOrderId,
                  orderNumber: pendingOrderNumber,
                  razorpayOrderId,
                  customerId: authCheck.user.uid,
                  customerEmail: form.email.trim(),
                  customerName: customerDisplayName,
                  amount: amountInRupees,
                  method,
                  status: "Pending",
                  rawGatewayStatus: "created",
                  verificationSource: "checkout_client",
                  mode,
                  attemptNumber: nextAttemptNumber,
                });
              }
            },
            onAttemptFailed: async ({
              paymentId,
              failureReason,
              failureCode,
              rawGatewayStatus,
            }) => {
              const targetAttemptId = activePaymentAttemptId || attemptId;
              // If Razorpay issued a payment ID, let the dedicated /payment-verification
              // endpoint confirm the true gateway status before marking the order failed.
              if (paymentId && rawGatewayStatus !== "cancelled") {
                return;
              }
              // On browser Back / modal dismiss without a payment ID, never falsely mark
              // the order Paid or Failed — leave it Awaiting Payment so the customer can
              // retry from Checkout or My Orders and late webhooks can still confirm it.
              if (rawGatewayStatus === "cancelled") {
                await recordClientPaymentAttemptFailed(targetAttemptId, {
                  failureReason,
                  failureCode,
                  cancelled: true,
                });
                return;
              }
              clearPendingPaymentRecovery(authCheck.user.uid);
              if (pendingOrderId) {
                await markPendingOrderFailed(pendingOrderId, paymentId);
              }
              await recordClientPaymentAttemptFailed(targetAttemptId, {
                failureReason,
                failureCode,
              });
            },
            onAttemptPending: async ({
              razorpayOrderId,
              paymentId,
            }) => {
              updatePendingPaymentRecovery(authCheck.user.uid, {
                razorpayOrderId,
                razorpayPaymentId: paymentId,
              });
            },
            onPaymentSubmitted: async ({
              razorpayOrderId,
              razorpayPaymentId,
              razorpaySignature,
              expectedAmountInPaise,
              mode,
              paymentOption: submittedOption,
            }) => {
              updatePendingPaymentRecovery(authCheck.user.uid, {
                razorpayOrderId,
                razorpayPaymentId,
              });
              if (pendingOrderId && activePaymentAttemptId) {
                savePendingVerificationSession({
                  orderId: pendingOrderId,
                  orderNumber: pendingOrderNumber,
                  attemptId: activePaymentAttemptId,
                  razorpayOrderId,
                  razorpayPaymentId,
                  razorpaySignature,
                  expectedAmountInPaise,
                  amountInRupees: Math.round(expectedAmountInPaise) / 100,
                  mode,
                  paymentOption: submittedOption,
                  email: form.email.trim(),
                  items: attemptedItemsSnapshot,
                  createdAt: new Date().toISOString(),
                });
                saveLastPaymentSession({
                  attemptId: activePaymentAttemptId,
                  orderId: pendingOrderId,
                  items: attemptedItemsSnapshot,
                  email: form.email.trim(),
                });
                navigate(
                  `/payment-verification?order=${encodeURIComponent(pendingOrderId)}&attempt=${encodeURIComponent(activePaymentAttemptId)}`,
                  { replace: true }
                );
              }
            },
            onAttemptVerified: async (verified) => {
              updatePendingPaymentRecovery(authCheck.user.uid, {
                razorpayOrderId: verified.orderId,
                razorpayPaymentId: verified.paymentId,
              });
              // Server-side Admin SDK (verify-payment & webhook) authoritatively marks payments Success/verified.
            },
          },
        }).catch(async (payErr: RazorpayFlowError) => {
          if (payErr?.retryCode === "ALREADY_PAID") {
            clearPendingPaymentRecovery(authCheck.user.uid);
            setPendingRecovery(null);
            const existingPaidOrder =
              (pendingOrderId
                ? (await fetchCustomerOrders(authCheck.user.uid).catch(() => [])).find(
                    (o) => o.id === pendingOrderId
                  )
                : null) ||
              (payErr.paymentId
                ? await findExistingOrderByRazorpayPaymentId(authCheck.user.uid, payErr.paymentId).catch(
                    () => null
                  )
                : null);
            if (existingPaidOrder) {
              orderCompletedRef.current = true;
              showToast("This order has already been paid and confirmed!");
              completeOrder(existingPaidOrder, activePaymentAttemptId || payErr.attemptId);
              throw payErr;
            }
            showToast(payErr.message || "This order has already been paid and confirmed.");
            navigate("/account", { replace: true });
            throw payErr;
          }
          const payState = payErr?.paymentState;
          if (payState === "submitted") {
            // Immediately redirected to /payment-verification for authoritative backend check
            throw payErr;
          }
          if (activePaymentAttemptId && (payState === "failed" || payState === "pending")) {
            if (payState === "pending") {
              updatePendingPaymentRecovery(authCheck.user.uid, {
                razorpayPaymentId: payErr.paymentId,
                razorpayOrderId: payErr.razorpayOrderId,
              });
              const updatedDraft = loadPendingPaymentRecovery(authCheck.user.uid);
              if (updatedDraft) setPendingRecovery(updatedDraft);
              if (pendingOrderId && payErr.razorpayOrderId) {
                savePendingVerificationSession({
                  orderId: pendingOrderId,
                  orderNumber: pendingOrderNumber,
                  attemptId: activePaymentAttemptId,
                  razorpayOrderId: payErr.razorpayOrderId,
                  razorpayPaymentId: payErr.paymentId,
                  expectedAmountInPaise: Math.round((pendingOrder.finalTotal || finalTotal) * 100),
                  amountInRupees: pendingOrder.finalTotal || finalTotal,
                  mode: razorpayStatus.mode === "live" ? "live" : "test",
                  paymentOption: paymentOption === "card" ? "card" : "upi",
                  email: form.email.trim(),
                  items: attemptedItemsSnapshot,
                  createdAt: new Date().toISOString(),
                });
              }
              saveLastPaymentSession({
                attemptId: activePaymentAttemptId,
                orderId: pendingOrderId,
                items: attemptedItemsSnapshot,
                email: form.email.trim(),
              });
              navigate(
                `/payment-verification?${pendingOrderId ? `order=${encodeURIComponent(pendingOrderId)}&` : ""}attempt=${encodeURIComponent(activePaymentAttemptId)}`,
                { replace: true }
              );
            } else {
              saveLastPaymentSession({
                attemptId: activePaymentAttemptId,
                orderId: pendingOrderId,
                items: attemptedItemsSnapshot,
                email: form.email.trim(),
              });
              // When Razorpay assigned a payment ID, verify status with backend first so the server
              // marks the order cancelled reliably and never displays a false failure.
              if (pendingOrderId && payErr.paymentId && payErr.razorpayOrderId) {
                savePendingVerificationSession({
                  orderId: pendingOrderId,
                  orderNumber: pendingOrderNumber,
                  attemptId: activePaymentAttemptId,
                  razorpayOrderId: payErr.razorpayOrderId,
                  razorpayPaymentId: payErr.paymentId,
                  expectedAmountInPaise: Math.round((pendingOrder.finalTotal || finalTotal) * 100),
                  amountInRupees: pendingOrder.finalTotal || finalTotal,
                  mode: razorpayStatus.mode === "live" ? "live" : "test",
                  paymentOption: paymentOption === "card" ? "card" : "upi",
                  email: form.email.trim(),
                  items: attemptedItemsSnapshot,
                  createdAt: new Date().toISOString(),
                });
                navigate(
                  `/payment-verification?order=${encodeURIComponent(pendingOrderId)}&attempt=${encodeURIComponent(activePaymentAttemptId)}`,
                  { replace: true }
                );
              } else {
                navigate(
                  `/payment-failed?${pendingOrderId ? `order=${encodeURIComponent(pendingOrderId)}&` : ""}attempt=${encodeURIComponent(activePaymentAttemptId)}`,
                  { replace: true }
                );
              }
            }
          }
          throw payErr;
        });
        verifiedRazorpay = {
          orderId: paymentResult.orderId,
          paymentId: paymentResult.paymentId,
          mode: paymentResult.mode,
          orderConfirmedServerSide: paymentResult.orderConfirmedServerSide,
          serverOrderOutcome: paymentResult.serverOrderOutcome,
          serverOrderId: paymentResult.serverOrderId,
        };
        setSubmitStage("saving");
      }

      // Optionally save new address to customer's account in Firestore
      if (selectedAddressId === "new" && saveNewAddress) {
        await saveUserAddress(authCheck.user.uid, {
          label: newAddressLabel.trim() || "Home",
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          phone: form.phone.trim(),
          address: form.address.trim(),
          apartment: form.apartment.trim(),
          city: form.city.trim(),
          state: form.state.trim(),
          postal: cleanPostal,
          isDefault: savedAddresses.length === 0,
        }).catch(() => undefined);
      }

      let serverCodAttemptId: string | undefined;
      let orderRecord;
      try {
        if (verifiedRazorpay && verifiedRazorpay.orderConfirmedServerSide) {
          // Order was already confirmed atomically by the trusted server (Firebase Admin SDK).
          const targetId = verifiedRazorpay.serverOrderId || pendingOrderId;
          const customerOrders = await fetchCustomerOrders(authCheck.user.uid);
          const serverOrder =
            customerOrders.find((o) => o.id === targetId) ||
            customerOrders.find((o) => o.razorpayPaymentId === verifiedRazorpay.paymentId) ||
            null;
          if (!serverOrder) {
            const recoveryParams = new URLSearchParams();
            if (targetId) recoveryParams.set("order", targetId);
            if (activePaymentAttemptId) recoveryParams.set("attempt", activePaymentAttemptId);
            const recoveryQs = recoveryParams.toString();
            navigate(`/payment-recovery${recoveryQs ? `?${recoveryQs}` : ""}`);
            return;
          }
          orderRecord = serverOrder;
          if (
            verifiedRazorpay.serverOrderOutcome === "flagged_refund_stock_unavailable" ||
            verifiedRazorpay.serverOrderOutcome === "flagged_refund_amount_mismatch" ||
            serverOrder.orderStatus === "refund_required"
          ) {
            clearPendingPaymentRecovery(authCheck.user.uid);
            setPendingRecovery(null);
            if (activePaymentAttemptId) {
              saveLastPaymentSession({
                attemptId: activePaymentAttemptId,
                orderId: orderRecord.id,
                items: attemptedItemsSnapshot,
                email: form.email.trim(),
              });
            }
            showToast("Payment received — item sold out; refund queued.");
            navigate(
              `/payment-recovery?order=${encodeURIComponent(orderRecord.id)}${
                activePaymentAttemptId ? `&attempt=${encodeURIComponent(activePaymentAttemptId)}` : ""
              }`
            );
            return;
          }
        } else if (verifiedRazorpay && pendingOrderId) {
          // Confirm the pre-created pending order atomically (deducts stock exactly once;
          // flags refund_required if stock became unavailable during checkout).
          const confirmed = await confirmPendingOrderAtomically({
            uid: authCheck.user.uid,
            orderId: pendingOrderId,
            razorpayOrderId: verifiedRazorpay.orderId,
            razorpayPaymentId: verifiedRazorpay.paymentId,
            razorpayMode: verifiedRazorpay.mode,
          });
          orderRecord = confirmed.order;
          if (confirmed.outcome === "refund_required") {
            clearPendingPaymentRecovery(authCheck.user.uid);
            setPendingRecovery(null);
            if (activePaymentAttemptId) {
              saveLastPaymentSession({
                attemptId: activePaymentAttemptId,
                orderId: orderRecord.id,
                items: attemptedItemsSnapshot,
                email: form.email.trim(),
              });
            }
            showToast("Payment received — item sold out; refund queued.");
            navigate(
              `/payment-recovery?order=${encodeURIComponent(orderRecord.id)}${
                activePaymentAttemptId ? `&attempt=${encodeURIComponent(activePaymentAttemptId)}` : ""
              }`
            );
            return;
          }
        } else if (paymentMethod === "cod" && !verifiedRazorpay) {
          const codIdToken = await authCheck.user.getIdToken();
          const codAttemptNumber = paymentAttemptCountRef.current + 1;
          paymentAttemptCountRef.current = codAttemptNumber;
          const codRes = await placeCodOrderServerApi(codIdToken, {
            orderId: idempotencyOrderIdRef.current,
            email: form.email.trim(),
            phone: form.phone.trim() || undefined,
            customerName: customerDisplayName,
            address: {
              firstName: form.firstName.trim(),
              lastName: form.lastName.trim(),
              address: form.address.trim(),
              apartment: form.apartment.trim() || undefined,
              city: form.city.trim(),
              state: form.state.trim(),
              postal: cleanPostal,
            },
            items: itemPayload,
            discountCode: appliedPromo || undefined,
            selectedCourierId: selectedCourierId || undefined,
            attemptNumber: codAttemptNumber,
          });
          orderRecord = codRes.order;
          serverCodAttemptId = codRes.paymentAttemptId || undefined;
        } else {
          throw new Error(
            "Online payments are temporarily unavailable right now. Please choose Cash on Delivery or try again in a moment."
          );
        }
      } catch (orderErr) {
        if (verifiedRazorpay && activePaymentAttemptId) {
          const savedDraft = loadPendingPaymentRecovery(authCheck.user.uid);
          if (savedDraft) setPendingRecovery(savedDraft);
          saveLastPaymentSession({
            attemptId: activePaymentAttemptId,
            orderId: pendingOrderId,
            items: attemptedItemsSnapshot,
            email: form.email.trim(),
          });
          showToast("Payment received! Confirming your order automatically…");
          navigate(
            `/payment-recovery?${pendingOrderId ? `order=${encodeURIComponent(pendingOrderId)}&` : ""}attempt=${encodeURIComponent(activePaymentAttemptId)}`
          );
          return;
        }
        throw orderErr;
      }

      let finalAttemptId = activePaymentAttemptId || serverCodAttemptId || undefined;
      if (activePaymentAttemptId) {
        await linkPaymentAttemptToOrder(
          activePaymentAttemptId,
          orderRecord.id,
          orderRecord.orderNumber
        ).catch(() => undefined);
      } else if (!serverCodAttemptId) {
        const codAttemptNumber = paymentAttemptCountRef.current + 1;
        paymentAttemptCountRef.current = codAttemptNumber;
        const codAttemptId = generatePaymentAttemptId();
        finalAttemptId = codAttemptId;
        await createPaymentAttempt({
          attemptId: codAttemptId,
          paymentId: `cod_${orderRecord.id}`.slice(0, 64),
          orderId: orderRecord.id,
          orderNumber: orderRecord.orderNumber,
          customerId: authCheck.user.uid,
          customerEmail: form.email.trim(),
          customerName: customerDisplayName,
          amount: orderRecord.finalTotal,
          method: paymentOption === "cod" ? "COD" : normalizePaymentMethodLabel(paymentOption),
          paymentMethodDetail: paymentOption === "cod" ? "Cash on Delivery" : "",
          status: "Pending",
          rawGatewayStatus: paymentOption === "cod" ? "cod_due" : "pending",
          verificationSource: paymentOption === "cod" ? "cod_order" : "checkout_client",
          mode: paymentOption === "cod" ? "cod" : "test",
          attemptNumber: codAttemptNumber,
        }).catch(() => undefined);
      }

      if (finalAttemptId) {
        saveLastPaymentSession({
          attemptId: finalAttemptId,
          orderId: orderRecord.id,
          items: attemptedItemsSnapshot,
          email: form.email.trim(),
        });
      }

      clearPendingPaymentRecovery(authCheck.user.uid);
      setPendingRecovery(null);
      orderCompletedRef.current = true;
      paymentAttemptCountRef.current = 0;
      idempotencyOrderIdRef.current = `ord-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      completeOrder(orderRecord, finalAttemptId);
    } catch (err) {
      const flowErr = err as RazorpayFlowError;
      const payState = flowErr?.paymentState;
      if (payState === "submitted" || payState === "failed" || payState === "pending") {
        // Customer has already been routed to the dedicated Verification / Failed screen
        return;
      }
      const invalidAuth =
        err instanceof AuthSessionError ? err : classifyInvalidAuthError(err);
      if (invalidAuth) {
        if (invalidAuth.code === "AUTH_UNVERIFIED") {
          setSubmitError(invalidAuth.message);
          showToast(invalidAuth.message);
        } else {
          await forceInvalidateSession();
          showToast(invalidAuth.message);
          navigate(buildInvalidSessionLoginUrl("/checkout", invalidAuth.code), { replace: true });
        }
        return;
      }
      const msg =
        err instanceof Error
          ? err.message
          : "We couldn't complete your order right now. Your details are saved—please try again.";
      setSubmitError(msg);
      if (flowErr?.paymentId) setSubmitErrorPaymentId(flowErr.paymentId);
      showToast(msg);
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
      setSubmitStage("idle");
    }
  };

  const displaySubtotal = quote?.productSubtotal ?? subtotal;
  const displayDiscount = quote?.discountAmount ?? 0;
  const displayDiscounted = quote?.discountedSubtotal ?? Math.max(0, subtotal - displayDiscount);
  const qualifiesFree = quote
    ? quote.qualifiesForFreeShipping
    : displayDiscounted >= freeShippingThreshold;
  const amountRemaining = quote
    ? quote.amountForFreeShipping
    : Math.max(0, freeShippingThreshold - displayDiscounted);

  const selectedCourier =
    quote?.courierOptions.find((c) => c.id === quote.selectedCourierId) || quote?.courierOptions[0];

  const shippingDisplay = (() => {
    if (!validPinLength) {
      return qualifiesFree ? "Free" : "Enter PIN";
    }
    if (quoteLoading && !quote) return "Calculating…";
    if (!quote?.serviceable) return "Unavailable";
    if (qualifiesFree) return "Free";
    return formatPrice(quote.shippingCharge);
  })();

  const finalTotal = quote?.finalTotal ?? displayDiscounted;
  const deliveryComplete =
    Boolean(form.firstName.trim() && form.lastName.trim() && form.address.trim() && form.city.trim() && form.state.trim() && validPinLength) &&
    (!quote || quote.serviceable);

  const orderSummaryContent = (
    <>
      <div className="cart-shipping-meter cart-shipping-meter-inline mb-4" aria-live="polite">
        <p className="cart-shipping-text">
          {qualifiesFree ? (
            <>
              <CheckCircle2 size={14} className="inline mr-1" style={{ color: "var(--dm-green)" }} aria-hidden="true" />
              <strong>Free shipping unlocked</strong> ({freeShippingLabel})
            </>
          ) : (
            <>
              Add <strong className="tabular-nums">{formatPrice(amountRemaining)}</strong> more for{" "}
              <strong>free shipping</strong>
            </>
          )}
        </p>
        <div className="cart-shipping-track" aria-hidden="true">
          <div
            className="cart-shipping-fill"
            style={{
              transform: `scaleX(${
                freeShippingThreshold > 0
                  ? Math.max(0, Math.min(1, displayDiscounted / freeShippingThreshold))
                  : 1
              })`,
            }}
          />
        </div>
      </div>

      <ul className="ck-items-v2">
        {cartLines.map(({ product, qty }) => {
          const lowStock = !product.isAvailable || product.stock < qty;
          return (
            <li className="ck-item-v2" key={product.id}>
              <span className="ck-thumb-v2" style={{ background: product.bg }}>
                <ResilientImage
                  src={product.image}
                  fallbackSrc={product.fallbackImage}
                  alt={product.name}
                  width={76}
                  height={76}
                  loading="lazy"
                />
                <span className="ck-qty-v2 tabular-nums">{qty}</span>
              </span>
              <span className="ck-item-info-v2">
                <span className="ck-item-name-v2">{product.name}</span>
                <span className="ck-item-meta-v2">
                  {product.category} · {formatWeightGrams(product.grossWeightGrams * qty)}
                </span>
                <span className="ck-item-unit-v2 tabular-nums">
                  {qty} × {formatPrice(product.price)}
                </span>
                {lowStock && (
                  <span className="ck-item-stock-warn">
                    {!product.isAvailable || product.stock <= 0
                      ? "Out of stock"
                      : `Only ${product.stock} left`}
                  </span>
                )}
              </span>
              <span className="ck-item-total-v2 tabular-nums">
                {formatPrice(product.price * qty)}
              </span>
            </li>
          );
        })}
      </ul>

      {/* Promo Code */}
      <form className="ck-promo-v2" onSubmit={handleApplyPromo}>
        <label htmlFor="ckPromoCode" className="ck-label">
          <Tag size={13} className="inline mr-1" aria-hidden="true" />
          Discount code
        </label>
        <div className="ck-promo-row-v2">
          <input
            id="ckPromoCode"
            type="text"
            className="ck-input-v2"
            placeholder="e.g. MORNING10 or FIRST100"
            value={promoInput}
            onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
          />
          <button type="submit" className="btn-pill btn-pill-outline ck-promo-btn-v2">
            Apply
          </button>
        </div>
        {quote?.discountNotice && (
          <p className={`ck-promo-msg${quote.discountAmount > 0 ? " is-applied" : " is-invalid"}`}>
            {quote.discountNotice}
          </p>
        )}
        {appliedPromo && quote && quote.discountAmount > 0 && (
          <button
            type="button"
            className="remove-btn mt-1"
            onClick={() => {
              setPromoInput("");
              setAppliedPromo("");
            }}
          >
            Remove code {appliedPromo}
          </button>
        )}
      </form>

      {/* Expandable Shipping & Weight Calculation */}
      {quote?.weightBreakdown && (
        <div className="ck-accordion">
          <button
            type="button"
            className="ck-accordion-trigger"
            aria-expanded={weightExpanded}
            aria-controls="ckWeightPanel"
            onClick={() => setWeightExpanded((v) => !v)}
          >
            <span className="flex items-center gap-2">
              <Package size={16} aria-hidden="true" />
              <span>Shipping &amp; weight calculation</span>
            </span>
            <span className="flex items-center gap-2 tabular-nums ck-accordion-meta">
              {quote.weightBreakdown.chargeableKg.toFixed(2)} kg
              {weightExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </span>
          </button>
          {weightExpanded && (
            <div className="ck-accordion-body" id="ckWeightPanel">
              <div className="ck-weight-row-v2">
                <span>Products + box ({quote.weightBreakdown.boxName})</span>
                <span className="tabular-nums">
                  {formatWeightGrams(quote.weightBreakdown.actualWeightGrams)}
                </span>
              </div>
              <div className="ck-weight-row-v2">
                <span>
                  Volumetric ({quote.weightBreakdown.dimensionsCm.length}×
                  {quote.weightBreakdown.dimensionsCm.width}×
                  {quote.weightBreakdown.dimensionsCm.height} cm)
                </span>
                <span className="tabular-nums">
                  {formatWeightGrams(quote.weightBreakdown.volumetricWeightGrams)}
                </span>
              </div>
              <div className="ck-weight-row-v2 is-total">
                <span>
                  Chargeable ({quote.weightBreakdown.weightBasis === "volumetric" ? "Volumetric" : "Actual"})
                </span>
                <span className="tabular-nums">
                  {quote.weightBreakdown.chargeableKg.toFixed(2)} kg ({quote.weightBreakdown.slabCount500g * 0.5} kg slab)
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Totals */}
      <div className="ck-totals-v2">
        <div className="ck-total-row">
          <span>Subtotal</span>
          <span className="tabular-nums">{formatPrice(displaySubtotal)}</span>
        </div>
        <div className="ck-total-row">
          <span>Discount{quote?.discountCode ? ` (${quote.discountCode})` : ""}</span>
          <span className={`tabular-nums${displayDiscount > 0 ? " is-discount" : ""}`}>
            {displayDiscount > 0 ? `−${formatPrice(displayDiscount)}` : formatPrice(0)}
          </span>
        </div>
        <div className="ck-total-row">
          <span>Shipping</span>
          <span className={`tabular-nums${qualifiesFree && validPinLength ? " is-discount" : ""}`}>
            {shippingDisplay}
          </span>
        </div>
        {paymentOption === "cod" && quote?.codAvailable && (
          <div className="ck-total-row">
            <span>Cash on Delivery fee</span>
            <span className="tabular-nums">{formatPrice(quote.codFee)}</span>
          </div>
        )}
        <div className="ck-total-row is-grand">
          <span>Total</span>
          <span className="tabular-nums">{formatPrice(finalTotal)}</span>
        </div>
      </div>
    </>
  );

  const showStickyBar = cartReady && !empty;
  const isSubmitDisabled =
    submitting ||
    recoveringPayment ||
    stockIssues.length > 0 ||
    !user ||
    !isVerified ||
    (validPinLength && quote !== null && !quote.serviceable);
  const useRazorpayPrepaid = paymentOption !== "cod" && razorpayStatus.configured;
  const stickyPayLabel = useRazorpayPrepaid
    ? `Pay ${formatPrice(finalTotal)}${razorpayStatus.mode === "test" ? " (Test)" : ""}`
    : `Place Order – ${formatPrice(finalTotal)}`;

  return (
    <main id="checkoutPage" className={`ck-page-v2${showStickyBar ? " has-sticky-bar" : ""}`}>
      {/* Header & Progress Stepper */}
      <section className="ck-hero-v2">
        <div className="ck-container">
          <div className="ck-hero-top">
            <div>
              <nav className="breadcrumb-dm" aria-label="Breadcrumb">
                <a
                  href="/"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/");
                  }}
                >
                  Home
                </a>
                <span aria-hidden="true">/</span>
                <a
                  href="/cart"
                  onClick={(e) => {
                    e.preventDefault();
                    navigate("/cart");
                  }}
                >
                  Shopping bag
                </a>
                <span aria-hidden="true">/</span>
                <span aria-current="page">Checkout</span>
              </nav>
              <h1 className="ck-title-v2">Checkout</h1>
            </div>
            <div className="ck-secure-badge">
              <ShieldCheck size={16} aria-hidden="true" />
              <span>Secure Firebase Checkout</span>
            </div>
          </div>

          <ol className="ck-stepper" aria-label="Checkout progress">
            {CHECKOUT_STEPS.map((step, idx) => {
              const isDone =
                step.id === "bag" ||
                (step.id === "delivery" && deliveryComplete);
              const isCurrent =
                step.id === "delivery" && !deliveryComplete
                  ? true
                  : step.id === "payment" && deliveryComplete;
              const clickable = step.id === "bag";
              return (
                <li
                  key={step.id}
                  className={`ck-step${isDone ? " is-done" : ""}${isCurrent ? " is-current" : ""}`}
                >
                  {clickable ? (
                    <button
                      type="button"
                      className="ck-step-btn"
                      onClick={() => navigate("/cart")}
                    >
                      <span className="ck-step-dot">
                        <Check size={13} strokeWidth={2.5} aria-hidden="true" />
                      </span>
                      <span className="ck-step-label">{step.label}</span>
                    </button>
                  ) : (
                    <div className="ck-step-btn is-static">
                      <span className="ck-step-dot">
                        {isDone ? (
                          <Check size={13} strokeWidth={2.5} aria-hidden="true" />
                        ) : (
                          idx + 1
                        )}
                      </span>
                      <span className="ck-step-label">{step.label}</span>
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      </section>

      {!cartReady || empty ? (
        <RouteSkeleton route="/cart" />
      ) : (
        <section className="ck-wrap-v2">
          <div className="ck-container">
            {/* Mobile Collapsible Order Summary */}
            <div className="ck-mobile-summary-wrap">
              <button
                type="button"
                className="ck-mobile-summary-toggle"
                aria-expanded={mobileSummaryOpen}
                aria-controls="ckMobileSummaryPanel"
                onClick={() => setMobileSummaryOpen((v) => !v)}
              >
                <span className="flex items-center gap-2 font-bold">
                  <ShoppingBag size={18} aria-hidden="true" />
                  <span>
                    {mobileSummaryOpen ? "Hide order summary" : "Show order summary"} ({itemCount})
                  </span>
                  {mobileSummaryOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </span>
                <span className="font-black text-base tabular-nums">{formatPrice(finalTotal)}</span>
              </button>
              {mobileSummaryOpen && (
                <div className="ck-mobile-summary-panel" id="ckMobileSummaryPanel">
                  {orderSummaryContent}
                </div>
              )}
            </div>

            <div className="ck-grid-v2">
              {/* LEFT: Form Cards */}
              <div className="ck-form-col">
                {stockIssues.length > 0 && (
                  <div className="ck-alert-v2 is-error mb-5" role="alert">
                    <AlertCircle size={20} className="shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="flex-1 min-w-0">
                      <strong>Stock updated in your bag</strong>
                      <p className="mt-1 mb-2">{stockIssues.join(" ")}</p>
                      <button
                        type="button"
                        className="btn-pill btn-pill-outline"
                        onClick={() => navigate("/cart")}
                      >
                        Update bag quantities
                      </button>
                    </div>
                  </div>
                )}

                {!user && (
                  <div className="ck-card mb-5">
                    <div className="flex items-center gap-2 mb-2">
                      <Lock size={18} style={{ color: "var(--dm-green)" }} aria-hidden="true" />
                      <h2 className="ck-card-heading mb-0">Sign in to place &amp; track your order</h2>
                    </div>
                    <p className="ck-card-sub">
                      Orders are linked securely to your DAYMARK account in Firestore so you can track roast and delivery status anytime.
                    </p>
                    <div className="flex flex-wrap gap-3 mt-4">
                      <button
                        type="button"
                        className="btn-pill btn-pill-dark"
                        onClick={async () => {
                          try {
                            await loginWithGoogle();
                            showToast("Signed in with Google.");
                          } catch (err) {
                            showToast(err instanceof Error ? err.message : "Sign-in failed.");
                          }
                        }}
                      >
                        <span>Continue with Google</span>
                        <ArrowRightIcon />
                      </button>
                      <button
                        type="button"
                        className="btn-pill btn-pill-outline"
                        onClick={() => navigate("/login?redirect=/checkout")}
                      >
                        Email sign in / Register
                      </button>
                    </div>
                  </div>
                )}

                {user && !isVerified && (
                  <div className="ck-card mb-5">
                    <h2 className="ck-card-heading">Verify your email to continue</h2>
                    <p className="ck-card-sub">
                      Click the verification link sent to <strong>{user.email}</strong>, then refresh below or continue with Google.
                    </p>
                    <div className="flex flex-wrap gap-3 mt-4">
                      <button
                        type="button"
                        className="btn-pill btn-pill-dark"
                        onClick={async () => {
                          try {
                            const ok = await refreshAuthUser();
                            showToast(ok ? "Email verified!" : "Not verified yet — check your inbox.");
                          } catch (err) {
                            showToast(err instanceof Error ? err.message : "Could not refresh status.");
                          }
                        }}
                      >
                        <RefreshCw size={15} aria-hidden="true" />
                        <span>Refresh verification</span>
                      </button>
                      <button
                        type="button"
                        className="btn-pill btn-pill-outline"
                        onClick={async () => {
                          try {
                            await resendVerificationEmail();
                            showToast("Verification email resent.");
                          } catch (err) {
                            showToast(err instanceof Error ? err.message : "Could not resend email.");
                          }
                        }}
                      >
                        Resend email
                      </button>
                    </div>
                  </div>
                )}

                <form className="ck-form-v2" onSubmit={handleSubmit} noValidate>
                  {/* 1. Contact Details */}
                  <section className="ck-card" aria-labelledby="ckContactHeading">
                    <div className="ck-card-head">
                      <span className="ck-card-num">1</span>
                      <div>
                        <h2 id="ckContactHeading" className="ck-card-heading mb-0">
                          Contact details
                        </h2>
                        <p className="ck-card-sub mb-0">
                          We&apos;ll send order confirmation and delivery updates here.
                        </p>
                      </div>
                    </div>

                    <div className="ck-fields-v2 ck-fields-2">
                      <div>
                        <label className="ck-label" htmlFor="ckEmail">
                          Email address
                        </label>
                        <input
                          className={`ck-input-v2${errors.email ? " is-invalid" : ""}`}
                          id="ckEmail"
                          name="email"
                          type="email"
                          autoComplete="email"
                          placeholder="you@example.com"
                          value={form.email}
                          onChange={(e) => updateField("email", e.target.value)}
                          onBlur={() => handleBlur("email")}
                          aria-invalid={Boolean(errors.email)}
                          required
                        />
                        {errors.email && <span className="ck-error">{errors.email}</span>}
                      </div>

                      <div>
                        <label className="ck-label" htmlFor="ckPhone">
                          Mobile number <span className="ck-optional">(for delivery alerts)</span>
                        </label>
                        <div className="ck-phone-v2">
                          <span className="ck-prefix-v2" aria-hidden="true">
                            +91
                          </span>
                          <input
                            className={`ck-input-v2${errors.phone ? " is-invalid" : ""}`}
                            id="ckPhone"
                            name="phone"
                            type="tel"
                            inputMode="numeric"
                            autoComplete="tel-national"
                            maxLength={10}
                            placeholder="9876543210"
                            value={form.phone}
                            onChange={(e) => updateField("phone", e.target.value.replace(/\D/g, ""))}
                            onBlur={() => handleBlur("phone")}
                            aria-invalid={Boolean(errors.phone)}
                          />
                        </div>
                        {errors.phone && <span className="ck-error">{errors.phone}</span>}
                      </div>
                    </div>
                  </section>

                  {/* 2. Delivery Address */}
                  <section className="ck-card" aria-labelledby="ckAddressHeading">
                    <div className="ck-card-head">
                      <span className="ck-card-num">2</span>
                      <div className="flex-1 min-w-0">
                        <h2 id="ckAddressHeading" className="ck-card-heading mb-0">
                          Delivery address
                        </h2>
                        <p className="ck-card-sub mb-0">
                          Choose a saved address or enter a new destination in India.
                        </p>
                      </div>
                    </div>

                    {addressesLoading && (
                      <div className="ck-inline-loading mb-4">
                        <Loader2 size={16} className="admin-spin" aria-hidden="true" />
                        <span>Loading your saved addresses…</span>
                      </div>
                    )}

                    {savedAddresses.length > 0 && (
                      <div className="ck-addr-grid" role="radiogroup" aria-label="Saved delivery addresses">
                        {savedAddresses.map((addr) => {
                          const isSelected = selectedAddressId === addr.id && !showNewAddressForm;
                          return (
                            <button
                              key={addr.id}
                              type="button"
                              role="radio"
                              aria-checked={isSelected}
                              className={`ck-addr-card${isSelected ? " is-selected" : ""}`}
                              onClick={() => selectSavedAddress(addr)}
                            >
                              <div className="ck-addr-top">
                                <span className="ck-addr-label">
                                  <MapPin size={14} aria-hidden="true" />
                                  <span>{addr.label}</span>
                                  {addr.isDefault && <span className="ck-addr-default">Default</span>}
                                </span>
                                <span className="ck-radio-circle" aria-hidden="true">
                                  {isSelected && <Check size={12} strokeWidth={3} />}
                                </span>
                              </div>
                              <p className="ck-addr-name">
                                {addr.firstName} {addr.lastName}
                              </p>
                              <p className="ck-addr-line">
                                {addr.address}
                                {addr.apartment ? `, ${addr.apartment}` : ""}
                              </p>
                              <p className="ck-addr-line tabular-nums">
                                {addr.city}, {addr.state} — {addr.postal}
                              </p>
                              {addr.phone && (
                                <p className="ck-addr-line tabular-nums">+91 {addr.phone}</p>
                              )}
                            </button>
                          );
                        })}

                        <button
                          type="button"
                          className={`ck-addr-card is-add${showNewAddressForm ? " is-selected" : ""}`}
                          onClick={openNewAddressEntry}
                        >
                          <Plus size={20} aria-hidden="true" />
                          <span className="font-bold">Add new address</span>
                          <span className="ck-addr-line">Enter a different delivery location</span>
                        </button>
                      </div>
                    )}

                    {(showNewAddressForm || savedAddresses.length === 0) && (
                      <div className="ck-fields-v2 mt-4">
                        <div className="ck-fields-v2 ck-fields-2">
                          <div>
                            <label className="ck-label" htmlFor="ckFirst">
                              First name
                            </label>
                            <input
                              className={`ck-input-v2${errors.firstName ? " is-invalid" : ""}`}
                              id="ckFirst"
                              name="firstName"
                              type="text"
                              autoComplete="given-name"
                              placeholder="Aarav"
                              value={form.firstName}
                              onChange={(e) => updateField("firstName", e.target.value)}
                              onBlur={() => handleBlur("firstName")}
                              aria-invalid={Boolean(errors.firstName)}
                              required
                            />
                            {errors.firstName && <span className="ck-error">{errors.firstName}</span>}
                          </div>

                          <div>
                            <label className="ck-label" htmlFor="ckLast">
                              Last name
                            </label>
                            <input
                              className={`ck-input-v2${errors.lastName ? " is-invalid" : ""}`}
                              id="ckLast"
                              name="lastName"
                              type="text"
                              autoComplete="family-name"
                              placeholder="Sharma"
                              value={form.lastName}
                              onChange={(e) => updateField("lastName", e.target.value)}
                              onBlur={() => handleBlur("lastName")}
                              aria-invalid={Boolean(errors.lastName)}
                              required
                            />
                            {errors.lastName && <span className="ck-error">{errors.lastName}</span>}
                          </div>
                        </div>

                        <div>
                          <label className="ck-label" htmlFor="ckAddress">
                            Street address
                          </label>
                          <input
                            className={`ck-input-v2${errors.address ? " is-invalid" : ""}`}
                            id="ckAddress"
                            name="address"
                            type="text"
                            autoComplete="address-line1"
                            placeholder="House no., building name, street"
                            value={form.address}
                            onChange={(e) => updateField("address", e.target.value)}
                            onBlur={() => handleBlur("address")}
                            aria-invalid={Boolean(errors.address)}
                            required
                          />
                          {errors.address && <span className="ck-error">{errors.address}</span>}
                        </div>

                        <div>
                          <label className="ck-label" htmlFor="ckApt">
                            Apartment, landmark, suite <span className="ck-optional">(optional)</span>
                          </label>
                          <input
                            className="ck-input-v2"
                            id="ckApt"
                            name="apartment"
                            type="text"
                            autoComplete="address-line2"
                            placeholder="Floor, apartment, or nearby landmark"
                            value={form.apartment}
                            onChange={(e) => updateField("apartment", e.target.value)}
                          />
                        </div>

                        <div className="ck-fields-v2 ck-fields-addr-v2">
                          <div>
                            <label className="ck-label" htmlFor="ckCity">
                              City
                            </label>
                            <input
                              className={`ck-input-v2${errors.city ? " is-invalid" : ""}`}
                              id="ckCity"
                              name="city"
                              type="text"
                              autoComplete="address-level2"
                              placeholder="Bengaluru"
                              value={form.city}
                              onChange={(e) => updateField("city", e.target.value)}
                              onBlur={() => handleBlur("city")}
                              aria-invalid={Boolean(errors.city)}
                              required
                            />
                            {errors.city && <span className="ck-error">{errors.city}</span>}
                          </div>

                          <div>
                            <label className="ck-label" htmlFor="ckState">
                              State / Union territory
                            </label>
                            <select
                              className={`ck-input-v2${errors.state ? " is-invalid" : ""}`}
                              id="ckState"
                              name="state"
                              autoComplete="address-level1"
                              value={form.state}
                              onChange={(e) => updateField("state", e.target.value)}
                              onBlur={() => handleBlur("state")}
                              aria-invalid={Boolean(errors.state)}
                              required
                            >
                              <option value="">Select state</option>
                              {INDIAN_STATES.map((stateName) => (
                                <option key={stateName} value={stateName}>
                                  {stateName}
                                </option>
                              ))}
                            </select>
                            {errors.state && <span className="ck-error">{errors.state}</span>}
                          </div>

                          <div>
                            <label className="ck-label" htmlFor="ckZip">
                              PIN code
                            </label>
                            <input
                              className={`ck-input-v2 tabular-nums${errors.postal ? " is-invalid" : ""}`}
                              id="ckZip"
                              name="postal"
                              type="text"
                              inputMode="numeric"
                              autoComplete="postal-code"
                              maxLength={6}
                              placeholder="560001"
                              value={form.postal}
                              onChange={(e) => updateField("postal", e.target.value.replace(/\D/g, ""))}
                              onBlur={() => handleBlur("postal")}
                              aria-invalid={Boolean(errors.postal)}
                              required
                            />
                            {errors.postal && <span className="ck-error">{errors.postal}</span>}
                          </div>
                        </div>

                        {user && isVerified && (
                          <div className="ck-save-addr-row">
                            <label className="ck-checkbox-label">
                              <input
                                type="checkbox"
                                checked={saveNewAddress}
                                onChange={(e) => setSaveNewAddress(e.target.checked)}
                              />
                              <span>Save this address to my account</span>
                            </label>
                            {saveNewAddress && (
                              <select
                                className="ck-mini-select"
                                aria-label="Address label"
                                value={newAddressLabel}
                                onChange={(e) => setNewAddressLabel(e.target.value)}
                              >
                                <option value="Home">Home</option>
                                <option value="Work">Work</option>
                                <option value="Other">Other</option>
                              </select>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </section>

                  {/* 3. Shipping & Courier */}
                  <section className="ck-card" aria-labelledby="ckShippingHeading">
                    <div className="ck-card-head">
                      <span className="ck-card-num">3</span>
                      <div>
                        <h2 id="ckShippingHeading" className="ck-card-heading mb-0">
                          Shipping method
                        </h2>
                        <p className="ck-card-sub mb-0">
                          Calculated live from {shippingConfig.pickupCity} ({shippingConfig.pickupPincode}) to your PIN code.
                        </p>
                      </div>
                    </div>

                    {quoteError && (
                      <div className="ck-alert-v2 is-error" role="alert">
                        <AlertCircle size={18} className="shrink-0" aria-hidden="true" />
                        <span>{quoteError}</span>
                      </div>
                    )}

                    {!validPinLength && (
                      <div className="ck-alert-v2 is-info">
                        <Info size={18} className="shrink-0" aria-hidden="true" />
                        <span>
                          Enter a valid 6-digit PIN code above to check delivery serviceability, estimated transit days, and courier options.
                        </span>
                      </div>
                    )}

                    {validPinLength && quoteLoading && !quote && (
                      <div className="ck-inline-loading">
                        <Loader2 size={16} className="admin-spin" aria-hidden="true" />
                        <span>Checking courier rates for {cleanPostal}…</span>
                      </div>
                    )}

                    {validPinLength && quote && !quote.serviceable && (
                      <div className="ck-alert-v2 is-error" role="alert">
                        <AlertCircle size={18} className="shrink-0" aria-hidden="true" />
                        <div>
                          <strong>Delivery unavailable for PIN {quote.destinationPincode}</strong>
                          <p className="mt-1 mb-0">{quote.unavailableReason}</p>
                        </div>
                      </div>
                    )}

                    {validPinLength && quote && quote.serviceable && (
                      <div className="ck-shipping-results">
                        <div className="ck-zone-bar-v2">
                          <span className="flex items-center gap-2 font-bold">
                            <Truck size={15} style={{ color: "var(--dm-green)" }} aria-hidden="true" />
                            <span className="tabular-nums">
                              {quote.pickupPincode} → {quote.destinationPincode}
                            </span>
                            <span className="ck-zone-sep">·</span>
                            <span>{quote.zoneLabel}</span>
                          </span>
                          <span className="ck-zone-tag-v2">
                            {quote.rateSource === "free_shipping" ? "Free shipping" : "Zone & weight"}
                          </span>
                        </div>

                        {qualifiesFree ? (
                          <div className="ck-alert-v2 is-success">
                            <CheckCircle2 size={18} className="shrink-0" aria-hidden="true" />
                            <div>
                              <strong>Free standard shipping applied ({freeShippingLabel})</strong>
                              <p className="mt-1 mb-0">
                                Estimated delivery: <strong>{quote.estimatedDeliveryLabel}</strong>
                              </p>
                            </div>
                          </div>
                        ) : (
                          <div className="ck-option-stack">
                            {quote.courierOptions.map((option) => {
                              const active = option.id === quote.selectedCourierId;
                              return (
                                <label
                                  key={option.id}
                                  className={`ck-choice-card${active ? " is-selected" : ""}`}
                                >
                                  <input
                                    type="radio"
                                    name="shippingCourier"
                                    value={option.id}
                                    checked={active}
                                    onChange={() => setSelectedCourierId(option.id)}
                                  />
                                  <span className="ck-choice-body">
                                    <span className="ck-choice-top">
                                      <span className="ck-choice-title">{option.name}</span>
                                      <span className="ck-choice-price tabular-nums">
                                        {formatPrice(option.shippingCharge)}
                                      </span>
                                    </span>
                                    <span className="ck-choice-desc">
                                      {option.mode} · Est. {option.etdLabel}
                                      {option.codSupported ? " · COD eligible" : " · Prepaid only"}
                                    </span>
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </section>

                  {/* 4. Payment Method */}
                  <section className="ck-card" aria-labelledby="ckPaymentHeading">
                    <div className="ck-card-head">
                      <span className="ck-card-num">4</span>
                      <div>
                        <h2 id="ckPaymentHeading" className="ck-card-heading mb-0">
                          Payment method
                        </h2>
                        <p className="ck-card-sub mb-0">
                          Choose how you&apos;d like to pay for your order.
                        </p>
                      </div>
                    </div>

                    <div className="ck-option-stack">
                      <label className={`ck-choice-card${paymentOption === "upi" ? " is-selected" : ""}`}>
                        <input
                          type="radio"
                          name="paymentOption"
                          value="upi"
                          checked={paymentOption === "upi"}
                          onChange={() => setPaymentOption("upi")}
                        />
                        <span className="ck-choice-icon" aria-hidden="true">
                          <Smartphone size={20} />
                        </span>
                        <span className="ck-choice-body">
                          <span className="ck-choice-top">
                            <span className="ck-choice-title">UPI</span>
                            <span className="ck-choice-fee is-free">₹0 fee</span>
                          </span>
                          <span className="ck-choice-desc">
                            Google Pay, PhonePe, Paytm, or any UPI app. No COD surcharge.
                          </span>
                        </span>
                      </label>

                      <label className={`ck-choice-card${paymentOption === "card" ? " is-selected" : ""}`}>
                        <input
                          type="radio"
                          name="paymentOption"
                          value="card"
                          checked={paymentOption === "card"}
                          onChange={() => setPaymentOption("card")}
                        />
                        <span className="ck-choice-icon" aria-hidden="true">
                          <CreditCard size={20} />
                        </span>
                        <span className="ck-choice-body">
                          <span className="ck-choice-top">
                            <span className="ck-choice-title">Credit / Debit Card</span>
                            <span className="ck-choice-fee is-free">₹0 fee</span>
                          </span>
                          <span className="ck-choice-desc">
                            Visa, Mastercard, RuPay, and NetBanking supported once live gateway is enabled.
                          </span>
                        </span>
                      </label>

                      <label
                        className={`ck-choice-card${paymentOption === "cod" ? " is-selected" : ""}${
                          quote && !quote.codAvailable ? " is-disabled" : ""
                        }`}
                      >
                        <input
                          type="radio"
                          name="paymentOption"
                          value="cod"
                          checked={paymentOption === "cod"}
                          disabled={Boolean(quote && !quote.codAvailable)}
                          onChange={() => setPaymentOption("cod")}
                        />
                        <span className="ck-choice-icon" aria-hidden="true">
                          <Banknote size={20} />
                        </span>
                        <span className="ck-choice-body">
                          <span className="ck-choice-top">
                            <span className="ck-choice-title">Cash on Delivery (COD)</span>
                            <span className="ck-choice-fee tabular-nums">
                              {quote && !quote.codAvailable
                                ? "Unavailable"
                                : selectedCourier
                                  ? `+${formatPrice(selectedCourier.codFee)}`
                                  : "Fee by PIN"}
                            </span>
                          </span>
                          <span className="ck-choice-desc">
                            {quote && !quote.codAvailable
                              ? quote.codUnavailableReason ||
                                "COD isn't available for this destination or order total."
                              : "Pay in cash or UPI at your doorstep upon delivery."}
                          </span>
                        </span>
                      </label>
                    </div>

                    {(paymentOption === "upi" || paymentOption === "card") ? (
                      razorpayStatus.configured ? (
                        razorpayStatus.mode === "test" ? (
                          <div className="ck-alert-v2 is-success mt-4">
                            <ShieldCheck size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
                            <span>
                              <strong>Razorpay Test Mode connected:</strong> No real money will be charged. In the popup, use test UPI <strong>success@razorpay</strong> or a Razorpay test card to verify payment end-to-end.
                            </span>
                          </div>
                        ) : (
                          <div className="ck-alert-v2 is-success mt-4">
                            <ShieldCheck size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
                            <span>
                              <strong>Secured by Razorpay:</strong> Complete your payment securely via UPI, card, or NetBanking with server-side signature verification.
                            </span>
                          </div>
                        )
                      ) : (
                        <div className="ck-alert-v2 is-info mt-4">
                          <Info size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
                          <span>
                            <strong>Razorpay gateway pending on this host:</strong> Test checkout runs on your deployed Vercel site once <strong>RAZORPAY_KEY_ID</strong> and <strong>RAZORPAY_KEY_SECRET</strong> are set. Placing an order here saves it with status <strong>Pending Payment</strong> (no money charged).
                          </span>
                        </div>
                      )
                    ) : (
                      <div className="ck-alert-v2 is-success mt-4">
                        <CheckCircle2 size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span>
                          Total payable on delivery:{" "}
                          <strong className="tabular-nums">{formatPrice(finalTotal)}</strong>
                          {quote?.codFee ? ` (includes ${formatPrice(quote.codFee)} COD fee)` : ""}.
                        </span>
                      </div>
                    )}
                  </section>

                  {/* Submit Error & Retry */}
                  {submitError && (
                    <div className="ck-alert-v2 is-error" role="alert">
                      <AlertCircle size={19} className="shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="flex-1 min-w-0">
                        <strong>Order could not be placed</strong>
                        <p className="mt-1 mb-2">{submitError}</p>
                        {submitErrorPaymentId && pendingRecovery ? (
                          <button
                            type="button"
                            className="btn-pill btn-pill-dark"
                            disabled={recoveringPayment}
                            onClick={() => void attemptRecoverPendingPayment(pendingRecovery, true)}
                          >
                            {recoveringPayment ? (
                              <Loader2 size={14} className="admin-spin" aria-hidden="true" />
                            ) : (
                              <RefreshCw size={14} aria-hidden="true" />
                            )}
                            <span>Verify &amp; Recover Existing Payment</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn-pill btn-pill-outline"
                            disabled={submitting || recoveringPayment}
                            onClick={() => void handleSubmit()}
                          >
                            <RefreshCw size={14} aria-hidden="true" />
                            <span>Try again</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Place Order CTA */}
                  <div className="ck-submit-card">
                    <button
                      type="submit"
                      className="btn-pill btn-pill-dark w-full ck-place-btn"
                      disabled={isSubmitDisabled}
                      aria-busy={submitting}
                    >
                      {submitting ? (
                        <>
                          <Loader2 size={18} className="admin-spin" aria-hidden="true" />
                          <span>
                            {submitStage === "paying"
                              ? "Verifying with Razorpay…"
                              : "Placing your order…"}
                          </span>
                        </>
                      ) : useRazorpayPrepaid ? (
                        <>
                          <span>
                            Pay {formatPrice(finalTotal)} with Razorpay
                            {razorpayStatus.mode === "test" ? " (Test)" : ""}
                          </span>
                          <ArrowRightIcon />
                        </>
                      ) : (
                        <>
                          <span>Place Order – {formatPrice(finalTotal)}</span>
                          <ArrowRightIcon />
                        </>
                      )}
                    </button>
                    <div className="ck-submit-meta">
                      <span>
                        <Lock size={13} aria-hidden="true" /> Stock verified &amp; synced live in Firestore
                      </span>
                      <a
                        href="/cart"
                        className="back-link"
                        onClick={(e) => {
                          e.preventDefault();
                          navigate("/cart");
                        }}
                      >
                        <ArrowLeftIcon />
                        <span>Return to bag</span>
                      </a>
                    </div>
                  </div>
                </form>
              </div>

              {/* RIGHT: Sticky Desktop Order Summary */}
              <div className="ck-summary-col">
                <aside className="ck-summary-v2" aria-label="Order summary">
                  <div className="ck-summary-head-v2">
                    <h2 className="ck-summary-title">Order summary</h2>
                    <span className="ck-summary-count tabular-nums">
                      {itemCount} item{itemCount === 1 ? "" : "s"}
                    </span>
                  </div>
                  {orderSummaryContent}
                </aside>
              </div>
            </div>
          </div>
        </section>
      )}

      {showStickyBar &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="ck-sticky-bar" role="region" aria-label="Checkout payment bar">
            <div className="ck-container ck-sticky-bar-inner">
              <div className="ck-sticky-total" aria-live="polite">
                <span className="ck-sticky-label">
                  Total payable
                  <span className="ck-sticky-meta">
                    {" "}· {itemCount} item{itemCount === 1 ? "" : "s"}
                  </span>
                </span>
                <span className="ck-sticky-amount tabular-nums">{formatPrice(finalTotal)}</span>
              </div>

              <button
                type="button"
                className="btn-pill btn-pill-dark ck-sticky-pay-btn"
                disabled={isSubmitDisabled}
                aria-busy={submitting}
                onClick={() => void handleSubmit()}
              >
                {submitting ? (
                  <>
                    <Loader2 size={17} className="admin-spin shrink-0" aria-hidden="true" />
                    <span>
                      {submitStage === "paying"
                        ? "Verifying…"
                        : "Placing order…"}
                    </span>
                  </>
                ) : (
                  <>
                    <span>{stickyPayLabel}</span>
                    <ArrowRightIcon />
                  </>
                )}
              </button>
            </div>
          </div>,
          document.body
        )}

      {/* Small non-intrusive popup for previous payment awaiting verification */}
      {pendingRecovery && !recoveryPopupDismissed && typeof document !== "undefined" &&
        createPortal(
          <aside
            role="status"
            aria-live="polite"
            className="fixed bottom-5 right-5 z-50 w-[calc(100%-2.5rem)] max-w-sm rounded-2xl border border-[#DED7C2] bg-[#FAF8F2] p-4 shadow-2xl transition-all"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#EAE2D0] text-[#17332A]">
                  <Clock3 size={17} aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h4 className="text-xs font-bold text-[#17332A] leading-snug mb-1">
                    Previous payment is awaiting verification
                  </h4>
                  <p className="text-xs text-[#555046] mb-1">
                    Payment amount:{" "}
                    <strong className="tabular-nums text-[#17332A]">
                      {formatPrice(pendingRecovery.amountInRupees)}
                    </strong>
                  </p>
                  {pendingRecovery.razorpayPaymentId && (
                    <p className="text-[11px] font-mono text-[#6B6558] truncate mb-1">
                      ID: {pendingRecovery.razorpayPaymentId}
                    </p>
                  )}
                  {recoveryNotice && (
                    <p className="text-[11px] font-medium text-[#B7741A] mb-2 leading-relaxed bg-[#F5EDE0] rounded-md px-2 py-1">
                      {recoveryNotice}
                    </p>
                  )}
                  <div className="mt-2.5 flex items-center gap-2">
                    <button
                      type="button"
                      className="btn-pill btn-pill-dark text-xs py-1.5 px-3.5"
                      disabled={recoveringPayment}
                      onClick={() => void attemptRecoverPendingPayment(pendingRecovery, true)}
                    >
                      {recoveringPayment ? (
                        <Loader2 size={13} className="admin-spin shrink-0" aria-hidden="true" />
                      ) : (
                        <RefreshCw size={13} className="shrink-0" aria-hidden="true" />
                      )}
                      <span>{recoveringPayment ? "Verifying…" : "Verify Payment"}</span>
                    </button>
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="rounded-lg p-1 text-[#6B6558] hover:bg-[#EAE2D0] hover:text-[#17332A] transition-colors shrink-0"
                aria-label="Close notification"
                onClick={() => setRecoveryPopupDismissed(true)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </aside>,
          document.body
        )}
    </main>
  );
}
