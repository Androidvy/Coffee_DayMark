import crypto from "node:crypto";
import {
  applyCors,
  buildRazorpayAuthHeader,
  extractSafeRazorpayPaymentDetails,
  fetchWithTimeoutAndRetry,
  getRazorpayConfig,
  getRequestHeader,
  readJsonBody,
  sanitizeFailureReason,
  sendJson,
  verifyFirebaseCaller,
  type ApiRequest,
  type ApiResponse,
  type RazorpayPaymentDetailInput,
} from "../_razorpayHelpers.js";
import { getFirebaseAdminDb } from "../_firebaseAdmin.js";
import { processVerifiedWebhookWithAdmin } from "../_webhookProcessor.js";

const ADMIN_BOOTSTRAP_EMAIL = "sivaprakashpalraj@gmail.com";
const RZP_ORDER_ID_RE = /^order_[A-Za-z0-9]{6,40}$/;
const RZP_PAYMENT_ID_RE = /^pay_[A-Za-z0-9]{6,40}$/;

function isAuthorizedCron(req: ApiRequest): boolean {
  const secret = (process.env.CRON_SECRET || "").trim();
  const auth = getRequestHeader(req, "authorization");
  if (!secret || !auth.startsWith("Bearer ")) return false;
  const candidate = auth.slice(7).trim();
  const a = Buffer.from(candidate);
  const b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

interface ReconcileItemInput {
  orderId?: string;
  paymentId?: string;
  razorpayOrderId?: string;
}

interface RazorpayPaymentResp extends RazorpayPaymentDetailInput {
  id?: string;
  order_id?: string;
  amount?: number;
  currency?: string;
  status?: string;
  created_at?: number;
  notes?: Record<string, unknown>;
  error_description?: string;
  error_reason?: string;
  error_code?: string;
}

/**
 * Batch reconciliation route for Vercel Cron or Admin Dashboard "Run Reconciliation Now".
 * Queries Razorpay API for up to 20 pending orders/payments, persists verified outcomes
 * atomically on the server via Admin SDK, and returns normalized verified statuses.
 */
export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (applyCors(req, res)) return;
  if ((req.method || "").toUpperCase() !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }

  const config = getRazorpayConfig();
  if (!config.configured) {
    sendJson(res, 503, { error: "Razorpay API keys are not configured on the server." });
    return;
  }

  if (!isAuthorizedCron(req)) {
    let caller;
    try {
      caller = await verifyFirebaseCaller(req);
    } catch (err) {
      sendJson(res, 401, {
        error: err instanceof Error ? err.message : "Authentication required.",
      });
      return;
    }
    const extraAdmins = (process.env.ADMIN_EMAILS || "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    if (!new Set([ADMIN_BOOTSTRAP_EMAIL, ...extraAdmins]).has(caller.email.toLowerCase())) {
      sendJson(res, 403, { error: "Administrator privileges required." });
      return;
    }
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid request." });
    return;
  }

  const rawItems = Array.isArray(body.items) ? (body.items as ReconcileItemInput[]) : [];
  const items = rawItems.slice(0, 20);
  const authHeader = buildRazorpayAuthHeader(config.keyId, config.keySecret);
  const adminDb = getFirebaseAdminDb();

  const results = await Promise.all(
    items.map(async (item) => {
      const orderId = typeof item.orderId === "string" ? item.orderId.slice(0, 64) : "";
      const paymentId = typeof item.paymentId === "string" ? item.paymentId.trim() : "";
      const razorpayOrderId =
        typeof item.razorpayOrderId === "string" ? item.razorpayOrderId.trim() : "";

      try {
        let entity: RazorpayPaymentResp | null = null;
        if (RZP_ORDER_ID_RE.test(razorpayOrderId)) {
          const resp = await fetchWithTimeoutAndRetry(
            `https://api.razorpay.com/v1/orders/${encodeURIComponent(razorpayOrderId)}/payments`,
            { method: "GET", headers: { Authorization: authHeader } },
            { timeoutMs: 10_000, retries: 1 }
          );
          if (resp.ok) {
            const json = (await resp.json().catch(() => ({}))) as { items?: RazorpayPaymentResp[] };
            const list = Array.isArray(json.items) ? json.items : [];
            entity =
              list.find((it) => it.status === "captured") ||
              list.find((it) => it.status === "authorized") ||
              list[0] ||
              null;
          }
        } else if (RZP_PAYMENT_ID_RE.test(paymentId)) {
          const resp = await fetchWithTimeoutAndRetry(
            `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`,
            { method: "GET", headers: { Authorization: authHeader } },
            { timeoutMs: 10_000, retries: 1 }
          );
          if (resp.ok) {
            entity = (await resp.json().catch(() => null)) as RazorpayPaymentResp | null;
          }
        }

        if (!entity) {
          return {
            orderId,
            razorpayOrderId,
            paymentId,
            status: "Pending",
            rawGatewayStatus: "pending",
            verified: false,
            amountInRupees: 0,
          };
        }

        const rawStatus = String(entity.status || "pending").toLowerCase();
        const status =
          rawStatus === "captured" || rawStatus === "authorized"
            ? "Success"
            : rawStatus === "failed"
              ? "Failed"
              : "Pending";
        const details = extractSafeRazorpayPaymentDetails(entity);

        let serverOrderOutcome: string | undefined;
        let serverOrderId: string | undefined;
        if (
          adminDb &&
          entity.id &&
          (status === "Success" || status === "Failed") &&
          String(entity.currency || "INR").toUpperCase() === "INR"
        ) {
          try {
            const persisted = await processVerifiedWebhookWithAdmin(adminDb, {
              eventId: `reconcile_${entity.id}_${rawStatus}`,
              eventName:
                rawStatus === "captured"
                  ? "payment.captured"
                  : rawStatus === "authorized"
                    ? "payment.authorized"
                    : "payment.failed",
              paymentEntity: {
                ...(entity as unknown as Record<string, unknown>),
                notes: {
                  ...((entity.notes as Record<string, unknown>) || {}),
                  ...(orderId ? { orderId } : {}),
                },
              },
              razorpayOrderIdFallback: String(entity.order_id || razorpayOrderId),
              mode: config.mode,
              verificationSource: "razorpay_verified",
            });
            serverOrderOutcome = persisted.outcome;
            serverOrderId = persisted.orderId;
          } catch {
            /* non-fatal; client still receives status result */
          }
        }

        return {
          orderId: serverOrderId || orderId,
          razorpayOrderId: String(entity.order_id || razorpayOrderId),
          paymentId: String(entity.id || paymentId),
          status,
          rawGatewayStatus: rawStatus,
          verified: status === "Success",
          amountInRupees: typeof entity.amount === "number" ? Math.round(entity.amount) / 100 : 0,
          method: details.method,
          paymentMethodDetail: details.paymentMethodDetail,
          methodProvider: details.methodProvider,
          transactionRef: details.transactionRef,
          failureReason:
            status === "Failed"
              ? sanitizeFailureReason(
                  entity.error_description || entity.error_reason || "Payment failed at gateway."
                )
              : "",
          failureCode:
            status === "Failed" ? String(entity.error_code || "payment_failed").slice(0, 64) : "",
          serverOrderOutcome,
          serverOrderId,
          mode: config.mode,
        };
      } catch {
        return {
          orderId,
          razorpayOrderId,
          paymentId,
          status: "Pending",
          rawGatewayStatus: "pending",
          verified: false,
          amountInRupees: 0,
        };
      }
    })
  );

  sendJson(res, 200, {
    checked: results.length,
    mode: config.mode,
    results,
  });
}
