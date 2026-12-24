import {
  applyCors,
  buildRazorpayAuthHeader,
  fetchWithTimeoutAndRetry,
  getRazorpayConfig,
  readJsonBody,
  sanitizeFailureReason,
  sendJson,
  verifyFirebaseCaller,
  type ApiRequest,
  type ApiResponse,
} from "../_razorpayHelpers.js";
import { FieldValue } from "firebase-admin/firestore";
import { getFirebaseAdminDb } from "../_firebaseAdmin.js";
import {
  buildDeterministicActivityId,
  recordOrderActivity,
  setImmutableMilestone,
} from "../_activityLog.js";

const ADMIN_BOOTSTRAP_EMAIL = "sivaprakashpalraj@gmail.com";
const RZP_PAYMENT_ID_RE = /^pay_[A-Za-z0-9]{6,40}$/;

/**
 * Admin-only Razorpay refund endpoint (Vercel serverless route).
 * Verifies the Firebase ID token and restricts access to configured store admin(s)
 * before issuing a refund request to Razorpay's official REST API.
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

  let caller;
  try {
    caller = await verifyFirebaseCaller(req);
  } catch (err) {
    sendJson(res, 401, {
      error: err instanceof Error ? err.message : "Authentication failed.",
    });
    return;
  }

  const extraAdminEmails = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const allowedAdmins = new Set([ADMIN_BOOTSTRAP_EMAIL, ...extraAdminEmails]);
  if (!allowedAdmins.has(caller.email.toLowerCase())) {
    sendJson(res, 403, { error: "Administrator privileges are required to issue refunds." });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid JSON body." });
    return;
  }

  const paymentId = typeof body.paymentId === "string" ? body.paymentId.trim() : "";
  const orderId =
    typeof body.orderId === "string" ? body.orderId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) : "";
  const reason = sanitizeFailureReason(body.reason || "Order could not be fulfilled");
  const amountInRupees = body.amountInRupees !== undefined ? Number(body.amountInRupees) : undefined;

  if (!RZP_PAYMENT_ID_RE.test(paymentId)) {
    sendJson(res, 400, { error: "Provide a valid Razorpay Payment ID (pay_...)." });
    return;
  }

  const authHeader = buildRazorpayAuthHeader(config.keyId, config.keySecret);

  // Guard against duplicate or over-refunds using Razorpay's authoritative refund balance
  let existingRefundPaise = 0;
  let capturedPaise = 0;
  try {
    const [payResp, refundsResp] = await Promise.all([
      fetchWithTimeoutAndRetry(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`,
        { method: "GET", headers: { Authorization: authHeader } },
        { timeoutMs: 10_000, retries: 1 }
      ),
      fetchWithTimeoutAndRetry(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refunds`,
        { method: "GET", headers: { Authorization: authHeader } },
        { timeoutMs: 10_000, retries: 1 }
      ),
    ]);

    if (payResp.ok) {
      const payData = (await payResp.json().catch(() => ({}))) as {
        status?: string;
        amount?: number;
        amount_refunded?: number;
      };
      const payStatus = String(payData.status || "").toLowerCase();
      capturedPaise = typeof payData.amount === "number" ? Math.max(0, Math.round(payData.amount)) : 0;
      existingRefundPaise =
        typeof payData.amount_refunded === "number"
          ? Math.max(0, Math.round(payData.amount_refunded))
          : 0;

      if (payStatus !== "captured" && payStatus !== "refunded") {
        sendJson(res, 400, {
          error: `Only captured payments can be refunded (current Razorpay status: "${payStatus || "unknown"}").`,
        });
        return;
      }
    }

    if (refundsResp.ok) {
      const refundsData = (await refundsResp.json().catch(() => ({}))) as {
        items?: Array<{ id?: string; amount?: number; status?: string }>;
      };
      const items = Array.isArray(refundsData.items) ? refundsData.items : [];
      const activeRefunds = items.filter((r) => r.status !== "failed");
      const summedRefundPaise = activeRefunds.reduce(
        (sum, r) => sum + (typeof r.amount === "number" ? Math.max(0, Math.round(r.amount)) : 0),
        0
      );
      existingRefundPaise = Math.max(existingRefundPaise, summedRefundPaise);

      // If payment is already fully refunded, return the existing refund safely instead of double-refunding
      if (capturedPaise > 0 && existingRefundPaise >= capturedPaise && activeRefunds.length > 0) {
        const latest = activeRefunds[0];
        sendJson(res, 200, {
          refundId: latest.id || "",
          status: latest.status === "processed" ? "processed" : "pending",
          amountInRupees: Math.round((latest.amount || existingRefundPaise)) / 100,
          mode: config.mode,
          reason,
          duplicatePrevented: true,
        });
        return;
      }
    }
  } catch {
    sendJson(res, 502, {
      error: "Could not verify existing refund balance with Razorpay. Please retry before issuing a refund.",
    });
    return;
  }

  const remainingPaise = capturedPaise > 0 ? Math.max(0, capturedPaise - existingRefundPaise) : 0;

  const rzpPayload: Record<string, unknown> = {
    notes: {
      orderId,
      reason,
      initiatedBy: caller.email.slice(0, 120),
    },
  };
  if (amountInRupees !== undefined && Number.isFinite(amountInRupees) && amountInRupees > 0) {
    if (amountInRupees > 550_000) {
      sendJson(res, 400, { error: "Refund amount exceeds maximum allowed limit." });
      return;
    }
    const requestedPaise = Math.round(amountInRupees * 100);
    if (capturedPaise > 0 && requestedPaise > remainingPaise) {
      sendJson(res, 400, {
        error: `Requested refund (₹${amountInRupees.toLocaleString("en-IN")}) exceeds remaining refundable balance (₹${(remainingPaise / 100).toLocaleString("en-IN")}).`,
      });
      return;
    }
    rzpPayload.amount = requestedPaise;
  } else if (capturedPaise > 0 && remainingPaise > 0) {
    rzpPayload.amount = remainingPaise;
  }

  try {
    const resp = await fetchWithTimeoutAndRetry(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`,
      {
        method: "POST",
        headers: {
          Authorization: buildRazorpayAuthHeader(config.keyId, config.keySecret),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(rzpPayload),
      },
      { timeoutMs: 15_000, retries: 0 }
    );

    const data = (await resp.json().catch(() => ({}))) as {
      id?: string;
      amount?: number;
      status?: string;
      error?: { description?: string };
    };

    if (!resp.ok || !data.id) {
      sendJson(res, resp.status >= 400 && resp.status < 500 ? 400 : 502, {
        error: data.error?.description || "Razorpay rejected the refund request.",
      });
      return;
    }

    const refundStatus = data.status === "processed" ? "processed" : "pending";
    const resolvedRefundAmount =
      typeof data.amount === "number" ? Math.round(data.amount) / 100 : amountInRupees ?? 0;

    if (orderId) {
      const adminDb = getFirebaseAdminDb();
      if (adminDb) {
        try {
          const orderRef = adminDb.collection("orders").doc(orderId);
          const orderSnap = await orderRef.get();
          if (orderSnap.exists) {
            const existing = (orderSnap.data() || {}) as Record<string, unknown>;
            const patch: Record<string, unknown> = {
              statusUpdatedAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            };
            setImmutableMilestone(patch, existing, "refundRequestedAt", FieldValue.serverTimestamp());
            if (refundStatus === "processed") {
              setImmutableMilestone(patch, existing, "refundProcessedAt", FieldValue.serverTimestamp());
            }
            await orderRef.update(patch);
          }
          await recordOrderActivity(adminDb, {
            orderId,
            eventId: buildDeterministicActivityId("refund_requested", data.id),
            eventType: "refund_requested",
            label: `Refund requested (${data.id})`,
            actor: "admin",
            actorEmail: caller.email,
            source: "server_api",
            paymentId,
            refundId: data.id,
            note: reason,
            nextStatus: refundStatus === "processed" ? "Refunded" : "Refund Pending",
          });
          if (refundStatus === "processed") {
            await recordOrderActivity(adminDb, {
              orderId,
              eventId: buildDeterministicActivityId("refund_processed", data.id),
              eventType: "refund_processed",
              label: `Refund processed (${data.id})`,
              actor: "gateway",
              source: "server_api",
              paymentId,
              refundId: data.id,
              nextStatus: "Refunded",
            });
          }
        } catch {
          /* non-fatal audit write */
        }
      }
    }

    sendJson(res, 200, {
      refundId: data.id,
      status: refundStatus,
      amountInRupees: resolvedRefundAmount,
      mode: config.mode,
      reason,
      duplicatePrevented: false,
    });
  } catch {
    sendJson(res, 502, {
      error: "Unable to reach Razorpay servers to process the refund right now.",
    });
  }
}
