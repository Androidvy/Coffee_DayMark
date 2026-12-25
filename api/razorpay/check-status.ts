import {
  applyCors,
  buildRazorpayAuthHeader,
  extractSafeRazorpayPaymentDetails,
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
import { processVerifiedWebhookWithAdmin } from "../_webhookProcessor.js";
import {
  buildDeterministicActivityId,
  gatewayEpochToTimestamp,
  recordOrderActivity,
  setImmutableMilestone,
} from "../_activityLog.js";

const ORDER_ID_RE = /^order_[A-Za-z0-9]{6,40}$/;
const PAYMENT_ID_RE = /^pay_[A-Za-z0-9]{6,40}$/;
const ADMIN_BOOTSTRAP_EMAIL = "sivaprakashpalraj@gmail.com";

interface RazorpayPaymentEntity {
  id?: string;
  order_id?: string;
  amount?: number;
  currency?: string;
  status?: string;
  method?: string;
  email?: string;
  contact?: string;
  created_at?: number;
  vpa?: string;
  bank?: string;
  wallet?: string;
  card?: { type?: string; network?: string };
  upi?: { vpa?: string };
  acquirer_data?: {
    upi_transaction_id?: string;
    rrn?: string;
    bank_transaction_id?: string;
    auth_code?: string;
  };
  error_description?: string;
  error_reason?: string;
  error_code?: string;
  notes?: Record<string, unknown>;
}

/**
 * Queries Razorpay REST API directly using server-side credentials to check the
 * authoritative status of a pending or retried payment attempt.
 * Never returns or stores sensitive card/UPI details.
 */
export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (applyCors(req, res)) return;
  if ((req.method || "").toUpperCase() !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }

  const config = getRazorpayConfig();
  if (!config.configured) {
    sendJson(res, 503, {
      error: "Razorpay keys are not configured on the server.",
    });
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

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid request." });
    return;
  }

  const paymentId = typeof body.paymentId === "string" ? body.paymentId.trim() : "";
  const razorpayOrderId = typeof body.razorpayOrderId === "string" ? body.razorpayOrderId.trim() : "";
  const isBootstrapAdmin = caller.email.toLowerCase() === ADMIN_BOOTSTRAP_EMAIL;

  if (!PAYMENT_ID_RE.test(paymentId) && !ORDER_ID_RE.test(razorpayOrderId)) {
    sendJson(res, 400, { error: "Provide a valid Razorpay payment ID or order ID." });
    return;
  }

  const authHeader = buildRazorpayAuthHeader(config.keyId, config.keySecret);

  try {
    let selected: RazorpayPaymentEntity | null = null;

    if (PAYMENT_ID_RE.test(paymentId)) {
      const resp = await fetchWithTimeoutAndRetry(
        `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`,
        { method: "GET", headers: { Authorization: authHeader } },
        { timeoutMs: 12_000, retries: 2, retryDelaysMs: [500, 1200] }
      );
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as { error?: { description?: string } };
        sendJson(res, resp.status === 404 ? 404 : 502, {
          error:
            resp.status === 404
              ? `Razorpay REST API returned 404: Payment ID "${paymentId}" was not found in ${config.mode} mode.`
              : errBody.error?.description || "Could not retrieve payment from Razorpay.",
          code: resp.status === 404 ? "PAYMENT_NOT_FOUND" : "GATEWAY_ERROR",
          verifiedViaRestApi: true,
        });
        return;
      }
      selected = (await resp.json().catch(() => null)) as RazorpayPaymentEntity | null;
    } else {
      const resp = await fetchWithTimeoutAndRetry(
        `https://api.razorpay.com/v1/orders/${encodeURIComponent(razorpayOrderId)}/payments`,
        { method: "GET", headers: { Authorization: authHeader } },
        { timeoutMs: 12_000, retries: 2, retryDelaysMs: [500, 1200] }
      );
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as { error?: { description?: string } };
        sendJson(res, resp.status === 404 ? 404 : 502, {
          error: errBody.error?.description || "Could not retrieve payments for this Razorpay order.",
        });
        return;
      }
      const listData = (await resp.json().catch(() => ({}))) as { items?: RazorpayPaymentEntity[] };
      const items = Array.isArray(listData.items) ? listData.items : [];

      if (items.length === 0) {
        // Check order ownership before returning pending state
        const orderResp = await fetchWithTimeoutAndRetry(
          `https://api.razorpay.com/v1/orders/${encodeURIComponent(razorpayOrderId)}`,
          { method: "GET", headers: { Authorization: authHeader } },
          { timeoutMs: 12_000, retries: 1, retryDelaysMs: [500] }
        );
        const orderData = (await orderResp.json().catch(() => ({}))) as {
          notes?: Record<string, unknown>;
          amount?: number;
          status?: string;
          created_at?: number;
        };
        const noteUid = typeof orderData.notes?.userId === "string" ? orderData.notes.userId : "";
        if (noteUid && noteUid !== caller.uid && !isBootstrapAdmin) {
          sendJson(res, 403, { error: "You do not have permission to inspect this payment." });
          return;
        }
        const orderAgeMs =
          typeof orderData.created_at === "number" && Number.isFinite(orderData.created_at)
            ? Date.now() - orderData.created_at * 1000
            : 0;
        const isExpired = orderData.status !== "paid" && orderAgeMs >= 15 * 60 * 1000;
        if (isExpired) {
          const adminDb = getFirebaseAdminDb();
          if (adminDb) {
            try {
              const linkedSnap = await adminDb
                .collection("orders")
                .where("razorpayOrderId", "==", razorpayOrderId)
                .limit(1)
                .get();
              if (!linkedSnap.empty) {
                const orderDoc = linkedSnap.docs[0];
                const existing = (orderDoc.data() || {}) as Record<string, unknown>;
                const patch: Record<string, unknown> = {
                  updatedAt: FieldValue.serverTimestamp(),
                };
                setImmutableMilestone(patch, existing, "paymentExpiredAt", FieldValue.serverTimestamp());
                if ("paymentExpiredAt" in patch) {
                  await orderDoc.ref.update(patch);
                }
                await recordOrderActivity(adminDb, {
                  orderId: orderDoc.id,
                  eventId: buildDeterministicActivityId("payment_expired", razorpayOrderId),
                  eventType: "payment_expired",
                  label: "Payment attempt expired (15m window elapsed)",
                  actor: "system",
                  source: "razorpay_status_check",
                  gatewayEventAt: gatewayEpochToTimestamp(orderData.created_at),
                  razorpayOrderId,
                  note: "Order kept as Awaiting Payment for safe retry or late webhook confirmation.",
                });
              }
            } catch {
              /* non-fatal audit write */
            }
          }
        }
        sendJson(res, 200, {
          verified: false,
          status: "Pending",
          rawGatewayStatus: "created",
          orderStatusAtGateway: String(orderData.status || "created"),
          expired: isExpired,
          razorpayOrderId,
          paymentId: "",
          method: "Online",
          amountInRupees:
            typeof orderData.amount === "number" ? Math.round(orderData.amount) / 100 : null,
          failureReason: "",
          failureCode: "",
          verifiedViaRestApi: true,
          mode: config.mode,
          checkedAt: new Date().toISOString(),
        });
        return;
      }

      // Strictly prefer captured payment first; if none captured, inspect authorized or most recent entry
      selected =
        items.find((p) => String(p.status || "").toLowerCase() === "captured") ||
        items.find((p) => String(p.status || "").toLowerCase() === "authorized") ||
        items[0];
    }

    if (!selected || !selected.id) {
      sendJson(res, 404, { error: "No matching Razorpay payment record found.", verifiedViaRestApi: true });
      return;
    }

    // Reject mismatched payment ID and order ID pairs if both were supplied
    if (
      ORDER_ID_RE.test(razorpayOrderId) &&
      selected.order_id &&
      selected.order_id !== razorpayOrderId
    ) {
      sendJson(res, 400, {
        error: `Razorpay payment ${selected.id} belongs to ${selected.order_id}, which does not match recorded ${razorpayOrderId}.`,
        code: "ORDER_ID_MISMATCH",
        actualRazorpayOrderId: selected.order_id,
        expectedRazorpayOrderId: razorpayOrderId,
        verifiedViaRestApi: true,
      });
      return;
    }

    // Ownership guard when notes.userId is attached
    const noteUid = typeof selected.notes?.userId === "string" ? selected.notes.userId : "";
    if (noteUid && noteUid !== caller.uid && !isBootstrapAdmin) {
      sendJson(res, 403, { error: "You do not have permission to inspect this payment." });
      return;
    }

    const rawGatewayStatus = String(selected.status || "created").toLowerCase();
    const isSuccess = rawGatewayStatus === "captured";
    const isFailed = rawGatewayStatus === "failed";
    const isAuthorizedOnly = rawGatewayStatus === "authorized";
    const normalizedStatus = isSuccess ? "Success" : isFailed ? "Failed" : "Pending";
    const safeDetails = extractSafeRazorpayPaymentDetails(selected);

    let serverOrderOutcome: string | undefined;
    let serverOrderId: string | undefined;
    let orderConfirmedServerSide = false;
    let cartClearedServerSide = false;
    if (
      (isSuccess || isFailed || isAuthorizedOnly) &&
      String(selected.currency || "INR").toUpperCase() === "INR"
    ) {
      const adminDb = getFirebaseAdminDb();
      if (adminDb) {
        try {
          const result = await processVerifiedWebhookWithAdmin(adminDb, {
            eventId: `status_${selected.id}_${rawGatewayStatus}`,
            eventName:
              rawGatewayStatus === "captured"
                ? "payment.captured"
                : rawGatewayStatus === "authorized"
                  ? "payment.authorized"
                  : "payment.failed",
            paymentEntity: selected as unknown as Record<string, unknown>,
            razorpayOrderIdFallback: razorpayOrderId || selected.order_id,
            mode: config.mode,
            verificationSource: "razorpay_verified",
            expectedUserId: isBootstrapAdmin ? undefined : caller.uid,
          });
          if (result.outcome === "rejected_owner_mismatch") {
            sendJson(res, 403, { error: "You do not have permission to inspect this payment." });
            return;
          }
          serverOrderOutcome = result.outcome;
          serverOrderId = result.orderId;
          cartClearedServerSide = Boolean(result.cartCleared);
          orderConfirmedServerSide =
            isSuccess &&
            (result.outcome === "order_confirmed_by_webhook" ||
              result.outcome === "already_confirmed_idempotent" ||
              result.outcome === "duplicate_payment_flagged" ||
              result.outcome === "flagged_refund_stock_unavailable" ||
              result.outcome === "flagged_refund_amount_mismatch");
        } catch {
          // Non-fatal: webhook or next retry will reconcile
        }
      }
    }

    const noteEmail = typeof selected.notes?.email === "string" ? selected.notes.email.trim() : "";
    const resolvedEmail = String(selected.email || noteEmail || "").trim().slice(0, 160);
    const createdAtIso =
      typeof selected.created_at === "number" && Number.isFinite(selected.created_at)
        ? new Date(selected.created_at * 1000).toISOString()
        : "";

    sendJson(res, 200, {
      verified: isSuccess,
      status: normalizedStatus,
      rawGatewayStatus,
      paymentId: selected.id,
      razorpayOrderId: selected.order_id || razorpayOrderId,
      method: safeDetails.method,
      paymentMethodDetail: safeDetails.paymentMethodDetail,
      methodProvider: safeDetails.methodProvider,
      transactionRef: safeDetails.transactionRef,
      amountInRupees:
        typeof selected.amount === "number" ? Math.round(selected.amount) / 100 : null,
      currency: String(selected.currency || "INR").toUpperCase(),
      customerEmail: isBootstrapAdmin || !resolvedEmail ? resolvedEmail : caller.email,
      noteUserId: isBootstrapAdmin || noteUid === caller.uid ? noteUid : "",
      paymentCreatedAt: createdAtIso,
      failureReason: isFailed
        ? sanitizeFailureReason(
            selected.error_description || selected.error_reason || "Payment declined by gateway."
          )
        : "",
      failureCode: isFailed ? String(selected.error_code || "payment_failed").slice(0, 64) : "",
      orderConfirmedServerSide,
      cartClearedServerSide,
      serverOrderOutcome,
      serverOrderId,
      mode: config.mode,
      keyId: config.keyId,
      rawGatewayResponse: {
        id: selected.id,
        order_id: selected.order_id,
        amount: selected.amount,
        currency: selected.currency,
        status: selected.status,
        method: selected.method,
        email: selected.email ? "[redacted]" : undefined,
        contact: selected.contact ? "[redacted]" : undefined,
        created_at: selected.created_at,
        error_description: selected.error_description,
        error_code: selected.error_code,
      },
      verifiedViaRestApi: true,
      checkedAt: new Date().toISOString(),
    });
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    sendJson(res, isAbort ? 504 : 502, {
      error: isAbort
        ? "Razorpay status check timed out. Please retry shortly."
        : "Unable to reach Razorpay servers right now. Please retry shortly.",
      retryable: true,
    });
  }
}
