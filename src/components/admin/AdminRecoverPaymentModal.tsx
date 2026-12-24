import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import {
  formatPaymentMethodDisplay,
  type PaymentRecord,
} from "../../../shared/paymentTypes";
import type { StoredOrderRecord } from "../../../shared/shippingTypes";
import { formatPrice, INDIAN_STATES } from "../../data/products";
import {
  createRecoveredOrderAdmin,
  fetchUserAddresses,
  findExistingOrderByRazorpayPaymentIdAdmin,
  type AdminOrderRecord,
  type CatalogProduct,
  type CustomerProfile,
} from "../../services/firebaseStore";
import {
  checkRazorpayPaymentStatusApi,
  upsertVerifiedPaymentAttemptAdmin,
  type GatewayStatusCheckResult,
} from "../../services/paymentStore";
import { calculateShippingApi } from "../../services/shippingApi";

interface SelectedLineItem {
  id: string;
  qty: number;
}

export function AdminRecoverPaymentModal({
  initialPaymentId = "",
  existingAttemptId,
  customers,
  orders,
  products,
  getIdToken,
  onClose,
  onRecovered,
  onViewOrder,
}: {
  initialPaymentId?: string;
  existingAttemptId?: string;
  customers: CustomerProfile[];
  orders: AdminOrderRecord[];
  products: CatalogProduct[];
  getIdToken: () => Promise<string>;
  onClose: () => void;
  onRecovered: (order: AdminOrderRecord, payment: PaymentRecord, alreadyExisted: boolean) => void;
  onViewOrder?: (orderId: string) => void;
}) {
  const [paymentIdInput, setPaymentIdInput] = useState(initialPaymentId);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifiedData, setVerifiedData] = useState<GatewayStatusCheckResult | null>(null);
  const [existingOrder, setExistingOrder] = useState<AdminOrderRecord | null>(null);

  const [selectedCustomerUid, setSelectedCustomerUid] = useState("");
  const [loadingAddress, setLoadingAddress] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [apartment, setApartment] = useState("");
  const [city, setCity] = useState("");
  const [stateName, setStateName] = useState("");
  const [postal, setPostal] = useState("");

  const [items, setItems] = useState<SelectedLineItem[]>([]);
  const [autoFilledMatch, setAutoFilledMatch] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [recoverError, setRecoverError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !recovering) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, recovering]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.uid === selectedCustomerUid) || null,
    [customers, selectedCustomerUid]
  );

  const loadCustomerDefaults = async (customer: CustomerProfile) => {
    setSelectedCustomerUid(customer.uid);
    setEmail(customer.email || "");
    setPhone((prev) => prev || customer.phone || "");
    const parts = (customer.displayName || "").trim().split(/\s+/);
    setFirstName((prev) => prev || parts[0] || "");
    setLastName((prev) => prev || parts.slice(1).join(" ") || "");

    setLoadingAddress(true);
    try {
      const saved = await fetchUserAddresses(customer.uid).catch(() => []);
      const defAddr = saved.find((a) => a.isDefault) || saved[0];
      if (defAddr) {
        setFirstName(defAddr.firstName);
        setLastName(defAddr.lastName);
        setPhone(defAddr.phone || customer.phone || "");
        setAddress(defAddr.address);
        setApartment(defAddr.apartment || "");
        setCity(defAddr.city);
        setStateName(defAddr.state);
        setPostal(defAddr.postal);
        return;
      }
      const recentOrder = orders
        .filter((o) => o.userId === customer.uid)
        .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1))[0];
      if (recentOrder) {
        setFirstName(recentOrder.address.firstName);
        setLastName(recentOrder.address.lastName);
        setPhone(recentOrder.phone || customer.phone || "");
        setAddress(recentOrder.address.address);
        setApartment(recentOrder.address.apartment || "");
        setCity(recentOrder.address.city);
        setStateName(recentOrder.address.state);
        setPostal(recentOrder.address.postal);
      }
    } finally {
      setLoadingAddress(false);
    }
  };

  const handleVerifyPayment = async (explicitId?: string) => {
    const cleanId = (explicitId ?? paymentIdInput).trim();
    if (!/^pay_[A-Za-z0-9]{6,40}$/.test(cleanId)) {
      setVerifyError("Enter a valid Razorpay Payment ID starting with pay_.");
      return;
    }

    setVerifying(true);
    setVerifyError(null);
    setRecoverError(null);
    setExistingOrder(null);
    setVerifiedData(null);
    setItems([]);
    setAutoFilledMatch(false);

    try {
      const idToken = await getIdToken();
      const checked = await checkRazorpayPaymentStatusApi(idToken, { paymentId: cleanId });
      setVerifiedData(checked);

      const foundOrder = await findExistingOrderByRazorpayPaymentIdAdmin(checked.paymentId || cleanId);
      if (foundOrder) {
        setExistingOrder(foundOrder);
        if (checked.verified && checked.status === "Success" && checked.rawGatewayStatus === "captured") {
          await upsertVerifiedPaymentAttemptAdmin({
            existingAttemptId,
            paymentId: checked.paymentId || cleanId,
            razorpayOrderId: checked.razorpayOrderId,
            orderId: foundOrder.id,
            orderNumber: foundOrder.orderNumber,
            customerId: foundOrder.userId,
            customerEmail: foundOrder.email,
            customerName:
              `${foundOrder.address.firstName} ${foundOrder.address.lastName}`.trim() ||
              "DAYMARK Customer",
            amount: checked.amountInRupees ?? foundOrder.finalTotal,
            method: checked.method,
            paymentMethodDetail: checked.paymentMethodDetail,
            methodProvider: checked.methodProvider,
            transactionRef: checked.transactionRef,
            rawGatewayStatus: checked.rawGatewayStatus,
            mode: checked.mode,
          }).catch(() => undefined);
        }
        return;
      }

      if (!checked.verified || checked.status !== "Success" || checked.rawGatewayStatus !== "captured") {
        setVerifyError(
          `Razorpay returned status "${checked.rawGatewayStatus.replace(/_/g, " ")}". Only captured payments can be recovered into orders.`
        );
        return;
      }

      // Auto-match customer profile from Razorpay notes UID or email
      const emailLower = (checked.customerEmail || "").toLowerCase();
      const matched =
        (checked.noteUserId && customers.find((c) => c.uid === checked.noteUserId)) ||
        (emailLower && customers.find((c) => c.email.toLowerCase() === emailLower)) ||
        null;
      if (matched) {
        await loadCustomerDefaults(matched);
      } else if (checked.customerEmail) {
        setEmail(checked.customerEmail);
      }

      // If there is exactly one unambiguous single-product match for the verified
      // Razorpay amount (e.g. 8 × Highland = ₹5,480), pre-select it for review so
      // the admin isn't stuck on a disabled button.
      if (typeof checked.amountInRupees === "number" && checked.amountInRupees > 0) {
        const verifiedAmt = checked.amountInRupees;
        const singleMatches = products
          .filter((p) => p.price > 0 && verifiedAmt % p.price === 0)
          .map((p) => ({ product: p, qty: Math.round(verifiedAmt / p.price) }))
          .filter((entry) => entry.qty >= 1 && entry.qty <= 50);
        if (singleMatches.length === 1) {
          setItems([{ id: singleMatches[0].product.id, qty: singleMatches[0].qty }]);
          setAutoFilledMatch(true);
        }
      }
    } catch (err) {
      setVerifyError(
        err instanceof Error
          ? err.message
          : "Unable to verify payment ID with Razorpay right now."
      );
    } finally {
      setVerifying(false);
    }
  };

  useEffect(() => {
    if (initialPaymentId && /^pay_[A-Za-z0-9]{6,40}$/.test(initialPaymentId.trim())) {
      void handleVerifyPayment(initialPaymentId.trim());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPaymentId]);

  const exactSingleProductMatches = useMemo(() => {
    const amount = verifiedData?.amountInRupees;
    if (!amount || amount <= 0) return [];
    return products
      .filter((p) => p.price > 0 && amount % p.price === 0)
      .map((p) => ({ product: p, qty: Math.round(amount / p.price) }))
      .filter((entry) => entry.qty >= 1 && entry.qty <= 50)
      .slice(0, 4);
  }, [products, verifiedData?.amountInRupees]);

  const itemsSubtotal = useMemo(() => {
    return items.reduce((sum, entry) => {
      const p = products.find((prod) => prod.id === entry.id);
      return sum + (p ? p.price * entry.qty : 0);
    }, 0);
  }, [items, products]);

  const verifiedAmount = verifiedData?.amountInRupees ?? 0;
  const amountDiff = Math.round((verifiedAmount - itemsSubtotal) * 100) / 100;

  const handleAddProduct = () => {
    const firstAvailable = products.find((p) => !items.some((i) => i.id === p.id)) || products[0];
    if (!firstAvailable) return;
    setItems((prev) => [...prev, { id: firstAvailable.id, qty: 1 }]);
  };

  const handleCreateRecoveredOrder = async () => {
    if (
      !verifiedData ||
      !verifiedData.verified ||
      verifiedData.status !== "Success" ||
      verifiedData.rawGatewayStatus !== "captured"
    ) {
      return;
    }
    if (!selectedCustomerUid) {
      setRecoverError("Select the customer account to link this recovered order.");
      return;
    }
    if (items.length === 0) {
      setRecoverError("Add at least one coffee product matching this payment.");
      return;
    }
    if (!firstName.trim() || !address.trim() || !city.trim() || !stateName.trim() || !/^[1-9][0-9]{5}$/.test(postal.trim())) {
      setRecoverError("Complete the delivery name, street address, city, state, and 6-digit PIN code.");
      return;
    }

    setRecovering(true);
    setRecoverError(null);
    try {
      const quote = await calculateShippingApi({
        items,
        destinationPincode: postal.trim(),
        paymentMethod: "prepaid",
        products,
      });

      const orderItems = items
        .map((entry) => {
          const product = products.find((p) => p.id === entry.id);
          if (!product || entry.qty <= 0) return null;
          return {
            id: product.id,
            name: product.name,
            qty: Math.max(1, Math.floor(entry.qty)),
            unitPrice: product.price,
            weightGrams: product.grossWeightGrams,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      const selectedCourier =
        quote.courierOptions.find((c) => c.id === quote.selectedCourierId) ||
        quote.courierOptions[0];
      const paymentOption: "upi" | "card" =
        verifiedData.method === "Card" ? "card" : "upi";

      const orderPayload: StoredOrderRecord = {
        orderNumber: `#DM-${Math.floor(1000 + Math.random() * 9000)}`,
        createdAt: verifiedData.paymentCreatedAt || new Date().toISOString(),
        email: email.trim() || selectedCustomer?.email || "",
        phone: phone.trim() || undefined,
        address: {
          firstName: firstName.trim(),
          lastName: lastName.trim() || "-",
          address: address.trim(),
          apartment: apartment.trim() || undefined,
          city: city.trim(),
          state: stateName.trim(),
          postal: postal.trim(),
        },
        items: orderItems,
        paymentMethod: "prepaid",
        paymentOption,
        paymentStatus: "Paid",
        razorpayOrderId: verifiedData.razorpayOrderId,
        razorpayPaymentId: verifiedData.paymentId,
        razorpayMode: verifiedData.mode,
        courierId: quote.selectedCourierId || "standard",
        courierName: quote.qualifiesForFreeShipping
          ? `Free Shipping (${selectedCourier?.name || "Standard"})`
          : selectedCourier?.name || "Standard Courier",
        rateSource: quote.rateSource,
        zone: quote.zone,
        zoneLabel: quote.zoneLabel,
        weightBreakdown: quote.weightBreakdown,
        productSubtotal: itemsSubtotal,
        discountAmount: 0,
        shippingCharge: quote.qualifiesForFreeShipping ? 0 : quote.shippingCharge,
        codFee: 0,
        finalTotal: verifiedAmount || quote.finalTotal,
        estimatedDeliveryLabel: quote.estimatedDeliveryLabel,
        deliveryStatus: "Order Placed",
      };

      const { order: recoveredOrder, alreadyExisted } = await createRecoveredOrderAdmin({
        customerUid: selectedCustomerUid,
        order: orderPayload,
      });

      const savedPayment = await upsertVerifiedPaymentAttemptAdmin({
        existingAttemptId,
        paymentId: verifiedData.paymentId,
        razorpayOrderId: verifiedData.razorpayOrderId,
        orderId: recoveredOrder.id,
        orderNumber: recoveredOrder.orderNumber,
        customerId: recoveredOrder.userId,
        customerEmail: recoveredOrder.email,
        customerName:
          `${recoveredOrder.address.firstName} ${recoveredOrder.address.lastName}`.trim() ||
          selectedCustomer?.displayName ||
          "DAYMARK Customer",
        amount: verifiedAmount || recoveredOrder.finalTotal,
        method: verifiedData.method,
        paymentMethodDetail: verifiedData.paymentMethodDetail,
        methodProvider: verifiedData.methodProvider,
        transactionRef: verifiedData.transactionRef,
        rawGatewayStatus: verifiedData.rawGatewayStatus,
        mode: verifiedData.mode,
      });

      onRecovered(recoveredOrder, savedPayment, alreadyExisted);
    } catch (err) {
      setRecoverError(
        err instanceof Error ? err.message : "Could not recover order right now. Please try again."
      );
    } finally {
      setRecovering(false);
    }
  };

  return (
    <div
      className="admin-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="recoverPaymentTitle"
      onClick={(e) => {
        if (e.target === e.currentTarget && !recovering) onClose();
      }}
    >
      <div className="admin-modal-card admin-pay-modal-card" style={{ maxWidth: 680 }}>
        <div className="admin-modal-head">
          <div className="min-w-0">
            <p className="admin-modal-kicker">Payment Recovery</p>
            <h2 id="recoverPaymentTitle" className="admin-modal-title">
              Verify &amp; Recover Order
            </h2>
          </div>
          <button
            type="button"
            className="admin-icon-btn shrink-0"
            aria-label="Close recovery dialog"
            disabled={recovering}
            onClick={onClose}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="admin-modal-body space-y-4">
          {/* Step 1: Lookup Razorpay Payment ID */}
          <div>
            <label htmlFor="recoverPayId" className="ck-label">
              Razorpay Payment ID (case-sensitive)
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id="recoverPayId"
                type="text"
                className="ck-input flex-1 min-w-[200px] tabular-nums"
                placeholder="e.g. pay_UEkbzxWqpaN6SN"
                value={paymentIdInput}
                onChange={(e) => setPaymentIdInput(e.target.value)}
                disabled={verifying || recovering}
              />
              <button
                type="button"
                className="btn-pill btn-pill-dark shrink-0"
                disabled={verifying || recovering}
                onClick={() => void handleVerifyPayment()}
              >
                {verifying ? (
                  <Loader2 size={15} className="admin-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw size={15} aria-hidden="true" />
                )}
                <span>{verifying ? "Checking…" : "Verify with Razorpay"}</span>
              </button>
            </div>
            <p className="text-xs opacity-75 mt-1 mb-0">
              Retrieves authoritative status directly from Razorpay API before allowing any order recovery. Never charges the customer again.
            </p>
          </div>

          {verifyError && (
            <div className="admin-pay-failure-box" role="alert">
              <AlertTriangle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
              <div className="text-sm">{verifyError}</div>
            </div>
          )}

          {verifiedData && (
            <div className="admin-pay-amount-strip">
              <div>
                <span className="admin-pay-strip-label">Verified Amount</span>
                <strong className="admin-pay-strip-value tabular-nums">
                  {verifiedData.amountInRupees !== null
                    ? formatPrice(verifiedData.amountInRupees)
                    : "—"}
                </strong>
              </div>
              <div>
                <span className="admin-pay-strip-label">Method</span>
                <strong className="text-sm">
                  {formatPaymentMethodDisplay({
                    method: verifiedData.method,
                    paymentMethodDetail: verifiedData.paymentMethodDetail,
                    methodProvider: verifiedData.methodProvider,
                  })}
                </strong>
              </div>
              <div>
                <span className="admin-pay-strip-label">Razorpay Status</span>
                <strong className="text-sm capitalize">
                  {verifiedData.rawGatewayStatus.replace(/_/g, " ")} ({verifiedData.mode})
                </strong>
              </div>
            </div>
          )}

          {existingOrder && (
            <div className="ck-alert-v2 is-success" role="status">
              <CheckCircle2 size={19} className="shrink-0 mt-0.5" aria-hidden="true" />
              <div className="flex-1 min-w-0">
                <strong>Order already exists ({existingOrder.orderNumber})</strong>
                <p className="mb-2 mt-1 text-sm">
                  Payment <code>{existingOrder.razorpayPaymentId}</code> is already safely linked to order <code>{existingOrder.id}</code> (no duplicate created).
                </p>
                {onViewOrder && (
                  <button
                    type="button"
                    className="btn-pill btn-pill-dark"
                    onClick={() => onViewOrder(existingOrder.id)}
                  >
                    View Order
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Step 2: Build Recovered Order when Verified & Missing */}
          {verifiedData && verifiedData.verified && verifiedData.status === "Success" && !existingOrder && (
            <div className="space-y-4 pt-2 border-t border-black/10">
              <div>
                <label htmlFor="recoverCustomer" className="ck-label">
                  Customer Account
                </label>
                <select
                  id="recoverCustomer"
                  className="ck-input"
                  value={selectedCustomerUid}
                  onChange={(e) => {
                    const c = customers.find((item) => item.uid === e.target.value);
                    if (c) void loadCustomerDefaults(c);
                    else setSelectedCustomerUid("");
                  }}
                >
                  <option value="">Select customer…</option>
                  {customers.map((c) => (
                    <option key={c.uid} value={c.uid}>
                      {c.displayName || "Customer"} ({c.email})
                    </option>
                  ))}
                </select>
                {loadingAddress && (
                  <p className="text-xs opacity-75 mt-1 mb-0">Loading saved shipping address…</p>
                )}
              </div>

              {/* Order Line Items */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <label className="ck-label mb-0">Order Line Items</label>
                  <button
                    type="button"
                    className="acct-btn acct-btn-outline admin-pay-inline-btn"
                    onClick={handleAddProduct}
                  >
                    <Plus size={13} aria-hidden="true" />
                    <span>Add coffee</span>
                  </button>
                </div>

                {exactSingleProductMatches.length > 0 && items.length === 0 && (
                  <div className="flex flex-wrap gap-2 mb-2">
                    <span className="text-xs opacity-75 w-full">
                      Quick-fill exact amount matches for {formatPrice(verifiedAmount)}:
                    </span>
                    {exactSingleProductMatches.map(({ product, qty }) => (
                      <button
                        key={product.id}
                        type="button"
                        className="acct-btn acct-btn-outline admin-pay-inline-btn"
                        onClick={() => {
                          setItems([{ id: product.id, qty }]);
                          setAutoFilledMatch(false);
                        }}
                      >
                        {qty} × {product.name} ({formatPrice(product.price * qty)})
                      </button>
                    ))}
                  </div>
                )}

                {items.length === 0 ? (
                  <p className="text-xs font-medium mb-0" style={{ color: "#8c4a1d" }}>
                    Select a quick-fill match above or click &ldquo;Add coffee&rdquo; to enable order creation.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {autoFilledMatch && (
                      <p className="text-xs mb-1" style={{ color: "var(--dm-green)" }}>
                        Auto-selected from exact {formatPrice(verifiedAmount)} Razorpay match — please review or edit before creating the order.
                      </p>
                    )}
                    {items.map((entry, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <select
                          aria-label="Coffee product"
                          className="ck-input flex-1"
                          value={entry.id}
                          onChange={(e) => {
                            const nextId = e.target.value;
                            setItems((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, id: nextId } : row))
                            );
                          }}
                        >
                          {products.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({formatPrice(p.price)})
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={1}
                          max={99}
                          aria-label="Quantity"
                          className="ck-input w-20 tabular-nums"
                          value={entry.qty}
                          onChange={(e) => {
                            const nextQty = Math.max(1, Math.min(99, Math.floor(Number(e.target.value) || 1)));
                            setItems((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, qty: nextQty } : row))
                            );
                          }}
                        />
                        <button
                          type="button"
                          className="admin-icon-btn shrink-0"
                          aria-label="Remove item"
                          onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          <Trash2 size={15} aria-hidden="true" />
                        </button>
                      </div>
                    ))}
                    <div className="flex items-center justify-between text-xs pt-1 tabular-nums">
                      <span>Items subtotal: <strong>{formatPrice(itemsSubtotal)}</strong></span>
                      <span
                        style={{
                          color: Math.abs(amountDiff) < 1 ? "var(--dm-green)" : "#8c4a1d",
                          fontWeight: 700,
                        }}
                      >
                        {Math.abs(amountDiff) < 1
                          ? "Exact match with Razorpay payment"
                          : `Difference vs captured amount: ${formatPrice(Math.abs(amountDiff))}`}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Delivery Address */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="ck-label" htmlFor="recFirst">First name</label>
                  <input id="recFirst" className="ck-input" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
                </div>
                <div>
                  <label className="ck-label" htmlFor="recLast">Last name</label>
                  <input id="recLast" className="ck-input" value={lastName} onChange={(e) => setLastName(e.target.value)} />
                </div>
                <div>
                  <label className="ck-label" htmlFor="recEmail">Email</label>
                  <input id="recEmail" type="email" className="ck-input" value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div>
                  <label className="ck-label" htmlFor="recPhone">Phone</label>
                  <input id="recPhone" className="ck-input" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
                <div className="sm:col-span-2">
                  <label className="ck-label" htmlFor="recAddr">Street address</label>
                  <input id="recAddr" className="ck-input" value={address} onChange={(e) => setAddress(e.target.value)} />
                </div>
                <div>
                  <label className="ck-label" htmlFor="recCity">City</label>
                  <input id="recCity" className="ck-input" value={city} onChange={(e) => setCity(e.target.value)} />
                </div>
                <div>
                  <label className="ck-label" htmlFor="recPin">PIN code</label>
                  <input
                    id="recPin"
                    className="ck-input tabular-nums"
                    maxLength={6}
                    value={postal}
                    onChange={(e) => setPostal(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="ck-label" htmlFor="recState">State</label>
                  <select id="recState" className="ck-input" value={stateName} onChange={(e) => setStateName(e.target.value)}>
                    <option value="">Select state…</option>
                    {INDIAN_STATES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {recoverError && (
                <div className="admin-pay-failure-box" role="alert">
                  <AlertTriangle size={18} className="shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="text-sm">{recoverError}</div>
                </div>
              )}

              {(!selectedCustomerUid || items.length === 0) && (
                <p className="text-xs mb-0" style={{ color: "#8c4a1d" }}>
                  {!selectedCustomerUid
                    ? "Select a customer account above to enable order creation."
                    : "Select at least one coffee line item above (e.g. click the quick-fill match) to enable order creation."}
                </p>
              )}

              <div className="admin-pay-modal-actions">
                <span className="text-xs opacity-75 flex items-center gap-1.5">
                  <ShieldCheck size={14} aria-hidden="true" />
                  <span>Idempotent ID: ord-rzp-{verifiedData.paymentId.replace(/^pay_/, "")}</span>
                </span>
                <div className="flex flex-wrap gap-2 ml-auto">
                  <button
                    type="button"
                    className="btn-pill btn-pill-outline"
                    disabled={recovering}
                    onClick={onClose}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn-pill btn-pill-dark"
                    disabled={recovering || !selectedCustomerUid || items.length === 0}
                    onClick={() => void handleCreateRecoveredOrder()}
                  >
                    {recovering ? (
                      <Loader2 size={15} className="admin-spin" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 size={15} aria-hidden="true" />
                    )}
                    <span>{recovering ? "Creating Order…" : "Verify & Create Order"}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
