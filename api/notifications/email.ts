import {
  applyCors,
  fetchWithTimeoutAndRetry,
  readJsonBody,
  sanitizeFailureReason,
  sendJson,
  verifyFirebaseCaller,
  type ApiRequest,
  type ApiResponse,
} from "../_razorpayHelpers.js";

const ADMIN_BOOTSTRAP_EMAIL = "sivaprakashpalraj@gmail.com";
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{2,128}$/;

const ALLOWED_TYPES = new Set([
  "order_confirmation",
  "payment_pending",
  "payment_failed",
  "refund_update",
]);

function escapeHtml(text: string): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildEmailContent(params: {
  type: string;
  orderNumber: string;
  amount: number;
  paymentId: string;
  refundId: string;
  reason: string;
}): { subject: string; html: string } {
  const safeOrderNo = escapeHtml(params.orderNumber || "Order");
  const safePayId = escapeHtml(params.paymentId || "");
  const safeRefundId = escapeHtml(params.refundId || "");
  const safeReason = escapeHtml(params.reason || "");
  const amtText =
    Number.isFinite(params.amount) && params.amount > 0
      ? `₹${params.amount.toLocaleString("en-IN")}`
      : "";

  switch (params.type) {
    case "order_confirmation":
      return {
        subject: `DAYMARK Order Confirmed (${params.orderNumber || "Order"})`,
        html: `<div style="font-family:Georgia,serif;color:#14281d;max-width:560px;margin:0 auto;padding:24px;">
          <h2 style="margin:0 0 8px;">Order Confirmed — ${safeOrderNo}</h2>
          <p style="font-family:sans-serif;font-size:14px;line-height:1.6;">Thank you for ordering with DAYMARK Specialty Coffee.${amtText ? ` We verified your payment of <strong>${amtText}</strong>.` : ""}${safePayId ? ` (Payment ID: <code>${safePayId}</code>)` : ""}</p>
          <p style="font-family:sans-serif;font-size:13px;color:#555;">We roast Monday–Thursday and will send dispatch details once your coffee is on its way.</p>
        </div>`,
      };
    case "refund_update":
      return {
        subject: `DAYMARK Refund Update (${params.orderNumber || params.refundId || "Payment"})`,
        html: `<div style="font-family:sans-serif;color:#14281d;max-width:560px;margin:0 auto;padding:24px;">
          <h2 style="margin:0 0 8px;">${safeRefundId ? "Refund Submitted" : "Refund Queued"} — ${safeOrderNo}</h2>
          <p style="font-size:14px;line-height:1.6;">${safeRefundId ? `A refund${amtText ? ` of <strong>${amtText}</strong>` : ""} (Refund ID: <code>${safeRefundId}</code>) has been submitted to Razorpay.` : `We received your payment${amtText ? ` of <strong>${amtText}</strong>` : ""} and queued a refund. Please do not pay again.`}</p>
          ${safeReason ? `<p style="font-size:13px;color:#555;">Reason: ${safeReason}</p>` : ""}
          <p style="font-size:13px;color:#555;">Need help? Reply to support@daymarkcoffee.in with your reference ID.</p>
        </div>`,
      };
    case "payment_failed":
      return {
        subject: `Payment could not be completed (${params.orderNumber || "DAYMARK"})`,
        html: `<div style="font-family:sans-serif;color:#14281d;max-width:560px;margin:0 auto;padding:24px;">
          <h2 style="margin:0 0 8px;">Payment Failed — ${safeOrderNo}</h2>
          <p style="font-size:14px;line-height:1.6;">Your payment attempt was not completed. No stock was deducted and your order was not confirmed.</p>
          ${safeReason ? `<p style="font-size:13px;color:#555;">Details: ${safeReason}</p>` : ""}
        </div>`,
      };
    default:
      return {
        subject: `DAYMARK Payment Received — Confirming ${params.orderNumber || "Your Order"}`,
        html: `<div style="font-family:sans-serif;color:#14281d;max-width:560px;margin:0 auto;padding:24px;">
          <h2 style="margin:0 0 8px;">Confirming Your Order — ${safeOrderNo}</h2>
          <p style="font-size:14px;line-height:1.6;">We are verifying your payment${safePayId ? ` (<code>${safePayId}</code>)` : ""}. Please do not pay again.</p>
        </div>`,
      };
  }
}

function getConfiguredAdmins(): Set<string> {
  const extra = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return new Set([ADMIN_BOOTSTRAP_EMAIL, ...extra]);
}

// Bounded in-memory dedupe per warm serverless instance (Firestore /emailOutbox provides persistent dedupe)
const sentDedupeKeys = new Map<string, number>();
const MAX_KEYS = 1000;

function checkAndMarkSent(key: string): boolean {
  if (sentDedupeKeys.has(key)) return true;
  if (sentDedupeKeys.size >= MAX_KEYS) {
    const oldest = sentDedupeKeys.keys().next().value;
    if (oldest) sentDedupeKeys.delete(oldest);
  }
  sentDedupeKeys.set(key, Date.now());
  return false;
}

/**
 * Free-tier transactional email dispatcher (Vercel Hobby compatible).
 * Supports Brevo Free (300/day, no card) and Resend Free (100/day, no card).
 * If no provider key is configured, returns status "queued_no_provider" so the
 * Firestore /emailOutbox queue retains every notification safely at ₹0.
 */
export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (applyCors(req, res)) return;
  if ((req.method || "").toUpperCase() !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }

  let caller;
  try {
    caller = await verifyFirebaseCaller(req);
  } catch (err) {
    sendJson(res, 401, {
      error: err instanceof Error ? err.message : "Authentication required.",
    });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid JSON body." });
    return;
  }

  const dedupeKey = typeof body.dedupeKey === "string" ? body.dedupeKey.trim() : "";
  const type = typeof body.type === "string" ? body.type.trim() : "";
  const to = typeof body.to === "string" ? body.to.trim().slice(0, 160) : "";
  const orderNumber = typeof body.orderNumber === "string" ? body.orderNumber.trim().slice(0, 32) : "";
  const paymentId = typeof body.paymentId === "string" ? body.paymentId.trim().slice(0, 64) : "";
  const refundId = typeof body.refundId === "string" ? body.refundId.trim().slice(0, 64) : "";
  const reason = sanitizeFailureReason(body.reason || "");
  const amount = Number(body.amount) || 0;

  if (!SAFE_ID_RE.test(dedupeKey) || !ALLOWED_TYPES.has(type) || !to.includes("@")) {
    sendJson(res, 400, { error: "Invalid notification payload." });
    return;
  }

  // Prevent abuse as an open relay: customers may only email their own verified address
  const isAdmin = getConfiguredAdmins().has(caller.email.toLowerCase());
  if (!isAdmin && to.toLowerCase() !== caller.email.toLowerCase()) {
    sendJson(res, 403, { error: "Customers can only send notifications to their own verified email." });
    return;
  }

  if (checkAndMarkSent(dedupeKey)) {
    sendJson(res, 200, {
      status: "sent",
      duplicate: true,
      provider: "dedupe_cache",
      dedupeKey,
    });
    return;
  }

  const brevoKey = (process.env.BREVO_API_KEY || "").trim();
  const resendKey = (process.env.RESEND_API_KEY || "").trim();
  const emailFrom = (process.env.EMAIL_FROM || "").trim();

  if ((!brevoKey && !resendKey) || !emailFrom) {
    // Do NOT lock in-memory dedupe when no provider is configured, so retries work once configured
    sentDedupeKeys.delete(dedupeKey);
    sendJson(res, 200, {
      status: "queued_no_provider",
      duplicate: false,
      provider: "none",
      dedupeKey,
      message:
        "No free email API key configured yet (BREVO_API_KEY or RESEND_API_KEY + EMAIL_FROM). Notification retained in Firestore /emailOutbox.",
    });
    return;
  }

  const { subject, html } = buildEmailContent({
    type,
    orderNumber,
    amount,
    paymentId,
    refundId,
    reason,
  });

  try {
    if (brevoKey) {
      // Brevo Free Tier: 300 emails/day, ₹0 forever, no credit card
      const fromMatch = emailFrom.match(/^(.*?)<([^>]+)>$/);
      const sender = fromMatch
        ? { name: fromMatch[1].trim() || "DAYMARK Coffee", email: fromMatch[2].trim() }
        : { name: "DAYMARK Coffee", email: emailFrom };

      const resp = await fetchWithTimeoutAndRetry(
        "https://api.brevo.com/v3/smtp/email",
        {
          method: "POST",
          headers: {
            "api-key": brevoKey,
            "Content-Type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify({
            sender,
            to: [{ email: to }],
            subject,
            htmlContent: html,
          }),
        },
        { timeoutMs: 10_000, retries: 1 }
      );
      const data = (await resp.json().catch(() => ({}))) as { messageId?: string; message?: string };
      if (resp.ok) {
        sendJson(res, 200, {
          status: "sent",
          duplicate: false,
          provider: "brevo_free",
          providerMessageId: String(data.messageId || "").slice(0, 128),
          subject,
          dedupeKey,
        });
        return;
      }
      sentDedupeKeys.delete(dedupeKey);
      sendJson(res, 502, {
        status: "failed",
        provider: "brevo_free",
        error: sanitizeFailureReason(data.message || `Brevo HTTP ${resp.status}`),
        subject,
        dedupeKey,
      });
      return;
    }

    // Resend Free Tier: 100 emails/day (3,000/month), ₹0 forever, no credit card
    const resp = await fetchWithTimeoutAndRetry(
      "https://api.resend.com/emails",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: emailFrom,
          to: [to],
          subject,
          html,
        }),
      },
      { timeoutMs: 10_000, retries: 1 }
    );
    const data = (await resp.json().catch(() => ({}))) as { id?: string; message?: string };
    if (resp.ok) {
      sendJson(res, 200, {
        status: "sent",
        duplicate: false,
        provider: "resend_free",
        providerMessageId: String(data.id || "").slice(0, 128),
        subject,
        dedupeKey,
      });
      return;
    }
    sentDedupeKeys.delete(dedupeKey);
    sendJson(res, 502, {
      status: "failed",
      provider: "resend_free",
      error: sanitizeFailureReason(data.message || `Resend HTTP ${resp.status}`),
      subject,
      dedupeKey,
    });
  } catch {
    sentDedupeKeys.delete(dedupeKey);
    sendJson(res, 502, {
      status: "failed",
      error: "Unable to reach email provider right now. Notification retained in queue.",
      subject,
      dedupeKey,
    });
  }
}
