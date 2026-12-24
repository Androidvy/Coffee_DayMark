import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Coffee,
  Edit3,
  Home,
  LogOut,
  Mail,
  MapPin,
  Package,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Truck,
  UserRound,
  X,
} from "lucide-react";
import type { DeliveryStatus } from "../../shared/shippingTypes";
import { formatPrice, INDIAN_STATES } from "../data/products";
import { EmailVerificationCard } from "../components/account/EmailVerificationCard";
import { OrderActivityTimeline } from "../components/OrderActivityTimeline";
import {
  formatIstCompact,
  formatIstDate,
  formatIstDateTime,
  formatIstDay,
  formatIstTime,
  NOT_AVAILABLE,
} from "../utils/dateTime";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { useRevealObserver } from "../hooks/useReveal";
import {
  deleteUserAddress,
  fetchUserAddresses,
  saveUserAddress,
  setDefaultUserAddress,
  subscribeCustomerOrders,
  type AdminOrderRecord,
  type CustomerAddress,
} from "../services/firebaseStore";
import { ResilientImage } from "../components/ResilientImage";
import { ArrowRightIcon } from "../components/Icons";
import {
  buildInvalidSessionLoginUrl,
  classifyInvalidAuthError,
} from "../utils/authSession";
import {
  canRetryOrderPayment,
  getOrderLifecycleInfo,
} from "../utils/orderStatus";
import {
  checkRazorpayPaymentStatusApi,
  saveLastPaymentSession,
  savePendingVerificationSession,
} from "../services/paymentStore";
import {
  openRazorpayRetryPaymentFlow,
  type RazorpayFlowError,
} from "../services/razorpayClient";

type AccountTab = "orders" | "addresses" | "profile";
type OrderFilter = "all" | "active" | "delivered";

const ORDER_STEPS: { status: DeliveryStatus; label: string }[] = [
  { status: "Order Placed", label: "Order Placed" },
  { status: "Roasted & Packed", label: "Roasted & Packed" },
  { status: "Dispatched", label: "Dispatched" },
  { status: "Out for Delivery", label: "Out for Delivery" },
  { status: "Delivered", label: "Delivered" },
];

const FALLBACK_BAG_IMAGE = "/assets/aistudio/Morning_coffee_campaign_55f4ca95.webp";

function getUserFriendlyError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  if (!raw) return fallback;
  if (raw.trim().startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as { error?: unknown };
      if (typeof parsed.error === "string" && parsed.error.trim()) {
        return parsed.error.trim();
      }
    } catch {
      /* fall through to raw */
    }
  }
  return raw;
}

function getInitials(name: string, email: string | null): string {
  const source = name.trim() || (email ? email.split("@")[0] : "DM");
  const parts = source.split(/[\s._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function formatDate(iso: string | undefined, opts?: Intl.DateTimeFormatOptions): string {
  if (!iso) return NOT_AVAILABLE;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return NOT_AVAILABLE;
  if (opts) {
    return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", ...opts }).format(parsed);
  }
  return formatIstDate(iso);
}

function getStatusTone(status: DeliveryStatus): { className: string; icon: typeof CheckCircle2 } {
  switch (status) {
    case "Delivered":
      return { className: "is-delivered", icon: CheckCircle2 };
    case "Out for Delivery":
    case "Dispatched":
      return { className: "is-transit", icon: Truck };
    case "Roasted & Packed":
      return { className: "is-roasting", icon: Coffee };
    case "Order Placed":
    default:
      return { className: "is-placed", icon: Clock };
  }
}

function getOrderDisplayState(order: AdminOrderRecord): {
  kind: ReturnType<typeof getOrderLifecycleInfo>["kind"];
  isConfirmed: boolean;
  isUnpaidOrFailed: boolean;
  canRetry: boolean;
  label: string;
  note?: string;
  className: string;
  icon: typeof CheckCircle2;
  colorClass: string;
} {
  const info = getOrderLifecycleInfo(order);
  const canRetry = canRetryOrderPayment(order);

  if (info.kind === "failed" || info.kind === "cancelled") {
    return {
      kind: info.kind,
      isConfirmed: false,
      isUnpaidOrFailed: true,
      canRetry,
      label: info.label,
      note: info.customerNote,
      className: "is-placed",
      icon: AlertCircle,
      colorClass: "text-red-700",
    };
  }
  if (info.kind === "expired" || info.kind === "awaiting_payment") {
    return {
      kind: info.kind,
      isConfirmed: false,
      isUnpaidOrFailed: true,
      canRetry,
      label: info.label,
      note: info.customerNote,
      className: "is-placed",
      icon: Clock,
      colorClass: "text-amber-700",
    };
  }
  if (info.kind === "refund_required") {
    return {
      kind: info.kind,
      isConfirmed: false,
      isUnpaidOrFailed: false,
      canRetry: false,
      label: info.label,
      note: info.customerNote,
      className: "is-placed",
      icon: AlertCircle,
      colorClass: "text-amber-700",
    };
  }
  if (info.kind === "refunded") {
    return {
      kind: info.kind,
      isConfirmed: false,
      isUnpaidOrFailed: false,
      canRetry: false,
      label: info.label,
      note: info.customerNote,
      className: "is-delivered",
      icon: CheckCircle2,
      colorClass: "",
    };
  }
  const tone = getStatusTone(order.deliveryStatus);
  return {
    kind: info.kind,
    isConfirmed: true,
    isUnpaidOrFailed: false,
    canRetry: false,
    label: info.label,
    className: tone.className,
    icon: tone.icon,
    colorClass: "",
  };
}

function OrderItemThumb({ image, name }: { image?: string; name: string }) {
  const [failed, setFailed] = useState(false);

  if (!image || failed) {
    return (
      <div className="acct-item-thumb is-fallback" aria-hidden="true">
        <Coffee size={20} strokeWidth={1.7} />
      </div>
    );
  }

  return (
    <div className="acct-item-thumb">
      <ResilientImage
        src={image}
        fallbackSrc={FALLBACK_BAG_IMAGE}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    </div>
  );
}

function OrderProgressTimeline({ status, compact = false }: { status: DeliveryStatus; compact?: boolean }) {
  const foundIdx = ORDER_STEPS.findIndex((s) => s.status === status);
  const activeIdx = foundIdx >= 0 ? foundIdx : 0;
  const ratio = Math.max(0, Math.min(1, activeIdx / (ORDER_STEPS.length - 1)));

  return (
    <div
      className={`acct-timeline${compact ? " is-compact" : ""}`}
      role="group"
      aria-label={`Order progress: ${status}`}
    >
      <div className="acct-timeline-rail" aria-hidden="true">
        <div
          className="acct-timeline-fill"
          style={{ transform: `scaleX(${ratio})` }}
        />
      </div>
      <ol className="acct-timeline-steps">
        {ORDER_STEPS.map((step, idx) => {
          const isCompleted = idx < activeIdx || (status === "Delivered" && idx === activeIdx);
          const isCurrent = idx === activeIdx && status !== "Delivered";
          const stateClass = isCompleted ? "is-done" : isCurrent ? "is-current" : "is-upcoming";
          return (
            <li
              key={step.status}
              className={`acct-timeline-step ${stateClass}`}
              style={{ "--step-idx": idx } as React.CSSProperties}
            >
              <span className="acct-timeline-node" aria-hidden="true">
                {isCompleted ? <Check size={13} strokeWidth={2.5} /> : idx + 1}
              </span>
              <span className="acct-timeline-label">{step.label}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const EMPTY_ADDR_FORM: Omit<CustomerAddress, "userId"> = {
  id: "",
  label: "Home",
  firstName: "",
  lastName: "",
  phone: "",
  address: "",
  apartment: "",
  city: "",
  state: "Karnataka",
  postal: "",
  isDefault: false,
};

export function AccountPage() {
  const { search, navigate, showToast, setSavedPincode, productMap } = useCart();
  const {
    user,
    authReady,
    isVerified,
    isAdmin,
    profile,
    loginWithGoogle,
    resendVerificationEmail,
    refreshAuthUser,
    forceInvalidateSession,
    logout,
    updateProfileData,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<AccountTab>("orders");
  const [orderFilter, setOrderFilter] = useState<OrderFilter>("all");
  const [orders, setOrders] = useState<AdminOrderRecord[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const [ordersError, setOrdersError] = useState<string | null>(null);
  const [ordersRetryKey, setOrdersRetryKey] = useState(0);

  const [addresses, setAddresses] = useState<CustomerAddress[]>([]);
  const [addressesLoading, setAddressesLoading] = useState(true);
  const [addressesError, setAddressesError] = useState<string | null>(null);
  const [refreshingAll, setRefreshingAll] = useState(false);

  const [avatarFailed, setAvatarFailed] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<AdminOrderRecord | null>(null);
  const [retryingOrderId, setRetryingOrderId] = useState<string | null>(null);
  const [checkingOrderId, setCheckingOrderId] = useState<string | null>(null);
  const [orderActionError, setOrderActionError] = useState<{ orderId: string; message: string } | null>(null);
  const retryingOrderRef = useRef<string | null>(null);
  const [showVerifiedBanner, setShowVerifiedBanner] = useState(false);
  const wasUnverifiedRef = useRef<boolean | null>(null);
  const autoVerifyBusyRef = useRef(false);

  // Reset retry button lock if the customer returns from Razorpay via browser Back (bfcache)
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        retryingOrderRef.current = null;
        setRetryingOrderId(null);
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const [profForm, setProfForm] = useState({
    displayName: "",
    phone: "",
    defaultPincode: "",
    coffeePreference: "whole-bean" as "whole-bean" | "ground",
  });
  const [profError, setProfError] = useState<string | null>(null);
  const [savingProf, setSavingProf] = useState(false);

  const [addrFormOpen, setAddrFormOpen] = useState(false);
  const [editingAddrId, setEditingAddrId] = useState<string | null>(null);
  const [addrError, setAddrError] = useState<string | null>(null);
  const [savingAddr, setSavingAddr] = useState(false);
  const [busyAddrId, setBusyAddrId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [addrForm, setAddrForm] = useState<Omit<CustomerAddress, "userId">>(EMPTY_ADDR_FORM);

  useRevealObserver(`account-${Boolean(user)}-${isVerified}-${activeTab}`);

  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.photoURL]);

  useEffect(() => {
    if (profile || user) {
      setProfForm({
        displayName: profile?.displayName || user?.displayName || "",
        phone: profile?.phone || "",
        defaultPincode: profile?.defaultPincode || "",
        coffeePreference: profile?.coffeePreference === "ground" ? "ground" : "whole-bean",
      });
    }
  }, [profile, user]);

  // Handle Escape key & body scroll lock when Order Details modal is open
  useEffect(() => {
    if (!selectedOrder) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedOrder(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [selectedOrder]);

  const userId = user?.uid ?? null;
  const orderSubCallbacksRef = useRef({ forceInvalidateSession, navigate, showToast });
  orderSubCallbacksRef.current = { forceInvalidateSession, navigate, showToast };

  // Live Firestore subscription for customer orders so status/AWB changes reflect automatically
  useEffect(() => {
    if (!authReady || !userId || !isVerified) {
      setOrders([]);
      setOrdersLoading(false);
      setOrdersError(null);
      return;
    }

    setOrdersLoading(true);
    setOrdersError(null);
    const unsub = subscribeCustomerOrders(
      userId,
      (liveOrders) => {
        setOrders(liveOrders);
        setOrdersLoading(false);
        setOrdersError(null);
        // Keep the open Order Details modal in sync when admin updates status/AWB
        setSelectedOrder((prev) =>
          prev ? liveOrders.find((o) => o.id === prev.id) || prev : null
        );
      },
      async (err) => {
        const invalidAuth = classifyInvalidAuthError(err);
        if (invalidAuth) {
          await orderSubCallbacksRef.current.forceInvalidateSession();
          orderSubCallbacksRef.current.showToast(invalidAuth.message);
          orderSubCallbacksRef.current.navigate(
            buildInvalidSessionLoginUrl("/account", invalidAuth.code),
            { replace: true }
          );
          return;
        }
        setOrdersError(
          getUserFriendlyError(
            err,
            "We couldn't load your orders right now. Please try again."
          )
        );
        setOrdersLoading(false);
      }
    );

    return unsub;
  }, [authReady, userId, isVerified, ordersRetryKey]);

  const loadAddresses = useCallback(async () => {
    if (!user || !isVerified) {
      setAddresses([]);
      setAddressesLoading(false);
      setAddressesError(null);
      return;
    }
    setAddressesLoading(true);
    setAddressesError(null);
    try {
      const custAddrs = await fetchUserAddresses(user.uid);
      const sorted = [...custAddrs].sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
      setAddresses(sorted);
    } catch (err) {
      const invalidAuth = classifyInvalidAuthError(err);
      if (invalidAuth) {
        await forceInvalidateSession();
        showToast(invalidAuth.message);
        navigate(buildInvalidSessionLoginUrl("/account", invalidAuth.code), { replace: true });
        return;
      }
      setAddressesError(
        getUserFriendlyError(
          err,
          "We couldn't load your saved addresses. Please try again."
        )
      );
    } finally {
      setAddressesLoading(false);
    }
  }, [user, isVerified, forceInvalidateSession, navigate, showToast]);

  useEffect(() => {
    if (!authReady) return;
    void loadAddresses();
  }, [authReady, loadAddresses]);

  // Track unverified -> verified transition to celebrate unlocking the account
  useEffect(() => {
    if (!authReady || !userId) {
      wasUnverifiedRef.current = null;
      setShowVerifiedBanner(false);
      return;
    }
    if (wasUnverifiedRef.current === null) {
      wasUnverifiedRef.current = !isVerified;
      return;
    }
    if (wasUnverifiedRef.current && isVerified) {
      wasUnverifiedRef.current = false;
      setShowVerifiedBanner(true);
      showToast("Email verified! Your account is now unlocked.");
    } else if (!isVerified) {
      wasUnverifiedRef.current = true;
    }
  }, [authReady, userId, isVerified, showToast]);

  // Auto-dismiss the success banner after a calm reading interval
  useEffect(() => {
    if (!showVerifiedBanner) return;
    const timer = window.setTimeout(() => setShowVerifiedBanner(false), 12_000);
    return () => window.clearTimeout(timer);
  }, [showVerifiedBanner]);

  // Automatically detect when user verifies their email and returns to this tab
  useEffect(() => {
    if (!authReady || !userId || isVerified) return;

    let checks = 0;
    const maxChecks = 60; // ~10 minutes while tab stays open & visible

    const checkOnce = async () => {
      if (autoVerifyBusyRef.current) return;
      if (document.visibilityState === "hidden") return;
      autoVerifyBusyRef.current = true;
      try {
        await refreshAuthUser();
      } catch {
        /* ignore transient background checks */
      } finally {
        autoVerifyBusyRef.current = false;
      }
    };

    const onFocusOrVisibility = () => {
      if (document.visibilityState !== "visible") return;
      void checkOnce();
    };

    window.addEventListener("focus", onFocusOrVisibility);
    document.addEventListener("visibilitychange", onFocusOrVisibility);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      checks += 1;
      if (checks > maxChecks) {
        window.clearInterval(intervalId);
        return;
      }
      void checkOnce();
    }, 10_000);

    return () => {
      window.removeEventListener("focus", onFocusOrVisibility);
      document.removeEventListener("visibilitychange", onFocusOrVisibility);
      window.clearInterval(intervalId);
    };
  }, [authReady, userId, isVerified, refreshAuthUser]);

  useEffect(() => {
    const params = new URLSearchParams(search);
    if (params.get("verified") !== "1" || !authReady || !userId) return;
    void refreshAuthUser()
      .then((verified) => {
        if (verified) {
          setShowVerifiedBanner(true);
          showToast("Email verified! Welcome to DAYMARK.");
        }
      })
      .catch(() => undefined)
      .finally(() => {
        navigate("/account", { replace: true });
      });
  }, [search, authReady, userId, refreshAuthUser, showToast, navigate]);

  const handleManualRefresh = async () => {
    if (!user || !isVerified) return;
    setRefreshingAll(true);
    try {
      setOrdersRetryKey((k) => k + 1);
      await loadAddresses();
      showToast("Account synced.");
    } finally {
      setRefreshingAll(false);
    }
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = profForm.displayName.trim();
    const cleanPhone = profForm.phone.replace(/\D/g, "");
    const cleanPin = profForm.defaultPincode.replace(/\D/g, "");

    if (!cleanName) {
      setProfError("Please enter your full name.");
      return;
    }
    if (cleanPhone && cleanPhone.length !== 10) {
      setProfError("Mobile number must be 10 digits.");
      return;
    }
    if (cleanPin && !/^[1-9][0-9]{5}$/.test(cleanPin)) {
      setProfError("Enter a valid 6-digit Indian PIN code.");
      return;
    }

    setProfError(null);
    setSavingProf(true);
    try {
      await updateProfileData({
        displayName: cleanName,
        phone: cleanPhone,
        defaultPincode: cleanPin,
        coffeePreference: profForm.coffeePreference,
      });
      if (cleanPin) {
        setSavedPincode(cleanPin);
      }
      showToast("Profile updated.");
    } catch (err) {
      const invalidAuth = classifyInvalidAuthError(err);
      if (invalidAuth) {
        await forceInvalidateSession();
        showToast(invalidAuth.message);
        navigate(buildInvalidSessionLoginUrl("/account", invalidAuth.code), { replace: true });
        return;
      }
      const msg = getUserFriendlyError(err, "Could not update profile.");
      setProfError(msg);
      showToast(msg);
    } finally {
      setSavingProf(false);
    }
  };

  const openNewAddressForm = () => {
    setEditingAddrId(null);
    setAddrError(null);
    const fullName = (profile?.displayName || user?.displayName || "").trim();
    const [first = "", ...rest] = fullName.split(/\s+/);
    setAddrForm({
      ...EMPTY_ADDR_FORM,
      firstName: first,
      lastName: rest.join(" "),
      phone: (profile?.phone || "").replace(/\D/g, "").slice(0, 10),
      postal: (profile?.defaultPincode || "").replace(/\D/g, "").slice(0, 6),
      isDefault: addresses.length === 0,
    });
    setAddrFormOpen(true);
  };

  const openEditAddressForm = (addr: CustomerAddress) => {
    setEditingAddrId(addr.id);
    setAddrError(null);
    setAddrForm({
      id: addr.id,
      label: addr.label,
      firstName: addr.firstName,
      lastName: addr.lastName,
      phone: addr.phone,
      address: addr.address,
      apartment: addr.apartment || "",
      city: addr.city,
      state: addr.state || "Karnataka",
      postal: addr.postal,
      isDefault: addr.isDefault,
    });
    setAddrFormOpen(true);
  };

  const handleSaveAddress = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setAddrError(null);
    setSavingAddr(true);
    try {
      await saveUserAddress(user.uid, {
        ...addrForm,
        id: editingAddrId || undefined,
      });
      await loadAddresses();
      setAddrFormOpen(false);
      setEditingAddrId(null);
      setAddrForm(EMPTY_ADDR_FORM);
      showToast(editingAddrId ? "Address updated." : "Address saved.");
    } catch (err) {
      const invalidAuth = classifyInvalidAuthError(err);
      if (invalidAuth) {
        await forceInvalidateSession();
        showToast(invalidAuth.message);
        navigate(buildInvalidSessionLoginUrl("/account", invalidAuth.code), { replace: true });
        return;
      }
      const msg = getUserFriendlyError(err, "Could not save address.");
      setAddrError(msg);
      showToast(msg);
    } finally {
      setSavingAddr(false);
    }
  };

  const handleSetDefaultAddress = async (addressId: string) => {
    if (!user) return;
    setBusyAddrId(addressId);
    try {
      await setDefaultUserAddress(user.uid, addressId);
      setAddresses((prev) =>
        [...prev]
          .map((a) => ({ ...a, isDefault: a.id === addressId }))
          .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
      );
      showToast("Default delivery address updated.");
    } catch (err) {
      const invalidAuth = classifyInvalidAuthError(err);
      if (invalidAuth) {
        await forceInvalidateSession();
        showToast(invalidAuth.message);
        navigate(buildInvalidSessionLoginUrl("/account", invalidAuth.code), { replace: true });
        return;
      }
      showToast(getUserFriendlyError(err, "Could not update default address."));
    } finally {
      setBusyAddrId(null);
    }
  };

  const handleDeleteAddress = async (addr: CustomerAddress) => {
    if (!user) return;
    setBusyAddrId(addr.id);
    try {
      await deleteUserAddress(user.uid, addr.id);
      const remaining = addresses.filter((a) => a.id !== addr.id);
      setAddresses(remaining);
      setConfirmDeleteId(null);
      if (editingAddrId === addr.id) {
        setAddrFormOpen(false);
        setEditingAddrId(null);
      }
      if (addr.isDefault && remaining.length > 0) {
        await setDefaultUserAddress(user.uid, remaining[0].id).catch(() => undefined);
        await loadAddresses();
      }
      showToast("Address removed.");
    } catch (err) {
      const invalidAuth = classifyInvalidAuthError(err);
      if (invalidAuth) {
        await forceInvalidateSession();
        showToast(invalidAuth.message);
        navigate(buildInvalidSessionLoginUrl("/account", invalidAuth.code), { replace: true });
        return;
      }
      showToast(getUserFriendlyError(err, "Could not delete address."));
    } finally {
      setBusyAddrId(null);
    }
  };

  const buildItemSnapshots = useCallback(
    (order: AdminOrderRecord) =>
      order.items.map((item) => {
        const prod = productMap.get(item.id);
        return {
          id: item.id,
          name: item.name,
          qty: item.qty,
          unitPrice: item.unitPrice,
          image: prod?.image,
          bg: prod?.bg,
        };
      }),
    [productMap]
  );

  const handleRetryPayment = useCallback(
    async (order: AdminOrderRecord) => {
      if (!user) {
        showToast("Please sign in to retry your payment.");
        return;
      }
      if (retryingOrderRef.current) return;
      retryingOrderRef.current = order.id;
      setRetryingOrderId(order.id);
      setOrderActionError(null);

      const paymentOption: "upi" | "card" = order.paymentOption === "card" ? "card" : "upi";
      const customerName =
        `${order.address?.firstName || ""} ${order.address?.lastName || ""}`.trim() ||
        profile?.displayName ||
        user.displayName ||
        "DAYMARK Customer";
      const itemsSnapshot = buildItemSnapshots(order);

      try {
        const idToken = await user.getIdToken();
        await openRazorpayRetryPaymentFlow({
          idToken,
          orderId: order.id,
          paymentOption,
          customerName,
          customerEmail: order.email || user.email || "",
          customerPhone: order.phone || profile?.phone || "",
          description: `Retry payment for ${order.orderNumber}`,
          timeoutSeconds: 300,
          onPaymentSubmitted: async (info) => {
            saveLastPaymentSession({
              attemptId: info.attemptId,
              orderId: order.id,
              items: itemsSnapshot,
              email: order.email || user.email || undefined,
            });
            savePendingVerificationSession({
              orderId: order.id,
              orderNumber: order.orderNumber,
              attemptId: info.attemptId,
              razorpayOrderId: info.razorpayOrderId,
              razorpayPaymentId: info.razorpayPaymentId,
              razorpaySignature: info.razorpaySignature,
              expectedAmountInPaise: info.expectedAmountInPaise,
              amountInRupees: Math.round(info.expectedAmountInPaise) / 100,
              mode: info.mode,
              paymentOption: info.paymentOption,
              email: order.email || user.email || undefined,
              items: itemsSnapshot,
              createdAt: new Date().toISOString(),
            });
            setSelectedOrder(null);
            navigate(
              `/payment-verification?order=${encodeURIComponent(order.id)}&attempt=${encodeURIComponent(info.attemptId)}`
            );
          },
          onPaymentFailedEvent: async (info) => {
            if (info.paymentId) {
              saveLastPaymentSession({
                attemptId: info.attemptId,
                orderId: order.id,
                items: itemsSnapshot,
                email: order.email || user.email || undefined,
              });
              savePendingVerificationSession({
                orderId: order.id,
                orderNumber: order.orderNumber,
                attemptId: info.attemptId,
                razorpayOrderId: info.razorpayOrderId,
                razorpayPaymentId: info.paymentId,
                expectedAmountInPaise: info.expectedAmountInPaise,
                amountInRupees: Math.round(info.expectedAmountInPaise) / 100,
                mode: info.mode,
                paymentOption: info.paymentOption,
                email: order.email || user.email || undefined,
                items: itemsSnapshot,
                failureHint: info.failureReason,
                failureCodeHint: info.failureCode,
                createdAt: new Date().toISOString(),
              });
              setSelectedOrder(null);
              navigate(
                `/payment-verification?order=${encodeURIComponent(order.id)}&attempt=${encodeURIComponent(info.attemptId)}`
              );
              return;
            }
            setOrderActionError({ orderId: order.id, message: info.failureReason });
          },
        });
      } catch (err) {
        const flowErr = err as RazorpayFlowError;
        if (flowErr?.retryCode === "ALREADY_PAID") {
          showToast("Payment already confirmed! Opening your order confirmation.");
          setSelectedOrder(null);
          navigate(`/order-confirmation?order=${encodeURIComponent(order.id)}`);
          return;
        }
        if (flowErr?.retryCode === "PAYMENT_IN_PROGRESS") {
          const msg =
            flowErr.message ||
            "A payment attempt is already processing with Razorpay. Please check status before retrying.";
          setOrderActionError({ orderId: order.id, message: msg });
          if (flowErr.razorpayOrderId && flowErr.attemptId) {
            savePendingVerificationSession({
              orderId: order.id,
              orderNumber: order.orderNumber,
              attemptId: flowErr.attemptId,
              razorpayOrderId: flowErr.razorpayOrderId,
              razorpayPaymentId: flowErr.paymentId,
              expectedAmountInPaise: Math.round((Number(order.finalTotal) || 0) * 100),
              amountInRupees: Number(order.finalTotal) || 0,
              mode: order.razorpayMode === "live" ? "live" : "test",
              paymentOption,
              email: order.email || user.email || undefined,
              items: itemsSnapshot,
              createdAt: new Date().toISOString(),
            });
            setSelectedOrder(null);
            navigate(
              `/payment-verification?order=${encodeURIComponent(order.id)}&attempt=${encodeURIComponent(flowErr.attemptId)}`
            );
            return;
          }
          showToast(msg);
          return;
        }
        if (flowErr?.paymentState === "cancelled") {
          showToast("Payment window closed. You can retry anytime from My Orders.");
          return;
        }
        const msg = getUserFriendlyError(
          err,
          "Could not start retry payment right now. Please try again."
        );
        setOrderActionError({ orderId: order.id, message: msg });
        showToast(msg);
      } finally {
        retryingOrderRef.current = null;
        setRetryingOrderId(null);
      }
    },
    [buildItemSnapshots, navigate, profile, showToast, user]
  );

  const handleCheckOrderStatus = useCallback(
    async (order: AdminOrderRecord) => {
      if (!user) return;
      if (!order.razorpayOrderId && !order.razorpayPaymentId) {
        showToast("No Razorpay attempt found yet. You can safely retry payment.");
        return;
      }
      setCheckingOrderId(order.id);
      setOrderActionError(null);
      try {
        const idToken = await user.getIdToken();
        const result = await checkRazorpayPaymentStatusApi(idToken, {
          paymentId: order.razorpayPaymentId,
          razorpayOrderId: order.razorpayOrderId,
        });
        if (result.verified && result.status === "Success") {
          showToast("Payment verified! Opening your order confirmation.");
          setSelectedOrder(null);
          navigate(`/order-confirmation?order=${encodeURIComponent(order.id)}`);
          return;
        }
        if (result.status === "Failed") {
          showToast("Razorpay confirmed this payment failed. You can safely retry.");
          return;
        }
        showToast(
          result.expired
            ? "Payment window expired with no completed payment. You can retry safely."
            : "Payment is still processing with Razorpay. Check back shortly."
        );
      } catch (err) {
        const msg = getUserFriendlyError(err, "Could not check payment status right now.");
        setOrderActionError({ orderId: order.id, message: msg });
        showToast(msg);
      } finally {
        setCheckingOrderId(null);
      }
    },
    [navigate, showToast, user]
  );

  const confirmedOrders = useMemo(
    () => orders.filter((o) => getOrderDisplayState(o).isConfirmed),
    [orders]
  );

  const activeOrdersCount = useMemo(
    () => confirmedOrders.filter((o) => o.deliveryStatus !== "Delivered").length,
    [confirmedOrders]
  );

  const deliveredOrdersCount = useMemo(
    () => confirmedOrders.filter((o) => o.deliveryStatus === "Delivered").length,
    [confirmedOrders]
  );

  const totalSpent = useMemo(
    () => confirmedOrders.reduce((sum, o) => sum + (Number(o.finalTotal) || 0), 0),
    [confirmedOrders]
  );

  const filteredOrders = useMemo(() => {
    if (orderFilter === "active") {
      return confirmedOrders.filter((o) => o.deliveryStatus !== "Delivered");
    }
    if (orderFilter === "delivered") {
      return confirmedOrders.filter((o) => o.deliveryStatus === "Delivered");
    }
    return orders;
  }, [orders, confirmedOrders, orderFilter]);

  const defaultAddress = useMemo(
    () => addresses.find((a) => a.isDefault) || addresses[0] || null,
    [addresses]
  );

  const displayName = (profile?.displayName || user?.displayName || "").trim() || "DAYMARK Customer";
  const memberSinceLabel = formatDate(profile?.createdAt || user?.metadata?.creationTime, {
    month: "long",
    year: "numeric",
  });
  const providerLabel = user?.providerData?.some((p) => p.providerId === "google.com")
    ? "Google Sign-In"
    : "Email & password";

  if (!authReady) {
    return (
      <main className="acct-page">
        <div className="dm-container py-12">
          <div className="acct-skeleton-line w-40 mb-4" />
          <div className="acct-skeleton-line w-72 h-8 mb-8" />
          <div className="acct-stats-grid">
            <div className="acct-skeleton-card" />
            <div className="acct-skeleton-card" />
            <div className="acct-skeleton-card" />
          </div>
        </div>
      </main>
    );
  }

  if (!user) {
    return (
      <main id="accountPage" className="acct-page">
        <section className="acct-hero">
          <div className="dm-container">
            <p className="acct-kicker">Customer Account</p>
            <h1 className="acct-gate-title">Manage your morning ritual.</h1>
            <p className="acct-subtitle">
              Sign in to track your coffee orders in real time, manage delivery addresses, and save your grind preferences.
            </p>
          </div>
        </section>
        <section className="acct-body">
          <div className="dm-container">
            <div className="acct-panel" style={{ maxWidth: "28rem" }}>
              <h2 className="acct-panel-title">Sign in to continue</h2>
              <p className="acct-muted mb-5">
                Access your DAYMARK orders, saved addresses, and profile synced securely across devices.
              </p>
              <div className="ck-fields">
                <button
                  type="button"
                  className="btn-pill btn-pill-dark w-full justify-center"
                  onClick={() => navigate("/login")}
                >
                  <span>Sign in</span>
                  <ArrowRightIcon />
                </button>
                <button
                  type="button"
                  className="btn-pill btn-pill-outline w-full justify-center"
                  onClick={() => navigate("/signup")}
                >
                  <span>Create an account</span>
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main id="accountPage" className="acct-page">
      {/* Premium account profile header */}
      <section className="acct-hero">
        <div className="acct-hero-glow" aria-hidden="true" />
        <div className="dm-container relative z-[1]">
          <nav className="acct-breadcrumb" aria-label="Breadcrumb">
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
            <span aria-current="page">My account</span>
          </nav>

          <div className="acct-header-card">
            <div className="acct-identity">
              <div className="acct-avatar-wrap">
                <div className="acct-avatar" aria-hidden={Boolean(user.photoURL && !avatarFailed)}>
                  {user.photoURL && !avatarFailed ? (
                    <img
                      src={user.photoURL}
                      alt={displayName}
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarFailed(true)}
                    />
                  ) : (
                    <span>{getInitials(displayName, user.email)}</span>
                  )}
                </div>
                {isVerified && (
                  <span
                    className="acct-avatar-badge"
                    title="Email Verified"
                    aria-label="Email Verified"
                  >
                    <Check size={12} strokeWidth={3} aria-hidden="true" />
                  </span>
                )}
              </div>

              <div className="acct-identity-text">
                <p className="acct-kicker">DAYMARK Member</p>
                <div className="acct-name-row">
                  <h1 className="acct-name">{displayName}</h1>
                  {isVerified ? (
                    <span
                      className={`acct-status-badge is-verified${
                        showVerifiedBanner ? " is-popping" : ""
                      }`}
                    >
                      <CheckCircle2 size={13} aria-hidden="true" />
                      <span>Email Verified</span>
                    </span>
                  ) : (
                    <span className="acct-status-badge is-pending">
                      <Clock size={13} aria-hidden="true" />
                      <span>Verification pending</span>
                    </span>
                  )}
                </div>
                <div className="acct-meta-line">
                  <span className="acct-meta-item">
                    <Mail size={14} aria-hidden="true" />
                    <span>{user.email}</span>
                  </span>
                  {memberSinceLabel !== "—" && (
                    <>
                      <span className="acct-meta-sep" aria-hidden="true">
                        ·
                      </span>
                      <span className="acct-meta-item">
                        <Calendar size={14} aria-hidden="true" />
                        <span>Member since {memberSinceLabel}</span>
                      </span>
                    </>
                  )}
                  <span className="acct-meta-sep" aria-hidden="true">
                    ·
                  </span>
                  <span className="acct-meta-item">{providerLabel}</span>
                </div>
              </div>
            </div>

            <div className="acct-header-actions">
              {isAdmin && (
                <button
                  type="button"
                  className="acct-btn acct-btn-primary whitespace-nowrap shrink-0"
                  onClick={() => navigate("/admin")}
                >
                  <ShieldCheck size={15} aria-hidden="true" />
                  <span>Admin</span>
                </button>
              )}
              <button
                type="button"
                className="acct-signout-btn whitespace-nowrap shrink-0"
                onClick={async () => {
                  await logout();
                  showToast("Signed out.");
                  navigate("/");
                }}
              >
                <LogOut size={15} className="acct-signout-icon" aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className="acct-body">
        <div className="dm-container">
          {!isVerified ? (
            <EmailVerificationCard
              uid={user.uid}
              email={user.email || ""}
              onResend={resendVerificationEmail}
              onRefreshStatus={refreshAuthUser}
              onGoogleSignIn={async () => {
                await loginWithGoogle();
              }}
              onShowToast={showToast}
            />
          ) : (
            <div className="acct-dashboard is-unlocked">
              {showVerifiedBanner && (
                <div className="acct-verified-banner" role="status" aria-live="polite">
                  <span className="acct-verified-banner-check" aria-hidden="true">
                    <svg viewBox="0 0 28 28" fill="none">
                      <path
                        className="acct-draw-check"
                        d="M7 14.5L11.8 19.3L21 9.5"
                        stroke="currentColor"
                        strokeWidth="2.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </span>
                  <div className="acct-verified-banner-copy">
                    <p className="acct-verified-banner-title">Email verified — welcome in!</p>
                    <p className="acct-verified-banner-desc">
                      Your email address is confirmed. Order history, live delivery tracking, and saved addresses are now unlocked.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="acct-icon-close shrink-0"
                    aria-label="Dismiss verification confirmation"
                    onClick={() => setShowVerifiedBanner(false)}
                  >
                    <X size={16} />
                  </button>
                </div>
              )}

              {/* Summary Dashboard Cards */}
              <div className="acct-stats-grid" aria-label="Account summary">
                <div className="acct-stat-card">
                  <div className="acct-stat-top">
                    <span className="acct-stat-label">Total Orders</span>
                    <Package size={17} className="acct-stat-icon" aria-hidden="true" />
                  </div>
                  <div className="acct-stat-value tabular-nums">
                    {ordersLoading ? "—" : confirmedOrders.length}
                  </div>
                  <p className="acct-stat-note">
                    {ordersLoading
                      ? "Loading history…"
                      : confirmedOrders.length === 0
                        ? "No confirmed orders yet"
                        : `${formatPrice(totalSpent)} lifetime total`}
                  </p>
                </div>

                <div className="acct-stat-card">
                  <div className="acct-stat-top">
                    <span className="acct-stat-label">Active Orders</span>
                    <Truck size={17} className="acct-stat-icon" aria-hidden="true" />
                  </div>
                  <div className="acct-stat-value tabular-nums">
                    {ordersLoading ? "—" : activeOrdersCount}
                  </div>
                  <p className="acct-stat-note">
                    {ordersLoading
                      ? "Checking status…"
                      : activeOrdersCount > 0
                        ? "Roasting or on the way"
                        : confirmedOrders.length > 0
                          ? "All orders delivered"
                          : "Ready for your first roast"}
                  </p>
                </div>

                <div className="acct-stat-card">
                  <div className="acct-stat-top">
                    <span className="acct-stat-label">Saved Addresses</span>
                    <MapPin size={17} className="acct-stat-icon" aria-hidden="true" />
                  </div>
                  <div className="acct-stat-value tabular-nums">
                    {addressesLoading ? "—" : addresses.length}
                  </div>
                  <p className="acct-stat-note">
                    {addressesLoading
                      ? "Syncing addresses…"
                      : defaultAddress
                        ? `Default: ${defaultAddress.city}, ${defaultAddress.postal}`
                        : "Add an address for faster checkout"}
                  </p>
                </div>
              </div>

              {/* Navigation Tabs Bar */}
              <div className="acct-tabs-bar">
                <div className="acct-tabs" role="tablist" aria-label="Account sections">
                  <button
                    type="button"
                    role="tab"
                    id="tab-orders"
                    aria-controls="panel-orders"
                    aria-selected={activeTab === "orders"}
                    className={`acct-tab whitespace-nowrap shrink-0${activeTab === "orders" ? " is-active" : ""}`}
                    onClick={() => setActiveTab("orders")}
                  >
                    <Package size={16} aria-hidden="true" />
                    <span>Orders</span>
                    {!ordersLoading && <span className="acct-tab-count tabular-nums">{orders.length}</span>}
                  </button>

                  <button
                    type="button"
                    role="tab"
                    id="tab-addresses"
                    aria-controls="panel-addresses"
                    aria-selected={activeTab === "addresses"}
                    className={`acct-tab whitespace-nowrap shrink-0${activeTab === "addresses" ? " is-active" : ""}`}
                    onClick={() => setActiveTab("addresses")}
                  >
                    <MapPin size={16} aria-hidden="true" />
                    <span>Addresses</span>
                    {!addressesLoading && <span className="acct-tab-count tabular-nums">{addresses.length}</span>}
                  </button>

                  <button
                    type="button"
                    role="tab"
                    id="tab-profile"
                    aria-controls="panel-profile"
                    aria-selected={activeTab === "profile"}
                    className={`acct-tab whitespace-nowrap shrink-0${activeTab === "profile" ? " is-active" : ""}`}
                    onClick={() => setActiveTab("profile")}
                  >
                    <UserRound size={16} aria-hidden="true" />
                    <span>Profile</span>
                  </button>
                </div>

                <button
                  type="button"
                  className="acct-btn acct-btn-ghost whitespace-nowrap shrink-0"
                  onClick={() => void handleManualRefresh()}
                  disabled={refreshingAll || addressesLoading}
                >
                  <RefreshCw size={14} className={refreshingAll ? "animate-spin" : ""} aria-hidden="true" />
                  <span>{refreshingAll ? "Syncing…" : "Refresh"}</span>
                </button>
              </div>

              {/* ORDERS TAB */}
              {activeTab === "orders" && (
                <div id="panel-orders" role="tabpanel" aria-labelledby="tab-orders" className="acct-section">
                  {orders.length > 0 && !ordersLoading && (
                    <div className="acct-section-head">
                      <h2 className="acct-section-title">Your orders</h2>
                      <div className="acct-segmented" role="group" aria-label="Filter orders">
                        <button
                          type="button"
                          className={`acct-seg-btn whitespace-nowrap shrink-0${orderFilter === "all" ? " is-active" : ""}`}
                          onClick={() => setOrderFilter("all")}
                        >
                          All ({orders.length})
                        </button>
                        <button
                          type="button"
                          className={`acct-seg-btn whitespace-nowrap shrink-0${orderFilter === "active" ? " is-active" : ""}`}
                          onClick={() => setOrderFilter("active")}
                        >
                          Active ({activeOrdersCount})
                        </button>
                        <button
                          type="button"
                          className={`acct-seg-btn whitespace-nowrap shrink-0${orderFilter === "delivered" ? " is-active" : ""}`}
                          onClick={() => setOrderFilter("delivered")}
                        >
                          Delivered ({deliveredOrdersCount})
                        </button>
                      </div>
                    </div>
                  )}

                  {ordersError ? (
                    <div className="acct-error-box" role="alert">
                      <AlertCircle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="acct-error-copy">
                        <strong>Unable to load orders</strong>
                        <p>{ordersError}</p>
                      </div>
                      <button
                        type="button"
                        className="acct-btn acct-btn-outline whitespace-nowrap shrink-0"
                        onClick={() => setOrdersRetryKey((k) => k + 1)}
                      >
                        <RefreshCw size={14} aria-hidden="true" />
                        <span>Retry</span>
                      </button>
                    </div>
                  ) : ordersLoading ? (
                    <div className="acct-orders-stack">
                      <div className="acct-skeleton-order" />
                      <div className="acct-skeleton-order" />
                    </div>
                  ) : orders.length === 0 ? (
                    <div className="acct-empty-state">
                      <div className="acct-empty-icon" aria-hidden="true">
                        <Coffee size={24} strokeWidth={1.6} />
                      </div>
                      <h2 className="acct-empty-title">No orders placed yet</h2>
                      <p className="acct-empty-copy">
                        Once you order from DAYMARK, every roast stage, dispatch notice, and delivery milestone will update right here automatically.
                      </p>
                      <button
                        type="button"
                        className="acct-btn acct-btn-primary whitespace-nowrap shrink-0"
                        onClick={() => navigate("/shop")}
                      >
                        <span>Shop coffee</span>
                        <ArrowRightIcon />
                      </button>
                    </div>
                  ) : filteredOrders.length === 0 ? (
                    <div className="acct-empty-state">
                      <p className="acct-empty-copy mb-4">
                        No {orderFilter} orders match this filter.
                      </p>
                      <button
                        type="button"
                        className="acct-btn acct-btn-outline whitespace-nowrap shrink-0"
                        onClick={() => setOrderFilter("all")}
                      >
                        <span>Show all orders</span>
                      </button>
                    </div>
                  ) : (
                    <div className="acct-orders-stack">
                      {filteredOrders.map((order) => {
                        const displayState = getOrderDisplayState(order);
                        const StatusIcon = displayState.icon;
                        const visibleItems = order.items.slice(0, 3);
                        const extraCount = order.items.length - visibleItems.length;

                        return (
                          <article key={order.id} className="acct-order-card">
                            <div className="acct-order-head">
                              <div className="acct-order-head-left">
                                <h3 className="acct-order-num tabular-nums">{order.orderNumber}</h3>
                                <span className="acct-order-dot-sep" aria-hidden="true">·</span>
                                <span className="acct-order-date">
                                  {formatIstDate(order.createdAt)} · {formatIstDay(order.createdAt)} ·{" "}
                                  <span className="tabular-nums">{formatIstTime(order.createdAt)}</span> IST
                                </span>
                                <span className="acct-order-dot-sep" aria-hidden="true">·</span>
                                <span className={`acct-status-text ${displayState.className} ${displayState.colorClass}`}>
                                  <StatusIcon size={14} aria-hidden="true" />
                                  <span>{displayState.label}</span>
                                </span>
                              </div>
                              <div className="acct-order-total tabular-nums">
                                {formatPrice(order.finalTotal)}
                              </div>
                            </div>

                            <div className="acct-order-items">
                              {visibleItems.map((item, idx) => {
                                const catalogProd = productMap.get(item.id);
                                return (
                                  <div key={`${order.id}-${item.id}-${idx}`} className="acct-item-row">
                                    <OrderItemThumb image={catalogProd?.image} name={item.name} />
                                    <div className="acct-item-info">
                                      <p className="acct-item-name">{item.name}</p>
                                      <p className="acct-item-meta tabular-nums">
                                        Qty {item.qty}
                                        <span aria-hidden="true"> · </span>
                                        {formatPrice(item.unitPrice)} each
                                      </p>
                                    </div>
                                    <div className="acct-item-price tabular-nums">
                                      {formatPrice(item.unitPrice * item.qty)}
                                    </div>
                                  </div>
                                );
                              })}
                              {extraCount > 0 && (
                                <p className="acct-items-more">
                                  + {extraCount} more {extraCount === 1 ? "item" : "items"} in this order
                                </p>
                              )}
                            </div>

                            {displayState.isConfirmed ? (
                              <>
                                {order.paymentStatus === "Paid" && (
                                  <p className="mt-2 mb-0 inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                                    <ShieldCheck size={14} aria-hidden="true" />
                                    <span>Payment Successful</span>
                                  </p>
                                )}
                                <OrderProgressTimeline status={order.deliveryStatus} />
                              </>
                            ) : (
                              <div className="mt-3 space-y-2">
                                <div className="rounded-lg border border-black/10 bg-black/[0.025] px-3.5 py-2.5 text-sm text-[#4a4036]">
                                  {displayState.note}
                                </div>
                                {orderActionError?.orderId === order.id && (
                                  <div
                                    role="alert"
                                    className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm text-red-800"
                                  >
                                    {orderActionError.message}
                                  </div>
                                )}
                              </div>
                            )}

                            <div className="acct-order-foot">
                              <p className="acct-order-shipping">
                                {displayState.isConfirmed ? (
                                  <>
                                    <span>{order.courierName || "Standard Courier"}</span>
                                    <span aria-hidden="true"> · </span>
                                    <span>Est. {order.estimatedDeliveryLabel}</span>
                                    {order.trackingNumber && (
                                      <>
                                        <span aria-hidden="true"> · </span>
                                        <span className="tabular-nums">AWB {order.trackingNumber}</span>
                                      </>
                                    )}
                                  </>
                                ) : (
                                  <span>{displayState.label}</span>
                                )}
                              </p>
                              <div className="flex flex-wrap items-center justify-end gap-2">
                                {displayState.canRetry && (
                                  <button
                                    type="button"
                                    className="acct-btn acct-btn-primary whitespace-nowrap shrink-0"
                                    disabled={retryingOrderId === order.id}
                                    onClick={() => void handleRetryPayment(order)}
                                  >
                                    {retryingOrderId === order.id && (
                                      <RefreshCw size={14} className="animate-spin" aria-hidden="true" />
                                    )}
                                    <span>
                                      {retryingOrderId === order.id ? "Starting…" : "Retry Payment"}
                                    </span>
                                  </button>
                                )}
                                {(displayState.kind === "awaiting_payment" || displayState.kind === "expired") &&
                                  (order.razorpayOrderId || order.razorpayPaymentId) && (
                                    <button
                                      type="button"
                                      className="acct-btn acct-btn-outline whitespace-nowrap shrink-0"
                                      disabled={checkingOrderId === order.id}
                                      onClick={() => void handleCheckOrderStatus(order)}
                                    >
                                      <RefreshCw
                                        size={14}
                                        className={checkingOrderId === order.id ? "animate-spin" : ""}
                                        aria-hidden="true"
                                      />
                                      <span>
                                        {checkingOrderId === order.id ? "Checking…" : "Check Status"}
                                      </span>
                                    </button>
                                  )}
                                {displayState.isUnpaidOrFailed && (
                                  <button
                                    type="button"
                                    className="acct-btn acct-btn-outline whitespace-nowrap shrink-0"
                                    onClick={() => navigate("/cart")}
                                  >
                                    <span>Return to bag</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className="acct-btn acct-btn-outline whitespace-nowrap shrink-0"
                                  onClick={() => setSelectedOrder(order)}
                                >
                                  <span>View details</span>
                                  <ArrowRightIcon />
                                </button>
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* ADDRESSES TAB */}
              {activeTab === "addresses" && (
                <div id="panel-addresses" role="tabpanel" aria-labelledby="tab-addresses" className="acct-section">
                  <div className="acct-section-head">
                    <div>
                      <h2 className="acct-section-title">Delivery addresses</h2>
                      <p className="acct-muted">
                        Choose your default address for faster checkout across all devices.
                      </p>
                    </div>
                    {!addrFormOpen && (
                      <button
                        type="button"
                        className="acct-btn acct-btn-primary whitespace-nowrap shrink-0"
                        onClick={openNewAddressForm}
                      >
                        <Plus size={15} aria-hidden="true" />
                        <span>Add address</span>
                      </button>
                    )}
                  </div>

                  {addrFormOpen && (
                    <form className="acct-panel mb-6" onSubmit={handleSaveAddress} noValidate>
                      <div className="acct-panel-head">
                        <h3 className="acct-panel-title">
                          {editingAddrId ? "Edit delivery address" : "Add delivery address"}
                        </h3>
                        <button
                          type="button"
                          className="acct-icon-close"
                          aria-label="Close address form"
                          onClick={() => {
                            setAddrFormOpen(false);
                            setEditingAddrId(null);
                            setAddrError(null);
                          }}
                        >
                          <X size={18} aria-hidden="true" />
                        </button>
                      </div>

                      {addrError && (
                        <div className="ck-alert is-error mb-4" role="alert">
                          <AlertCircle size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{addrError}</span>
                        </div>
                      )}

                      <div className="ck-fields ck-fields-2">
                        <div>
                          <label className="ck-label" htmlFor="addrLabel">Label</label>
                          <input
                            id="addrLabel"
                            type="text"
                            className="ck-input"
                            placeholder="Home, Office, Studio…"
                            value={addrForm.label}
                            onChange={(e) => setAddrForm((a) => ({ ...a, label: e.target.value }))}
                            required
                          />
                        </div>
                        <div>
                          <label className="ck-label" htmlFor="addrPhone">Mobile number (10 digits)</label>
                          <input
                            id="addrPhone"
                            type="tel"
                            maxLength={10}
                            inputMode="numeric"
                            className="ck-input"
                            placeholder="9876543210"
                            value={addrForm.phone}
                            onChange={(e) =>
                              setAddrForm((a) => ({ ...a, phone: e.target.value.replace(/\D/g, "") }))
                            }
                          />
                        </div>
                        <div>
                          <label className="ck-label" htmlFor="addrFirst">First name</label>
                          <input
                            id="addrFirst"
                            type="text"
                            className="ck-input"
                            value={addrForm.firstName}
                            onChange={(e) => setAddrForm((a) => ({ ...a, firstName: e.target.value }))}
                            required
                          />
                        </div>
                        <div>
                          <label className="ck-label" htmlFor="addrLast">Last name</label>
                          <input
                            id="addrLast"
                            type="text"
                            className="ck-input"
                            value={addrForm.lastName}
                            onChange={(e) => setAddrForm((a) => ({ ...a, lastName: e.target.value }))}
                            required
                          />
                        </div>
                      </div>

                      <div className="mt-3">
                        <label className="ck-label" htmlFor="addrLine">Street address</label>
                        <input
                          id="addrLine"
                          type="text"
                          className="ck-input"
                          placeholder="House / building no., street name"
                          value={addrForm.address}
                          onChange={(e) => setAddrForm((a) => ({ ...a, address: e.target.value }))}
                          required
                        />
                      </div>

                      <div className="mt-3">
                        <label className="ck-label" htmlFor="addrApt">Apartment / Landmark (optional)</label>
                        <input
                          id="addrApt"
                          type="text"
                          className="ck-input"
                          placeholder="Floor, wing, nearby landmark"
                          value={addrForm.apartment}
                          onChange={(e) => setAddrForm((a) => ({ ...a, apartment: e.target.value }))}
                        />
                      </div>

                      <div className="ck-fields ck-fields-addr mt-3">
                        <div>
                          <label className="ck-label" htmlFor="addrCity">City</label>
                          <input
                            id="addrCity"
                            type="text"
                            className="ck-input"
                            value={addrForm.city}
                            onChange={(e) => setAddrForm((a) => ({ ...a, city: e.target.value }))}
                            required
                          />
                        </div>
                        <div>
                          <label className="ck-label" htmlFor="addrState">State</label>
                          <select
                            id="addrState"
                            className="ck-input"
                            value={addrForm.state}
                            onChange={(e) => setAddrForm((a) => ({ ...a, state: e.target.value }))}
                          >
                            {INDIAN_STATES.map((st) => (
                              <option key={st} value={st}>{st}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="ck-label" htmlFor="addrPin">PIN code</label>
                          <input
                            id="addrPin"
                            type="text"
                            maxLength={6}
                            inputMode="numeric"
                            className="ck-input"
                            placeholder="560001"
                            value={addrForm.postal}
                            onChange={(e) =>
                              setAddrForm((a) => ({ ...a, postal: e.target.value.replace(/\D/g, "") }))
                            }
                            required
                          />
                        </div>
                      </div>

                      <div className="acct-form-footer">
                        <label className="admin-check">
                          <input
                            type="checkbox"
                            checked={addrForm.isDefault}
                            onChange={(e) =>
                              setAddrForm((a) => ({ ...a, isDefault: e.target.checked }))
                            }
                          />
                          <span>Set as default delivery address</span>
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            className="acct-btn acct-btn-outline whitespace-nowrap shrink-0"
                            onClick={() => {
                              setAddrFormOpen(false);
                              setEditingAddrId(null);
                              setAddrError(null);
                            }}
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            className="acct-btn acct-btn-primary whitespace-nowrap shrink-0"
                            disabled={savingAddr}
                          >
                            {savingAddr ? "Saving…" : editingAddrId ? "Update address" : "Save address"}
                          </button>
                        </div>
                      </div>
                    </form>
                  )}

                  {addressesError ? (
                    <div className="acct-error-box" role="alert">
                      <AlertCircle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="acct-error-copy">
                        <strong>Unable to load addresses</strong>
                        <p>{addressesError}</p>
                      </div>
                      <button
                        type="button"
                        className="acct-btn acct-btn-outline whitespace-nowrap shrink-0"
                        onClick={() => void loadAddresses()}
                      >
                        <RefreshCw size={14} aria-hidden="true" />
                        <span>Retry</span>
                      </button>
                    </div>
                  ) : addressesLoading ? (
                    <div className="acct-addr-grid">
                      <div className="acct-skeleton-addr" />
                      <div className="acct-skeleton-addr" />
                    </div>
                  ) : addresses.length === 0 ? (
                    <div className="acct-empty-state">
                      <div className="acct-empty-icon" aria-hidden="true">
                        <Home size={24} strokeWidth={1.6} />
                      </div>
                      <h3 className="acct-empty-title">No saved addresses yet</h3>
                      <p className="acct-empty-copy">
                        Save your home, office, or studio address once so checkout takes seconds next time.
                      </p>
                      {!addrFormOpen && (
                        <button
                          type="button"
                          className="acct-btn acct-btn-primary whitespace-nowrap shrink-0"
                          onClick={openNewAddressForm}
                        >
                          <Plus size={15} aria-hidden="true" />
                          <span>Add delivery address</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="acct-addr-grid">
                      {addresses.map((addr) => {
                        const isBusy = busyAddrId === addr.id;
                        const isConfirming = confirmDeleteId === addr.id;
                        return (
                          <article
                            key={addr.id}
                            className={`acct-addr-card${addr.isDefault ? " is-default" : ""}`}
                          >
                            <div className="acct-addr-top">
                              <div className="acct-addr-label-row">
                                <span className="acct-addr-label">{addr.label}</span>
                                {addr.isDefault && (
                                  <>
                                    <span className="acct-order-dot-sep" aria-hidden="true">·</span>
                                    <span className="acct-default-text">
                                      <Check size={13} strokeWidth={2.4} aria-hidden="true" />
                                      Default
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="acct-addr-body">
                              <p className="acct-addr-name">
                                {addr.firstName} {addr.lastName}
                              </p>
                              <p className="acct-addr-line">
                                {addr.address}
                                {addr.apartment ? `, ${addr.apartment}` : ""}
                              </p>
                              <p className="acct-addr-line tabular-nums">
                                {addr.city}, {addr.state} — {addr.postal}
                              </p>
                              {addr.phone && (
                                <p className="acct-addr-phone tabular-nums">
                                  <Phone size={12} aria-hidden="true" />
                                  <span>+91 {addr.phone}</span>
                                </p>
                              )}
                            </div>

                            <div className="acct-addr-actions">
                              {isConfirming ? (
                                <div className="acct-addr-confirm">
                                  <span>Remove this address?</span>
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      className="acct-link-btn is-danger whitespace-nowrap shrink-0"
                                      disabled={isBusy}
                                      onClick={() => void handleDeleteAddress(addr)}
                                    >
                                      {isBusy ? "Removing…" : "Confirm"}
                                    </button>
                                    <button
                                      type="button"
                                      className="acct-link-btn whitespace-nowrap shrink-0"
                                      disabled={isBusy}
                                      onClick={() => setConfirmDeleteId(null)}
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <div className="flex flex-wrap items-center gap-4">
                                    <button
                                      type="button"
                                      className="acct-link-btn whitespace-nowrap shrink-0"
                                      disabled={isBusy}
                                      onClick={() => openEditAddressForm(addr)}
                                    >
                                      <Edit3 size={13} aria-hidden="true" />
                                      <span>Edit</span>
                                    </button>
                                    {!addr.isDefault && (
                                      <button
                                        type="button"
                                        className="acct-link-btn whitespace-nowrap shrink-0"
                                        disabled={isBusy}
                                        onClick={() => void handleSetDefaultAddress(addr.id)}
                                      >
                                        <span>{isBusy ? "Updating…" : "Set as default"}</span>
                                      </button>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    className="acct-link-btn is-danger whitespace-nowrap shrink-0"
                                    disabled={isBusy}
                                    onClick={() => setConfirmDeleteId(addr.id)}
                                  >
                                    <Trash2 size={13} aria-hidden="true" />
                                    <span>Delete</span>
                                  </button>
                                </>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* PROFILE TAB */}
              {activeTab === "profile" && (
                <div id="panel-profile" role="tabpanel" aria-labelledby="tab-profile" className="acct-profile-grid">
                  <form className="acct-panel" onSubmit={handleSaveProfile} noValidate>
                    <h2 className="acct-panel-title">Profile &amp; contact details</h2>
                    <p className="acct-muted mb-5">
                      Keep your name, mobile number, and grind preference synced to your account.
                    </p>

                    {profError && (
                      <div className="ck-alert is-error mb-4" role="alert">
                        <AlertCircle size={17} className="shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{profError}</span>
                      </div>
                    )}

                    <div className="ck-fields">
                      <div>
                        <label className="ck-label" htmlFor="profEmail">Email address (verified)</label>
                        <input
                          id="profEmail"
                          type="email"
                          className="ck-input"
                          value={user.email || ""}
                          disabled
                        />
                      </div>

                      <div>
                        <label className="ck-label" htmlFor="profName">Full name</label>
                        <input
                          id="profName"
                          type="text"
                          className="ck-input"
                          placeholder="Your full name"
                          value={profForm.displayName}
                          onChange={(e) => {
                            setProfForm((p) => ({ ...p, displayName: e.target.value }));
                            if (profError) setProfError(null);
                          }}
                          required
                        />
                      </div>

                      <div className="ck-fields ck-fields-2">
                        <div>
                          <label className="ck-label" htmlFor="profPhone">Mobile number</label>
                          <input
                            id="profPhone"
                            type="tel"
                            maxLength={10}
                            inputMode="numeric"
                            className="ck-input"
                            placeholder="9876543210"
                            value={profForm.phone}
                            onChange={(e) => {
                              setProfForm((p) => ({
                                ...p,
                                phone: e.target.value.replace(/\D/g, ""),
                              }));
                              if (profError) setProfError(null);
                            }}
                          />
                        </div>
                        <div>
                          <label className="ck-label" htmlFor="profPin">Default PIN code</label>
                          <input
                            id="profPin"
                            type="text"
                            maxLength={6}
                            inputMode="numeric"
                            className="ck-input"
                            placeholder="560001"
                            value={profForm.defaultPincode}
                            onChange={(e) => {
                              setProfForm((p) => ({
                                ...p,
                                defaultPincode: e.target.value.replace(/\D/g, ""),
                              }));
                              if (profError) setProfError(null);
                            }}
                          />
                        </div>
                      </div>

                      <div>
                        <span className="ck-label">Preferred coffee format</span>
                        <div className="auth-pref-grid">
                          <button
                            type="button"
                            className={`auth-pref-btn${profForm.coffeePreference === "whole-bean" ? " is-selected" : ""}`}
                            onClick={() =>
                              setProfForm((p) => ({ ...p, coffeePreference: "whole-bean" }))
                            }
                          >
                            <span>Whole bean</span>
                          </button>
                          <button
                            type="button"
                            className={`auth-pref-btn${profForm.coffeePreference === "ground" ? " is-selected" : ""}`}
                            onClick={() =>
                              setProfForm((p) => ({ ...p, coffeePreference: "ground" }))
                            }
                          >
                            <span>Ground</span>
                          </button>
                        </div>
                      </div>

                      <div className="pt-2">
                        <button
                          type="submit"
                          className="acct-btn acct-btn-primary whitespace-nowrap shrink-0"
                          disabled={savingProf}
                        >
                          <span>{savingProf ? "Saving…" : "Save changes"}</span>
                        </button>
                      </div>
                    </div>
                  </form>

                  <aside className="acct-panel acct-summary-aside">
                    <h2 className="acct-panel-title">Account overview</h2>
                    <dl className="acct-detail-list">
                      <div className="acct-detail-row">
                        <dt>Member since</dt>
                        <dd>{memberSinceLabel}</dd>
                      </div>
                      <div className="acct-detail-row">
                        <dt>Sign-in method</dt>
                        <dd>{providerLabel}</dd>
                      </div>
                      <div className="acct-detail-row">
                        <dt>Email status</dt>
                        <dd className="acct-verified-inline">
                          <CheckCircle2 size={14} aria-hidden="true" />
                          Verified
                        </dd>
                      </div>
                      <div className="acct-detail-row">
                        <dt>Grind preference</dt>
                        <dd>{profForm.coffeePreference === "ground" ? "Ground" : "Whole bean"}</dd>
                      </div>
                    </dl>

                    <div className="acct-aside-links">
                      <button
                        type="button"
                        className="acct-btn acct-btn-outline w-full justify-center whitespace-nowrap shrink-0"
                        onClick={() => navigate("/shop")}
                      >
                        <span>Browse fresh roasts</span>
                        <ArrowRightIcon />
                      </button>
                      <button
                        type="button"
                        className="acct-btn acct-btn-ghost w-full justify-center whitespace-nowrap shrink-0"
                        onClick={() => navigate("/pages/shipping")}
                      >
                        <span>Shipping policy</span>
                      </button>
                    </div>
                  </aside>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Order Details Modal */}
      {selectedOrder && (
        <div
          className="acct-modal-backdrop"
          role="presentation"
          onClick={() => setSelectedOrder(null)}
        >
          <div
            className="acct-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="orderModalTitle"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="acct-modal-head">
              <div>
                <p className="acct-kicker">Order Summary</p>
                <h2 id="orderModalTitle" className="acct-modal-title tabular-nums">
                  {selectedOrder.orderNumber}
                </h2>
                <p className="acct-muted">
                  {getOrderDisplayState(selectedOrder).isConfirmed ? "Placed " : "Attempted "}
                  {formatIstDateTime(selectedOrder.createdAt)}
                  <span aria-hidden="true"> · </span>
                  {getOrderDisplayState(selectedOrder).label}
                </p>
              </div>
              <button
                type="button"
                className="acct-icon-close"
                aria-label="Close order details"
                onClick={() => setSelectedOrder(null)}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            <div className="acct-modal-body">
              <div className="acct-modal-section">
                {getOrderDisplayState(selectedOrder).isConfirmed ? (
                  <>
                    <h3 className="acct-modal-subhead">Delivery tracking</h3>
                    {selectedOrder.paymentStatus === "Paid" && (
                      <p className="mb-3 inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                        <ShieldCheck size={14} aria-hidden="true" />
                        <span>Payment Successful</span>
                      </p>
                    )}
                    <OrderProgressTimeline status={selectedOrder.deliveryStatus} compact />
                    <p className="acct-order-shipping mt-3">
                      <span>{selectedOrder.courierName || "Standard Courier"}</span>
                      <span aria-hidden="true"> · </span>
                      <span>Est. {selectedOrder.estimatedDeliveryLabel}</span>
                      {selectedOrder.trackingNumber && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className="tabular-nums">AWB {selectedOrder.trackingNumber}</span>
                        </>
                      )}
                    </p>
                  </>
                ) : (
                  <>
                    <h3 className="acct-modal-subhead">Payment status</h3>
                    <div className="rounded-lg border border-black/10 bg-black/[0.025] px-3.5 py-3 text-sm text-[#4a4036]">
                      <strong className={`block mb-1 ${getOrderDisplayState(selectedOrder).colorClass}`}>
                        {getOrderDisplayState(selectedOrder).label}
                      </strong>
                      {getOrderDisplayState(selectedOrder).note}
                    </div>
                    {orderActionError?.orderId === selectedOrder.id && (
                      <div
                        role="alert"
                        className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-sm text-red-800"
                      >
                        {orderActionError.message}
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="acct-modal-section">
                <h3 className="acct-modal-subhead">Items ({selectedOrder.items.reduce((s, i) => s + i.qty, 0)})</h3>
                <div className="acct-order-items">
                  {selectedOrder.items.map((item, idx) => {
                    const prod = productMap.get(item.id);
                    return (
                      <div key={`modal-${item.id}-${idx}`} className="acct-item-row">
                        <OrderItemThumb image={prod?.image} name={item.name} />
                        <div className="acct-item-info">
                          <p className="acct-item-name">{item.name}</p>
                          <p className="acct-item-meta tabular-nums">
                            Qty {item.qty} · {formatPrice(item.unitPrice)} each
                            {item.weightGrams ? ` · ${item.weightGrams * item.qty}g` : ""}
                          </p>
                        </div>
                        <div className="acct-item-price tabular-nums">
                          {formatPrice(item.unitPrice * item.qty)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="acct-modal-grid">
                <div className="acct-modal-section">
                  <h3 className="acct-modal-subhead">Delivery address</h3>
                  <p className="acct-addr-name">
                    {selectedOrder.address.firstName} {selectedOrder.address.lastName}
                  </p>
                  <p className="acct-addr-line">
                    {selectedOrder.address.address}
                    {selectedOrder.address.apartment ? `, ${selectedOrder.address.apartment}` : ""}
                  </p>
                  <p className="acct-addr-line tabular-nums">
                    {selectedOrder.address.city}, {selectedOrder.address.state} — {selectedOrder.address.postal}
                  </p>
                  {selectedOrder.phone && (
                    <p className="acct-addr-phone tabular-nums">
                      <Phone size={12} aria-hidden="true" />
                      <span>+91 {selectedOrder.phone}</span>
                    </p>
                  )}
                </div>

                <div className="acct-modal-section">
                  <h3 className="acct-modal-subhead">Payment summary</h3>
                  <dl className="acct-detail-list is-tight">
                    <div className="acct-detail-row">
                      <dt>Method</dt>
                      <dd>
                        {selectedOrder.paymentOption === "upi"
                          ? "UPI"
                          : selectedOrder.paymentOption === "card"
                            ? "Credit / Debit Card"
                            : selectedOrder.paymentMethod === "cod"
                              ? "Cash on Delivery"
                              : "Prepaid"}
                      </dd>
                    </div>
                    {selectedOrder.paymentStatus && (
                      <div className="acct-detail-row">
                        <dt>Payment status</dt>
                        <dd>
                          {selectedOrder.paymentStatus}
                          {selectedOrder.razorpayMode === "test" ? " (Test Mode)" : ""}
                        </dd>
                      </div>
                    )}
                    {selectedOrder.razorpayPaymentId && (
                      <div className="acct-detail-row">
                        <dt>Razorpay ID</dt>
                        <dd className="tabular-nums">{selectedOrder.razorpayPaymentId}</dd>
                      </div>
                    )}
                    <div className="acct-detail-row">
                      <dt>Subtotal</dt>
                      <dd className="tabular-nums">{formatPrice(selectedOrder.productSubtotal)}</dd>
                    </div>
                    {selectedOrder.discountAmount > 0 && (
                      <div className="acct-detail-row">
                        <dt>
                          Discount{selectedOrder.discountCode ? ` (${selectedOrder.discountCode})` : ""}
                        </dt>
                        <dd className="tabular-nums is-discount">−{formatPrice(selectedOrder.discountAmount)}</dd>
                      </div>
                    )}
                    <div className="acct-detail-row">
                      <dt>Shipping</dt>
                      <dd className="tabular-nums">
                        {selectedOrder.shippingCharge === 0
                          ? "Free"
                          : formatPrice(selectedOrder.shippingCharge)}
                      </dd>
                    </div>
                    {selectedOrder.codFee > 0 && (
                      <div className="acct-detail-row">
                        <dt>COD fee</dt>
                        <dd className="tabular-nums">{formatPrice(selectedOrder.codFee)}</dd>
                      </div>
                    )}
                    <div className="acct-detail-row is-total">
                      <dt>Total</dt>
                      <dd className="tabular-nums">{formatPrice(selectedOrder.finalTotal)}</dd>
                    </div>
                  </dl>
                </div>
              </div>

              <div className="acct-modal-section">
                <h3 className="acct-section-label">Key Date &amp; Time Details (IST)</h3>
                <dl className="grid grid-cols-1 gap-x-6 gap-y-2 rounded-lg border border-[#17332a]/12 bg-[#fbf8f2] p-4 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-[#555046]">Order Date</dt>
                    <dd className="font-semibold text-[#17332a]">{formatIstDate(selectedOrder.createdAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-[#555046]">Order Day</dt>
                    <dd className="font-semibold text-[#17332a]">{formatIstDay(selectedOrder.createdAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-[#555046]">Order Time (IST)</dt>
                    <dd className="font-mono font-semibold text-[#17332a]">{formatIstTime(selectedOrder.createdAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-[#555046]">Payment Started</dt>
                    <dd className="font-mono font-semibold text-[#17332a]">
                      {formatIstCompact(selectedOrder.paymentInitiatedAt || selectedOrder.checkoutStartedAt)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#555046]">Payment Completed</dt>
                    <dd className="font-mono font-semibold text-[#17332a]">
                      {formatIstCompact(selectedOrder.paymentCapturedAt || selectedOrder.paymentAuthorizedAt)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#555046]">Order Confirmed</dt>
                    <dd className="font-mono font-semibold text-[#17332a]">
                      {formatIstCompact(selectedOrder.confirmedAt)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#555046]">Shipping Date &amp; Time</dt>
                    <dd className="font-mono font-semibold text-[#17332a]">
                      {formatIstCompact(selectedOrder.shippedAt)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#555046]">Delivery Date &amp; Time</dt>
                    <dd className="font-mono font-semibold text-[#17332a]">
                      {formatIstCompact(selectedOrder.deliveredAt)}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="acct-modal-section">
                <OrderActivityTimeline order={selectedOrder} />
              </div>
            </div>

            <div className="acct-modal-foot flex flex-wrap items-center justify-end gap-2">
              {canRetryOrderPayment(selectedOrder) && (
                <button
                  type="button"
                  className="acct-btn acct-btn-primary whitespace-nowrap shrink-0"
                  disabled={retryingOrderId === selectedOrder.id}
                  onClick={() => void handleRetryPayment(selectedOrder)}
                >
                  {retryingOrderId === selectedOrder.id && (
                    <RefreshCw size={14} className="animate-spin" aria-hidden="true" />
                  )}
                  <span>
                    {retryingOrderId === selectedOrder.id ? "Starting…" : "Retry Payment"}
                  </span>
                </button>
              )}
              {(getOrderDisplayState(selectedOrder).kind === "awaiting_payment" ||
                getOrderDisplayState(selectedOrder).kind === "expired") &&
                (selectedOrder.razorpayOrderId || selectedOrder.razorpayPaymentId) && (
                  <button
                    type="button"
                    className="acct-btn acct-btn-outline whitespace-nowrap shrink-0"
                    disabled={checkingOrderId === selectedOrder.id}
                    onClick={() => void handleCheckOrderStatus(selectedOrder)}
                  >
                    <RefreshCw
                      size={14}
                      className={checkingOrderId === selectedOrder.id ? "animate-spin" : ""}
                      aria-hidden="true"
                    />
                    <span>
                      {checkingOrderId === selectedOrder.id ? "Checking…" : "Check Status"}
                    </span>
                  </button>
                )}
              <button
                type="button"
                className={`acct-btn ${canRetryOrderPayment(selectedOrder) ? "acct-btn-outline" : "acct-btn-primary"} whitespace-nowrap shrink-0`}
                onClick={() => setSelectedOrder(null)}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
