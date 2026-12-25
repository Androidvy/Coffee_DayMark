import React, { useEffect, useMemo, useState } from "react";
import type { OrderActivityEvent, StoredOrderRecord } from "../../shared/shippingTypes";
import { subscribeOrderActivity } from "../services/firebaseStore";
import {
  formatIstDate,
  formatIstDay,
  formatIstTime,
  NOT_AVAILABLE,
  parseTimestampMs,
} from "../utils/dateTime";

interface OrderActivityTimelineProps {
  order: StoredOrderRecord;
  isAdminView?: boolean;
}

const SOURCE_LABELS: Record<string, string> = {
  checkout_client: "Checkout",
  server_api: "Server API",
  razorpay_webhook: "Razorpay Webhook",
  razorpay_verify: "Razorpay Verify",
  razorpay_status_check: "Status Check",
  admin_panel: "Admin Panel",
  cod_order: "COD Order",
};

const ACTOR_LABELS: Record<string, string> = {
  customer: "Customer",
  system: "System",
  gateway: "Razorpay",
  admin: "Admin",
};

function getDotColor(eventType: OrderActivityEvent["eventType"]): string {
  switch (eventType) {
    case "payment_captured":
    case "order_confirmed":
    case "order_delivered":
    case "refund_processed":
      return "bg-[#1e6a4a]";
    case "payment_failed":
    case "order_cancelled":
    case "refund_failed":
    case "duplicate_payment_detected":
      return "bg-[#b43c32]";
    case "payment_expired":
    case "payment_cancelled":
    case "refund_requested":
      return "bg-[#b7741a]";
    case "order_processing":
    case "order_shipped":
    case "order_out_for_delivery":
    case "payment_authorized":
    case "payment_retry":
      return "bg-[#244e86]";
    default:
      return "bg-[#17332a]/60";
  }
}

/**
 * Fallback milestone synthesis for historical orders recorded before the
 * `orders/{orderId}/activity` subcollection was introduced. Uses only real
 * stored timestamps — never fabricates missing times.
 */
function buildMilestoneFallbackEvents(order: StoredOrderRecord): OrderActivityEvent[] {
  const rows: OrderActivityEvent[] = [];
  const push = (
    eventType: OrderActivityEvent["eventType"],
    label: string,
    ts: string | undefined,
    actor: OrderActivityEvent["actor"],
    source: OrderActivityEvent["source"],
  ) => {
    if (!ts || parseTimestampMs(ts) === null) return;
    rows.push({
      id: `milestone_${eventType}`,
      orderId: order.id || order.orderNumber,
      eventType,
      label,
      actor,
      source,
      occurredAt: ts,
    });
  };

  push("checkout_started", "Checkout started", order.checkoutStartedAt, "customer", "server_api");
  push("order_created", `Order ${order.orderNumber} created`, order.createdAt, "system", order.paymentMethod === "cod" ? "cod_order" : "server_api");
  push("payment_initiated", "Razorpay payment initiated", order.paymentInitiatedAt, "customer", "server_api");
  push("payment_retry", "Payment retry initiated", order.paymentRetriedAt, "customer", "server_api");
  push("payment_authorized", "Payment authorized", order.paymentAuthorizedAt, "gateway", "razorpay_verify");
  push("payment_captured", "Payment captured", order.paymentCapturedAt, "gateway", "razorpay_verify");
  push("payment_failed", "Payment failed", order.paymentFailedAt, "gateway", "razorpay_verify");
  push("payment_cancelled", "Payment cancelled", order.paymentCancelledAt, "customer", "checkout_client");
  push("payment_expired", "Payment attempt expired", order.paymentExpiredAt, "system", "razorpay_status_check");
  push("order_confirmed", "Order confirmed", order.confirmedAt, "system", order.paymentMethod === "cod" ? "cod_order" : "server_api");
  push("order_processing", "Order roasted & packed (processing)", order.processingAt, "admin", "admin_panel");
  push("order_shipped", "Order shipped", order.shippedAt, "admin", "admin_panel");
  push("order_delivered", "Order delivered", order.deliveredAt, "admin", "admin_panel");
  push("order_cancelled", "Order cancelled", order.cancelledAt, "system", "server_api");
  push("refund_requested", "Refund requested", order.refundRequestedAt, "admin", "admin_panel");
  push("refund_processed", "Refund processed", order.refundProcessedAt || order.refundedAt, "gateway", "razorpay_webhook");

  return rows;
}

export const OrderActivityTimeline: React.FC<OrderActivityTimelineProps> = ({
  order,
  isAdminView = false,
}) => {
  const [liveEvents, setLiveEvents] = useState<OrderActivityEvent[]>([]);
  const [loading, setLoading] = useState<boolean>(Boolean(order.id));
  const [error, setError] = useState<string>("");

  useEffect(() => {
    if (!order.id) {
      setLiveEvents([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    const unsub = subscribeOrderActivity(
      order.id,
      (events) => {
        setLiveEvents(events);
        setLoading(false);
      },
      () => {
        setLoading(false);
        // Fallback milestones handle display when activity subcollection is empty or uninitialized
      },
    );
    return () => unsub();
  }, [order.id]);

  const timelineEvents = useMemo(() => {
    const seenTypes = new Set(liveEvents.map((e) => e.eventType));
    const fallback = buildMilestoneFallbackEvents(order).filter(
      (ev) => !seenTypes.has(ev.eventType),
    );
    const merged = [...liveEvents, ...fallback];
    merged.sort((a, b) => {
      const ams = parseTimestampMs(a.occurredAt) ?? Number.MAX_SAFE_INTEGER;
      const bms = parseTimestampMs(b.occurredAt) ?? Number.MAX_SAFE_INTEGER;
      if (ams !== bms) return ams - bms;
      return a.id.localeCompare(b.id);
    });
    return merged;
  }, [liveEvents, order]);

  return (
    <div className="rounded-lg border border-[#17332a]/12 bg-[#fbf8f2] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#17332a]/10 pb-2.5">
        <div>
          <h4 className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#17332a]/70">
            Order Activity Timeline
          </h4>
          <p className="text-[11px] text-[#555046]">
            Exact timestamps in Asia/Kolkata (IST) · seconds precision
          </p>
        </div>
        <span className="text-[11px] font-medium text-[#555046]">
          {loading ? "Loading..." : `${timelineEvents.length} event${timelineEvents.length === 1 ? "" : "s"}`}
        </span>
      </div>

      {error && (
        <p className="mb-2 text-[11px] text-[#b43c32]">{error}</p>
      )}

      {timelineEvents.length === 0 ? (
        <p className="py-2 text-xs text-[#555046]">{NOT_AVAILABLE}</p>
      ) : (
        <ol className="relative space-y-3 border-l border-[#17332a]/15 pl-4">
          {timelineEvents.map((ev) => {
            const hasTime = parseTimestampMs(ev.occurredAt) !== null;
            const hasGateway = Boolean(ev.gatewayEventAt && parseTimestampMs(ev.gatewayEventAt) !== null);
            const hasWebhook = Boolean(ev.webhookReceivedAt && parseTimestampMs(ev.webhookReceivedAt) !== null);

            return (
              <li key={ev.id} className="relative">
                <span
                  aria-hidden="true"
                  className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-[#fbf8f2] ${getDotColor(ev.eventType)}`}
                />
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <p className="text-[13px] font-semibold text-[#17332a]">{ev.label}</p>
                  <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-[#555046]">
                    {ACTOR_LABELS[ev.actor] || ev.actor} · {SOURCE_LABELS[ev.source] || ev.source}
                  </span>
                </div>

                <p className="mt-0.5 font-mono text-[11px] text-[#3f3b34]">
                  {hasTime ? (
                    <>
                      {formatIstDate(ev.occurredAt)} · {formatIstDay(ev.occurredAt)} ·{" "}
                      <span className="font-semibold text-[#17332a]">{formatIstTime(ev.occurredAt)}</span> IST
                    </>
                  ) : (
                    NOT_AVAILABLE
                  )}
                </p>

                {isAdminView && (hasGateway || hasWebhook) && (
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[10.5px] text-[#555046]">
                    {hasGateway && (
                      <span>
                        Gateway time:{" "}
                        <span className="font-mono text-[#17332a]">
                          {formatIstDate(ev.gatewayEventAt)}, {formatIstTime(ev.gatewayEventAt)} IST
                        </span>
                      </span>
                    )}
                    {hasWebhook && (
                      <span>
                        Webhook received:{" "}
                        <span className="font-mono text-[#17332a]">
                          {formatIstDate(ev.webhookReceivedAt)}, {formatIstTime(ev.webhookReceivedAt)} IST
                        </span>
                      </span>
                    )}
                  </div>
                )}

                {isAdminView && (ev.paymentId || ev.razorpayOrderId || ev.refundId || ev.webhookEventId) && (
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px] text-[#555046]">
                    {ev.paymentId && <span>Payment: {ev.paymentId}</span>}
                    {ev.razorpayOrderId && <span>RZP Order: {ev.razorpayOrderId}</span>}
                    {ev.refundId && <span>Refund: {ev.refundId}</span>}
                    {ev.webhookEventId && <span>Event: {ev.webhookEventId}</span>}
                  </div>
                )}

                {ev.note && (
                  <p className="mt-0.5 text-[11px] text-[#555046]">{ev.note}</p>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
};
