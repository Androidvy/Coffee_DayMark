import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useCart } from "../context/CartContext";
import { formatPrice } from "../data/products";
import {
  confirmPendingOrderAtomically,
  fetchCustomerOrders,
  type AdminOrderRecord,
} from "../services/firebaseStore";
import {
  checkRazorpayPaymentStatusApi,
  clearPendingPaymentRecovery,
  fetchCustomerPayments,
  loadPendingPaymentRecovery,
  type GatewayStatusCheckResult,
  type PaymentRecord,
  type PendingPaymentRecoveryRecord,
} from "../services/paymentStore";
import { openRazorpayRetryPaymentFlow } from "../services/razorpayClient";

export type RecoveryItemStatus =
  | "awaiting_payment"
  | "payment_failed"
  | "payment_error"
  | "verification_pending"
  | "captured_order_pending";

export interface NormalizedRecoveryItem {
  id: string;
  orderId?: string;
  orderNumber?: string;
  paymentId?: string;
  razorpayOrderId?: string;
  amount: number;
  createdAt: string;
  status: RecoveryItemStatus;
  statusLabel: string;
  statusDescription: string;
  failureReason?: string;
  failureCode?: string;
  method?: string;
  paymentMethodDetail?: string;
  itemCount?: number;
  itemNames?: string[];
  isConfirmed?: boolean;
  rawGatewayStatus?: string;
}

export function PaymentRecoveryModal() {
  const { user, authReady } = useAuth();
  const { route, navigate, showToast, clearPurchasedItemsForOrder } = useCart();

  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [unresolvedItems, setUnresolvedItems] = useState<NormalizedRecoveryItem[]>([]);
  const [selectedItemId, setSelectedItemId] = useState<string>("");
  const [allUserPayments, setAllUserPayments] = useState<PaymentRecord[]>([]);

  // Action states
  const [actionStage, setActionStage] = useState<"idle" | "verifying" | "retrying">("idle");
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [activityExpanded, setActivityExpanded] = useState(false);

  // Track checked user and session dismissal
  const checkedUidRef = useRef<string | null>(null);

  // Suppress entirely on checkout page
  const isCheckoutPage = route === "/checkout";

  const loadUnresolvedPayments = useCallback(
    async (currentUid: string, silent = false) => {
      if (!silent) setLoading(true);
      try {
        const [ordersRes, paymentsRes] = await Promise.allSettled([
          fetchCustomerOrders(currentUid),
          fetchCustomerPayments(currentUid),
        ]);

        const customerOrders: AdminOrderRecord[] =
          ordersRes.status === "fulfilled" && Array.isArray(ordersRes.value) ? ordersRes.value : [];
        const customerPayments: PaymentRecord[] =
          paymentsRes.status === "fulfilled" && Array.isArray(paymentsRes.value)
            ? paymentsRes.value
            : [];
        const localDraft: PendingPaymentRecoveryRecord | null =
          loadPendingPaymentRecovery(currentUid);

        setAllUserPayments(customerPayments);

        const items: NormalizedRecoveryItem[] = [];
        const seenOrderIds = new Set<string>();
        const seenPaymentIds = new Set<string>();

        // 1. Process customer orders from Firestore
        for (const ord of customerOrders) {
          const isPaidOrConfirmed =
            ord.orderStatus === "confirmed" ||
            ord.paymentStatus === "Paid";

          if (isPaidOrConfirmed) {
            seenOrderIds.add(ord.id);
            if (ord.razorpayPaymentId) seenPaymentIds.add(ord.razorpayPaymentId);
            continue;
          }

          // Unresolved order statuses:
          const isAwaitingPayment =
            ord.orderStatus === "awaiting_payment" || ord.paymentStatus === "Pending Payment";
          const isFailed = ord.paymentStatus === "Payment Failed";
          const isRefundRequired =
            ord.orderStatus === "refund_required" || ord.paymentStatus === "Refund Required";

          if (isAwaitingPayment || isFailed || isRefundRequired) {
            seenOrderIds.add(ord.id);
            if (ord.razorpayPaymentId) seenPaymentIds.add(ord.razorpayPaymentId);

            let status: RecoveryItemStatus = "awaiting_payment";
            let statusLabel = "Awaiting Payment";
            let statusDescription =
              "This checkout was initiated, but payment has not been received yet. Click Verify Payment if money was debited from your account.";

            if (isFailed) {
              status = "payment_failed";
              statusLabel = "Payment Failed";
              statusDescription =
                "Your payment attempt was declined or cancelled. You can retry payment below or verify the status.";
            } else if (isRefundRequired) {
              status = "payment_error";
              statusLabel = "Stock Unavailable / Refund Queued";
              statusDescription =
                ord.refundReason ||
                "Payment was received, but one or more items sold out before order finalization. Refund is being processed.";
            } else if (ord.razorpayPaymentId && /^pay_/.test(ord.razorpayPaymentId)) {
              status = "verification_pending";
              statusLabel = "Verification Pending";
              statusDescription =
                "Payment transaction recorded with Razorpay. Final authoritative verification is pending.";
            }

            const itemNames = Array.isArray(ord.items)
              ? ord.items.map((i) => `${i.name} (×${i.qty})`)
              : [];

            items.push({
              id: ord.id,
              orderId: ord.id,
              orderNumber: ord.orderNumber || ord.id,
              paymentId: ord.razorpayPaymentId || undefined,
              razorpayOrderId: ord.razorpayOrderId || undefined,
              amount: ord.finalTotal || 0,
              createdAt: ord.createdAt || new Date().toISOString(),
              status,
              statusLabel,
              statusDescription,
              failureReason: isFailed ? "Payment was declined by payment gateway or bank." : undefined,
              itemCount: Array.isArray(ord.items) ? ord.items.length : 0,
              itemNames,
            });
          }
        }

        // 2. Check local pending recovery draft if not already in orders
        if (localDraft && (!localDraft.orderId || !seenOrderIds.has(localDraft.orderId))) {
          if (
            !localDraft.razorpayPaymentId ||
            !seenPaymentIds.has(localDraft.razorpayPaymentId)
          ) {
            const hasPayId = Boolean(
              localDraft.razorpayPaymentId && /^pay_/.test(localDraft.razorpayPaymentId)
            );
            const status: RecoveryItemStatus = hasPayId
              ? "verification_pending"
              : "awaiting_payment";
            const statusLabel = hasPayId ? "Verification Pending" : "Awaiting Payment";
            const statusDescription = hasPayId
              ? "Payment ID recorded. Awaiting confirmation from Razorpay."
              : "Payment session started but not yet completed.";

            const draftItemNames = Array.isArray(localDraft.itemSnapshots)
              ? localDraft.itemSnapshots.map((i) => `${i.name} (×${i.qty})`)
              : [];

            items.push({
              id: `draft-${localDraft.attemptId}`,
              orderId: localDraft.orderId,
              orderNumber: localDraft.orderNumber || localDraft.orderId,
              paymentId: localDraft.razorpayPaymentId,
              razorpayOrderId: localDraft.razorpayOrderId,
              amount: localDraft.amountInRupees,
              createdAt: localDraft.createdAt || new Date().toISOString(),
              status,
              statusLabel,
              statusDescription,
              itemCount: Array.isArray(localDraft.items) ? localDraft.items.length : 0,
              itemNames: draftItemNames,
            });
          }
        }

        // 3. Check standalone unresolved payment attempts in Firestore
        for (const pay of customerPayments) {
          if (pay.orderId && seenOrderIds.has(pay.orderId)) continue;
          if (pay.paymentId && seenPaymentIds.has(pay.paymentId)) continue;
          if (pay.status === "Success" || pay.verified) continue;

          let status: RecoveryItemStatus = "awaiting_payment";
          let statusLabel = "Awaiting Payment";
          let statusDescription = "Incomplete payment attempt recorded.";

          if (pay.status === "Failed" || pay.rawGatewayStatus === "failed") {
            status = "payment_failed";
            statusLabel = "Payment Failed";
            statusDescription =
              pay.failureReason ||
              "Your payment attempt failed at the gateway. You can retry with a fresh transaction.";
          } else if (
            pay.rawGatewayStatus === "authorized" ||
            (pay.paymentId && /^pay_/.test(pay.paymentId))
          ) {
            status = "verification_pending";
            statusLabel = "Verification Pending";
            statusDescription = "Payment initiated and awaiting confirmation from Razorpay.";
          }

          items.push({
            id: pay.id,
            orderId: pay.orderId || undefined,
            orderNumber: pay.orderNumber || undefined,
            paymentId: pay.paymentId || undefined,
            razorpayOrderId: pay.razorpayOrderId || undefined,
            amount: pay.amount || 0,
            createdAt: pay.createdAt || new Date().toISOString(),
            status,
            statusLabel,
            statusDescription,
            failureReason: pay.failureReason,
            failureCode: pay.failureCode,
            method: pay.method,
            paymentMethodDetail: pay.paymentMethodDetail,
            rawGatewayStatus: pay.rawGatewayStatus,
          });
        }

        // Check session dismissal flag
        const isDismissed =
          typeof window !== "undefined" &&
          sessionStorage.getItem(`daymark_recovery_dismissed_${currentUid}`) === "true";

        setUnresolvedItems(items);

        if (items.length > 0 && !isDismissed) {
          setIsOpen(true);
          setSelectedItemId((prev) => (prev && items.some((i) => i.id === prev) ? prev : items[0].id));
        } else {
          setIsOpen(false);
        }
      } catch (err) {
        console.error("Failed to load unresolved payments:", err);
      } finally {
        setLoading(false);
      }
    },
    []
  );

  // Trigger check immediately upon login / authentication
  useEffect(() => {
    if (!authReady) return;
    if (!user) {
      setIsOpen(false);
      setUnresolvedItems([]);
      checkedUidRef.current = null;
      return;
    }

    if (checkedUidRef.current !== user.uid) {
      checkedUidRef.current = user.uid;
      void loadUnresolvedPayments(user.uid);
    }
  }, [authReady, user, loadUnresolvedPayments]);

  const activeItem = useMemo(() => {
    return unresolvedItems.find((i) => i.id === selectedItemId) || unresolvedItems[0] || null;
  }, [unresolvedItems, selectedItemId]);

  // Handle Close / Later:
  // "Closing the popup must not cancel or delete the pending payment."
  const handleClose = () => {
    if (user) {
      sessionStorage.setItem(`daymark_recovery_dismissed_${user.uid}`, "true");
    }
    setIsOpen(false);
  };

  // 1. Action: Verify Payment
  const handleVerifyPayment = async (item: NormalizedRecoveryItem) => {
    if (!user) return;
    setActionStage("verifying");
    setActionError(null);
    setActionNotice("Contacting Razorpay official server API…");

    try {
      const idToken = await user.getIdToken(true);
      const res: GatewayStatusCheckResult = await checkRazorpayPaymentStatusApi(idToken, {
        paymentId: item.paymentId,
        razorpayOrderId: item.razorpayOrderId,
      });

      if (res.status === "Success" && res.rawGatewayStatus === "captured") {
        let confirmedOk = res.orderConfirmedServerSide;
        let confirmedOrder: AdminOrderRecord | null = null;
        let cartClearedAlready = Boolean(res.cartClearedServerSide);
        let refundRequired = false;
        let refundMsg = "";

        // If not already confirmed by server webhook, confirm atomically with inventory check
        if (!confirmedOk && item.orderId && res.paymentId && res.razorpayOrderId) {
          try {
            const atomicRes = await confirmPendingOrderAtomically({
              uid: user.uid,
              orderId: item.orderId,
              razorpayOrderId: res.razorpayOrderId,
              razorpayPaymentId: res.paymentId,
              razorpayMode: res.mode,
              recoveredFromPayment: true,
              recoveryReason: "Confirmed via client Payment Recovery verification",
            });
            confirmedOrder = atomicRes.order;
            cartClearedAlready = Boolean(cartClearedAlready || atomicRes.cartCleared);
            if (atomicRes.outcome === "refund_required") {
              refundRequired = true;
              refundMsg =
                atomicRes.refundReason ||
                "Payment was received, but one or more items sold out before confirmation. Refund is queued.";
            } else {
              confirmedOk =
                atomicRes.outcome === "confirmed" || atomicRes.outcome === "already_confirmed";
            }
          } catch (atomicErr) {
            console.warn("Atomic confirmation note:", atomicErr);
          }
        }

        if (refundRequired) {
          clearPendingPaymentRecovery(user.uid);
          setUnresolvedItems((prev) =>
            prev.map((it) =>
              it.id === item.id
                ? {
                    ...it,
                    status: "payment_error",
                    isConfirmed: false,
                    paymentId: res.paymentId || it.paymentId,
                    statusLabel: "Stock Unavailable / Refund Queued",
                    statusDescription: refundMsg,
                  }
                : it
            )
          );
          setActionError(refundMsg);
          return;
        }

        if (confirmedOk) {
          if (!confirmedOrder) {
            const orders = await fetchCustomerOrders(user.uid).catch(() => []);
            const targetId = res.serverOrderId || item.orderId;
            confirmedOrder =
              orders.find((o) => targetId && o.id === targetId) ||
              orders.find((o) => res.paymentId && o.razorpayPaymentId === res.paymentId) ||
              null;
          }
          if (confirmedOrder) {
            clearPurchasedItemsForOrder(confirmedOrder, {
              serverCartCleared: cartClearedAlready,
            });
          }
        }

        clearPendingPaymentRecovery(user.uid);

        // Update active item in popup state to show In-Popup Success
        setUnresolvedItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  status: "captured_order_pending",
                  isConfirmed: Boolean(confirmedOk),
                  statusLabel: confirmedOk
                    ? "Payment Successful & Order Confirmed"
                    : "Payment Received — Confirmation Pending",
                  paymentId: res.paymentId || it.paymentId,
                  statusDescription: confirmedOk
                    ? "Razorpay confirmed the payment as captured. Your order has been placed successfully in our roastery queue."
                    : "Razorpay confirmed the payment as captured. Order confirmation is still finalizing automatically.",
                }
              : it
          )
        );
        setActionNotice(
          confirmedOk
            ? "Payment confirmed as captured by Razorpay!"
            : "Payment received! Finalizing order confirmation."
        );
        showToast(
          confirmedOk
            ? "Payment verified & Order confirmed!"
            : "Payment verified! Order confirmation pending."
        );
      } else if (res.status === "Failed") {
        setUnresolvedItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  status: "payment_failed",
                  statusLabel: "Payment Failed",
                  failureReason: res.failureReason || "Payment was rejected or declined by gateway.",
                  failureCode: res.failureCode,
                  statusDescription:
                    res.failureReason ||
                    "Razorpay reported this payment attempt as failed. You can safely retry payment below.",
                }
              : it
          )
        );
        setActionError(
          res.failureReason
            ? `Payment Failed: ${res.failureReason}`
            : "Payment attempt was not completed."
        );
      } else {
        setUnresolvedItems((prev) =>
          prev.map((it) =>
            it.id === item.id
              ? {
                  ...it,
                  status: "verification_pending",
                  statusLabel: "Verification Pending",
                  statusDescription:
                    "Razorpay status is still pending / awaiting bank processing. Check back shortly.",
                }
              : it
          )
        );
        setActionNotice("Payment is currently awaiting settlement at the gateway.");
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Could not reach Razorpay API right now. Please check your connection.";
      setActionError(msg);
      setUnresolvedItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? {
                ...it,
                status: "payment_error",
                statusLabel: "Payment Error",
                statusDescription: msg,
              }
            : it
        )
      );
    } finally {
      setActionStage("idle");
    }
  };

  // 2. Action: Retry Payment (only when confirmed failed)
  const handleRetryPayment = async (item: NormalizedRecoveryItem) => {
    if (!user) return;
    if (!item.orderId) {
      setActionError("Cannot retry without an active order. Please start fresh checkout.");
      return;
    }
    setActionStage("retrying");
    setActionError(null);
    setActionNotice("Opening secure Razorpay Checkout…");

    try {
      const idToken = await user.getIdToken();
      await openRazorpayRetryPaymentFlow({
        idToken,
        orderId: item.orderId,
        paymentOption: "upi",
        customerEmail: user.email || "",
        customerName: user.displayName || "DAYMARK Customer",
        description: `Retry Payment for Order #${item.orderNumber || item.orderId}`,
        onPaymentSubmitted: async (info: {
          razorpayOrderId: string;
          razorpayPaymentId: string;
          razorpaySignature: string;
          expectedAmountInPaise: number;
          mode: "test" | "live";
          paymentOption: "upi" | "card";
          attemptId: string;
        }) => {
          // In-popup confirmation: update item without redirecting
          const res = await checkRazorpayPaymentStatusApi(idToken, {
            paymentId: info.razorpayPaymentId,
            razorpayOrderId: info.razorpayOrderId,
          });

          if (res.status === "Success" && res.rawGatewayStatus === "captured") {
            let confirmedOk = Boolean(res.orderConfirmedServerSide);
            let confirmedOrder: AdminOrderRecord | null = null;
            let cartClearedAlready = Boolean(res.cartClearedServerSide);

            if (!confirmedOk && item.orderId) {
              try {
                const atomicRes = await confirmPendingOrderAtomically({
                  uid: user.uid,
                  orderId: item.orderId,
                  razorpayOrderId: info.razorpayOrderId,
                  razorpayPaymentId: info.razorpayPaymentId,
                  razorpayMode: res.mode,
                  recoveredFromPayment: true,
                  recoveryReason: "Confirmed via in-popup Payment Recovery retry",
                });
                confirmedOrder = atomicRes.order;
                cartClearedAlready = Boolean(cartClearedAlready || atomicRes.cartCleared);
                if (atomicRes.outcome === "refund_required") {
                  clearPendingPaymentRecovery(user.uid);
                  setActionError(
                    atomicRes.refundReason ||
                      "Payment received, but an item sold out. Refund is queued."
                  );
                  return;
                }
                confirmedOk =
                  atomicRes.outcome === "confirmed" || atomicRes.outcome === "already_confirmed";
              } catch (atomicErr) {
                console.warn("Retry atomic confirmation note:", atomicErr);
              }
            }

            if (confirmedOk) {
              if (!confirmedOrder) {
                const orders = await fetchCustomerOrders(user.uid).catch(() => []);
                const targetId = res.serverOrderId || item.orderId;
                confirmedOrder =
                  orders.find((o) => targetId && o.id === targetId) ||
                  orders.find((o) => o.razorpayPaymentId === info.razorpayPaymentId) ||
                  null;
              }
              if (confirmedOrder) {
                clearPurchasedItemsForOrder(confirmedOrder, {
                  serverCartCleared: cartClearedAlready,
                });
              }
            }

            clearPendingPaymentRecovery(user.uid);
            setUnresolvedItems((prev) =>
              prev.map((it) =>
                it.id === item.id
                  ? {
                      ...it,
                      status: "captured_order_pending",
                      isConfirmed: confirmedOk,
                      paymentId: info.razorpayPaymentId,
                      statusLabel: confirmedOk
                        ? "Payment Successful & Order Confirmed"
                        : "Payment Received — Confirmation Pending",
                      statusDescription: confirmedOk
                        ? "Retry payment captured successfully! Your order has been placed in our roastery queue."
                        : "Retry payment captured! Finalizing order confirmation automatically.",
                    }
                  : it
              )
            );
            setActionNotice(
              confirmedOk
                ? "Payment received! Order confirmed."
                : "Payment received! Order confirmation pending."
            );
            showToast(
              confirmedOk
                ? "Payment Successful & Order Confirmed!"
                : "Payment received! Finalizing order."
            );
          }
        },
        onPaymentFailedEvent: async (failed: { failureReason: string }) => {
          setActionError(failed.failureReason || "Retry payment failed.");
        },
        onDismissed: () => {
          setActionStage("idle");
        },
      });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Unable to initiate retry payment."
      );
    } finally {
      setActionStage("idle");
    }
  };

  // Filter payment activity attempts for the current active item or user
  const relatedPayments = useMemo(() => {
    if (!activeItem) return [];
    return allUserPayments.filter((p) => {
      if (activeItem.orderId && p.orderId === activeItem.orderId) return true;
      if (activeItem.paymentId && p.paymentId === activeItem.paymentId) return true;
      if (activeItem.razorpayOrderId && p.razorpayOrderId === activeItem.razorpayOrderId) return true;
      return false;
    });
  }, [allUserPayments, activeItem]);

  // Never render on checkout page, or if not open, or no active item
  if (isCheckoutPage || !isOpen || !activeItem) {
    return null;
  }

  const isConfirmed = Boolean(activeItem.isConfirmed);
  const isFailed = activeItem.status === "payment_failed";
  const isError = activeItem.status === "payment_error";
  const isCapturedPending = activeItem.status === "captured_order_pending";
  const isVerifying = actionStage === "verifying";
  const isRetrying = actionStage === "retrying";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="dm-recovery-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs animate-fade-in"
    >
      <div className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-[#DED7C2] bg-[#FAF8F2] shadow-2xl transition-all">
        {/* Top Header Bar */}
        <div className="flex items-center justify-between border-b border-[#DED7C2] px-5 py-4 bg-[#F5EFE1]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-[#17332A] text-white">
              <ShieldCheck size={16} aria-hidden="true" />
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#7A7365]">
                DAYMARK Payment Recovery
              </span>
              <h2 id="dm-recovery-title" className="text-sm font-bold text-[#17332A] leading-tight">
                {isConfirmed
                  ? "Order Confirmed"
                  : unresolvedItems.length > 1
                  ? "Unresolved Payments Found"
                  : "Payment Awaiting Resolution"}
              </h2>
            </div>
          </div>

          <button
            type="button"
            className="rounded-lg p-1.5 text-[#7A7365] hover:bg-[#E8DFC8] hover:text-[#17332A] transition-colors"
            aria-label="Later / Close notification"
            onClick={handleClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {/* Multi-Item Selector Tabs (if multiple unresolved payments exist) */}
        {unresolvedItems.length > 1 && !isConfirmed && (
          <div className="border-b border-[#DED7C2] bg-[#FAF8F2] px-4 py-2">
            <p className="text-[11px] font-medium text-[#7A7365] mb-1.5">
              Select an unresolved payment to review ({unresolvedItems.length} found):
            </p>
            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
              {unresolvedItems.map((item, idx) => {
                const isSelected = item.id === activeItem.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedItemId(item.id);
                      setActionError(null);
                      setActionNotice(null);
                    }}
                    className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition-all ${
                      isSelected
                        ? "bg-[#17332A] text-white shadow-xs"
                        : "bg-[#EAE2D0] text-[#17332A] hover:bg-[#DED7C2]"
                    }`}
                  >
                    <span>
                      {item.orderNumber ? `Order #${item.orderNumber}` : `Attempt #${idx + 1}`}
                    </span>
                    <span className="ml-1.5 tabular-nums opacity-90">
                      ({formatPrice(item.amount)})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Content Body */}
        <div className="p-5 max-h-[75vh] overflow-y-auto space-y-4">
          {/* Confirmed Success Banner */}
          {isConfirmed ? (
            <div className="rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-4 text-center">
              <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-[#DCFCE7] text-[#15803D]">
                <CheckCircle2 size={28} aria-hidden="true" />
              </div>
              <h3 className="text-base font-bold text-[#14532D]">
                Payment Successful &amp; Order Confirmed
              </h3>
              <p className="mt-1 text-xs text-[#166534] leading-relaxed">
                Your payment of{" "}
                <strong className="tabular-nums font-bold">
                  {formatPrice(activeItem.amount)}
                </strong>{" "}
                has been verified with Razorpay.
              </p>
              {activeItem.orderNumber && (
                <div className="mt-2.5 inline-block rounded-md bg-[#DCFCE7] px-3 py-1 font-mono text-xs font-bold text-[#14532D]">
                  Order #{activeItem.orderNumber}
                </div>
              )}
              <p className="mt-2 text-[11px] text-[#166534]">
                We roast Monday–Thursday in small batches. Your coffee has been queued for roasting!
              </p>

              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  className="btn-pill btn-pill-dark text-xs py-2 px-4"
                  onClick={() => {
                    handleClose();
                    navigate("/account");
                  }}
                >
                  <span>View in My Orders</span>
                  <ArrowRight size={14} className="ml-1" />
                </button>
                <button
                  type="button"
                  className="btn-pill btn-pill-outline text-xs py-2 px-4"
                  onClick={handleClose}
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Status Indicator & Amount Card */}
              <div className="rounded-xl border border-[#DED7C2] bg-white p-4 shadow-2xs">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    {/* Status Badge */}
                    <div className="mb-2">
                      {activeItem.status === "awaiting_payment" && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF3C7] border border-[#FDE68A] px-2.5 py-0.5 text-xs font-bold text-[#92400E]">
                          <Clock size={12} />
                          Awaiting Payment
                        </span>
                      )}
                      {activeItem.status === "payment_failed" && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEE2E2] border border-[#FECACA] px-2.5 py-0.5 text-xs font-bold text-[#991B1B]">
                          <AlertCircle size={12} />
                          Payment Failed
                        </span>
                      )}
                      {activeItem.status === "payment_error" && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FFEDD5] border border-[#FED7AA] px-2.5 py-0.5 text-xs font-bold text-[#9A3412]">
                          <AlertTriangle size={12} />
                          Payment Error
                        </span>
                      )}
                      {activeItem.status === "verification_pending" && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E0E7FF] border border-[#C7D2FE] px-2.5 py-0.5 text-xs font-bold text-[#3730A3]">
                          <RefreshCw size={12} />
                          Verification Pending
                        </span>
                      )}
                      {activeItem.status === "captured_order_pending" && (
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#D1FAE5] border border-[#A7F3D0] px-2.5 py-0.5 text-xs font-bold text-[#065F46]">
                          <CheckCircle2 size={12} />
                          Payment Received — Order Pending
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-[#555046] leading-relaxed">
                      {activeItem.statusDescription}
                    </p>
                  </div>

                  <div className="text-right shrink-0">
                    <span className="text-[10px] uppercase font-semibold text-[#7A7365] block">
                      Amount
                    </span>
                    <span className="text-lg font-black tabular-nums text-[#17332A]">
                      {formatPrice(activeItem.amount)}
                    </span>
                  </div>
                </div>

                {/* Identifier Details */}
                <div className="mt-3.5 pt-3 border-t border-[#F0EBE0] grid grid-cols-2 gap-2 text-[11px]">
                  {activeItem.orderNumber && (
                    <div>
                      <span className="text-[#7A7365]">Order Reference:</span>
                      <p className="font-mono font-bold text-[#17332A]">
                        #{activeItem.orderNumber}
                      </p>
                    </div>
                  )}
                  {activeItem.paymentId && (
                    <div>
                      <span className="text-[#7A7365]">Payment ID:</span>
                      <p className="font-mono text-[#17332A] truncate">
                        {activeItem.paymentId}
                      </p>
                    </div>
                  )}
                  {activeItem.razorpayOrderId && (
                    <div>
                      <span className="text-[#7A7365]">Razorpay Order:</span>
                      <p className="font-mono text-[#17332A] truncate">
                        {activeItem.razorpayOrderId}
                      </p>
                    </div>
                  )}
                  <div>
                    <span className="text-[#7A7365]">Attempted On:</span>
                    <p className="text-[#17332A] tabular-nums">
                      {new Date(activeItem.createdAt).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </p>
                  </div>
                </div>

                {/* Items Summary */}
                {activeItem.itemNames && activeItem.itemNames.length > 0 && (
                  <div className="mt-2.5 pt-2 border-t border-[#F0EBE0] text-[11px] text-[#555046]">
                    <span className="text-[#7A7365] font-medium">Cart items: </span>
                    <span>{activeItem.itemNames.join(", ")}</span>
                  </div>
                )}
              </div>

              {/* Feedback Notices */}
              {actionNotice && (
                <div className="rounded-lg bg-[#F5EDE0] border border-[#DED7C2] px-3 py-2 text-xs font-medium text-[#7A4B10] flex items-center gap-2">
                  <Clock size={14} className="shrink-0" />
                  <span>{actionNotice}</span>
                </div>
              )}
              {actionError && (
                <div className="rounded-lg bg-[#FEE2E2] border border-[#FECACA] px-3 py-2 text-xs font-medium text-[#991B1B] flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{actionError}</span>
                </div>
              )}

              {/* Action Buttons */}
              <div className="space-y-2 pt-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  {/* Verify Payment Button */}
                  <button
                    type="button"
                    className="btn-pill btn-pill-dark text-xs py-2 px-4 flex-1 min-w-[140px]"
                    disabled={isVerifying || isRetrying}
                    onClick={() => void handleVerifyPayment(activeItem)}
                  >
                    {isVerifying ? (
                      <>
                        <Loader2 size={13} className="admin-spin shrink-0" aria-hidden="true" />
                        <span>Verifying with Razorpay…</span>
                      </>
                    ) : (
                      <>
                        <RefreshCw size={13} className="shrink-0" aria-hidden="true" />
                        <span>Verify Payment</span>
                      </>
                    )}
                  </button>

                  {/* Retry Payment: only when confirmed as failed */}
                  {isFailed && (
                    <button
                      type="button"
                      className="btn-pill bg-[#B7741A] text-white hover:bg-[#965E12] text-xs py-2 px-4 flex-1 min-w-[140px]"
                      disabled={isVerifying || isRetrying}
                      onClick={() => void handleRetryPayment(activeItem)}
                    >
                      {isRetrying ? (
                        <>
                          <Loader2 size={13} className="admin-spin shrink-0" aria-hidden="true" />
                          <span>Preparing Checkout…</span>
                        </>
                      ) : (
                        <>
                          <RotateCcw size={13} className="shrink-0" aria-hidden="true" />
                          <span>Retry Payment</span>
                        </>
                      )}
                    </button>
                  )}

                  {/* Check Again Button (for errors or pending) */}
                  {(isError || isCapturedPending) && (
                    <button
                      type="button"
                      className="btn-pill btn-pill-outline text-xs py-2 px-3.5"
                      disabled={isVerifying || isRetrying}
                      onClick={() => void handleVerifyPayment(activeItem)}
                    >
                      <span>Check Again</span>
                    </button>
                  )}

                  {/* Later / Close Button */}
                  <button
                    type="button"
                    className="btn-pill btn-pill-outline text-xs py-2 px-3.5 ml-auto"
                    disabled={isVerifying || isRetrying}
                    onClick={handleClose}
                  >
                    Later
                  </button>
                </div>
                <p className="text-[10px] text-[#7A7365] text-center">
                  Closing this notice leaves your order and pending payments safely saved in your account.
                </p>
              </div>

              {/* Payment Activity Section (Collapsible) */}
              <div className="pt-2 border-t border-[#DED7C2]">
                <button
                  type="button"
                  className="flex w-full items-center justify-between text-xs font-bold text-[#17332A] py-1.5 hover:text-[#B7741A] transition-colors"
                  aria-expanded={activityExpanded}
                  onClick={() => setActivityExpanded((prev) => !prev)}
                >
                  <span className="flex items-center gap-1.5">
                    <History size={14} />
                    <span>Payment Activity</span>
                    <span className="text-[11px] font-normal text-[#7A7365]">
                      ({relatedPayments.length} attempt{relatedPayments.length === 1 ? "" : "s"})
                    </span>
                  </span>
                  {activityExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                </button>

                {activityExpanded && (
                  <div className="mt-2 space-y-2 rounded-lg border border-[#EAE2D0] bg-[#F5EFE1] p-2.5">
                    {relatedPayments.length === 0 ? (
                      <p className="text-[11px] text-[#7A7365] italic">
                        No prior gateway attempts logged for this transaction yet.
                      </p>
                    ) : (
                      relatedPayments.map((pay) => (
                        <div
                          key={pay.id}
                          className="rounded-md bg-white p-2 border border-[#EAE2D0] text-[11px] space-y-1"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-mono font-bold text-[#17332A]">
                              {pay.paymentId || pay.id}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                pay.status === "Success"
                                  ? "bg-green-100 text-green-800"
                                  : pay.status === "Failed"
                                  ? "bg-red-100 text-red-800"
                                  : "bg-amber-100 text-amber-800"
                              }`}
                            >
                              {pay.status}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-[#7A7365]">
                            <span className="tabular-nums">
                              {new Date(pay.createdAt).toLocaleTimeString("en-IN", {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                            <span className="tabular-nums font-semibold text-[#17332A]">
                              {formatPrice(pay.amount)}
                            </span>
                          </div>
                          {pay.failureReason && (
                            <p className="text-[10px] text-red-600 truncate">
                              Reason: {pay.failureReason}
                            </p>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
