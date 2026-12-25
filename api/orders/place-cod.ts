import {
  applyCors,
  readJsonBody,
  sendJson,
  verifyFirebaseCaller,
  type ApiRequest,
  type ApiResponse,
} from "../_razorpayHelpers.js";
import { getFirebaseAdminDb } from "../_firebaseAdmin.js";
import { CodOrderError, placeCodOrderWithAdmin } from "../_codOrderProcessor.js";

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

  if (!caller.emailVerified) {
    sendJson(res, 403, {
      error: "Please verify your email address before placing a Cash on Delivery order.",
    });
    return;
  }

  const adminDb = getFirebaseAdminDb();
  if (!adminDb) {
    sendJson(res, 503, {
      error:
        "Server-side order confirmation is not configured yet. Please configure Firebase Admin SDK environment variables on the server.",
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

  const address =
    body.address && typeof body.address === "object"
      ? (body.address as Record<string, unknown>)
      : {};
  const items = Array.isArray(body.items)
    ? body.items
        .map((entry) => {
          const obj = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
          return {
            id: typeof obj.id === "string" ? obj.id : "",
            qty: Number(obj.qty || 0),
          };
        })
        .filter((item) => item.id && item.qty > 0)
    : [];

  try {
    const result = await placeCodOrderWithAdmin(adminDb, {
      orderId: typeof body.orderId === "string" ? body.orderId : "",
      uid: caller.uid,
      email: typeof body.email === "string" && body.email.trim() ? body.email : caller.email,
      phone: typeof body.phone === "string" ? body.phone : "",
      customerName: typeof body.customerName === "string" ? body.customerName : "",
      address: {
        firstName: typeof address.firstName === "string" ? address.firstName : "",
        lastName: typeof address.lastName === "string" ? address.lastName : "",
        address: typeof address.address === "string" ? address.address : "",
        apartment: typeof address.apartment === "string" ? address.apartment : "",
        city: typeof address.city === "string" ? address.city : "",
        state: typeof address.state === "string" ? address.state : "",
        postal: typeof address.postal === "string" ? address.postal : "",
      },
      items,
      discountCode: typeof body.discountCode === "string" ? body.discountCode : "",
      selectedCourierId: typeof body.selectedCourierId === "string" ? body.selectedCourierId : "",
      attemptNumber: typeof body.attemptNumber === "number" ? body.attemptNumber : 1,
    });

    sendJson(res, 200, {
      ok: true,
      duplicate: result.duplicate,
      paymentAttemptId: result.paymentAttemptId,
      order: result.order,
      cartClearedServerSide: Boolean(result.cartCleared),
    });
  } catch (err) {
    if (err instanceof CodOrderError) {
      sendJson(res, err.statusCode, { error: err.message, code: err.code });
      return;
    }
    sendJson(res, 500, {
      error: "Unable to place your Cash on Delivery order right now. Please try again.",
    });
  }
}
