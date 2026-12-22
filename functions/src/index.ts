import { initializeApp } from "firebase-admin/app";
import { getAuth, type UserRecord } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions/v2";
import { onDocumentCreated, onDocumentUpdated } from "firebase-functions/v2/firestore";
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { createPaymentRecoveryHandlers } from "./paymentRecovery";

const app = initializeApp();
const adminAuth = getAuth(app);
const FIRESTORE_DB_ID =
  process.env.FIRESTORE_DATABASE_ID || "ai-studio-daymarkspecialty-e60ad174-9c45-4b87-be70-6ca5a1cbec89";
const db = getFirestore(app, FIRESTORE_DB_ID);

const PINCODE_PATTERN = /^[1-9][0-9]{5}$/;

function clampStr(val: unknown, maxLen: number): string {
  return String(val ?? "").trim().slice(0, maxLen);
}

/**
 * Verifies against Firebase Auth Admin API that the user account still exists,
 * is not disabled, has a verified email, and the ID token was not revoked.
 */
async function assertActiveFirebaseUser(uid: string, authTimeSeconds?: number): Promise<UserRecord> {
  let userRecord: UserRecord;
  try {
    userRecord = await adminAuth.getUser(uid);
  } catch (error) {
    const code = (error as { code?: string })?.code || "";
    if (code === "auth/user-not-found") {
      throw new HttpsError(
        "unauthenticated",
        "This account has been deleted or no longer exists. Please sign in or create a new account."
      );
    }
    throw new HttpsError("unauthenticated", "Could not verify your account status. Please sign in again.");
  }

  if (userRecord.disabled) {
    throw new HttpsError(
      "permission-denied",
      "This account has been disabled. Please contact support."
    );
  }

  if (!userRecord.emailVerified) {
    throw new HttpsError(
      "permission-denied",
      "Please verify your email address before placing an order."
    );
  }

  if (userRecord.tokensValidAfterTime && typeof authTimeSeconds === "number") {
    const validAfterMs = Date.parse(userRecord.tokensValidAfterTime);
    if (!Number.isNaN(validAfterMs) && authTimeSeconds * 1000 < validAfterMs - 1000) {
      throw new HttpsError(
        "unauthenticated",
        "Your session has expired or been revoked. Please sign in again."
      );
    }
  }

  return userRecord;
}

/**
 * Server-authoritative callable order placement endpoint.
 * Validates Firebase ID token, checks live Auth account existence/disabled/revocation
 * status via Admin SDK, confirms user profile, recomputes prices from Firestore,
 * decrements stock atomically, and writes the order.
 */
export const placeVerifiedOrder = onCall(
  { region: "asia-south1" },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Please sign in to place an order.");
    }
    if (request.auth.token.email_verified !== true) {
      throw new HttpsError("permission-denied", "Please verify your email address before placing an order.");
    }

    const uid = request.auth.uid;
    const authTime =
      typeof request.auth.token.auth_time === "number" ? request.auth.token.auth_time : undefined;

    // Authoritative check against Firebase Auth (deleted, disabled, revoked tokens rejected)
    const userRecord = await assertActiveFirebaseUser(uid, authTime);

    const payload = (request.data || {}) as Record<string, unknown>;
    const rawAddress = (payload.address && typeof payload.address === "object"
      ? payload.address
      : {}) as Record<string, unknown>;
    const rawItems = Array.isArray(payload.items) ? payload.items : [];

    const postal = clampStr(rawAddress.postal, 6);
    if (!PINCODE_PATTERN.test(postal)) {
      throw new HttpsError("invalid-argument", "Enter a valid 6-digit Indian PIN code.");
    }
    if (rawItems.length === 0 || rawItems.length > 30) {
      throw new HttpsError("invalid-argument", "Order must contain between 1 and 30 items.");
    }

    const requestedItems = rawItems
      .map((entry) => {
        const obj = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
        const id = clampStr(obj.id, 128);
        const qty = Math.floor(Number(obj.qty) || 0);
        if (!id || qty < 1 || qty > 99) return null;
        return { id, qty };
      })
      .filter((x): x is { id: string; qty: number } => x !== null);

    if (requestedItems.length === 0) {
      throw new HttpsError("invalid-argument", "Your bag contains no valid items.");
    }

    const paymentMethod = payload.paymentMethod === "cod" ? "cod" : "prepaid";
    const orderId = `ord-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const orderNumber = `#DM-${Math.floor(1000 + Math.random() * 9000)}`;

    const orderResult = await db.runTransaction(async (tx) => {
      const userSnap = await tx.get(db.collection("users").doc(uid));
      if (!userSnap.exists) {
        throw new HttpsError(
          "unauthenticated",
          "Your customer profile is no longer active. Please sign in or create a new account."
        );
      }

      const productSnaps = await Promise.all(
        requestedItems.map(async (item) => {
          const ref = db.collection("products").doc(item.id);
          const snap = await tx.get(ref);
          return { item, ref, snap };
        })
      );

      let productSubtotal = 0;
      const verifiedItems: Array<{
        id: string;
        name: string;
        qty: number;
        unitPrice: number;
        weightGrams: number;
      }> = [];

      for (const { item, ref, snap } of productSnaps) {
        if (!snap.exists) {
          throw new HttpsError("not-found", `Product ${item.id} is no longer available.`);
        }
        const data = snap.data() || {};
        const currentStock = Math.max(0, Math.floor(Number(data.stock) || 0));
        const isAvail = Boolean(data.isAvailable);
        const unitPrice = Number(data.price) || 0;
        const name = clampStr(data.name || item.id, 80);
        const weightGrams = Math.max(50, Math.floor(Number(data.grossWeightGrams) || 390));

        if (!isAvail || currentStock < item.qty) {
          throw new HttpsError(
            "failed-precondition",
            `${name} only has ${currentStock} bag${currentStock === 1 ? "" : "s"} left in stock.`
          );
        }

        productSubtotal += unitPrice * item.qty;
        verifiedItems.push({ id: item.id, name, qty: item.qty, unitPrice, weightGrams });

        const nextStock = currentStock - item.qty;
        tx.update(ref, {
          stock: nextStock,
          isAvailable: nextStock > 0,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      const discountAmount = Math.max(0, Math.min(productSubtotal, Number(payload.discountAmount) || 0));
      const shippingCharge = Math.max(0, Math.min(50000, Number(payload.shippingCharge) || 0));
      const codFee = paymentMethod === "cod" ? Math.max(0, Math.min(10000, Number(payload.codFee) || 0)) : 0;
      const finalTotal = Math.max(0, productSubtotal - discountAmount + shippingCharge + codFee);

      const orderDoc = {
        id: orderId,
        orderNumber,
        userId: uid,
        email: clampStr(payload.email || userRecord.email || "", 160),
        phone: clampStr(payload.phone || "", 20),
        address: {
          firstName: clampStr(rawAddress.firstName, 60),
          lastName: clampStr(rawAddress.lastName, 60),
          address: clampStr(rawAddress.address, 200),
          apartment: clampStr(rawAddress.apartment || "", 120),
          city: clampStr(rawAddress.city, 80),
          state: clampStr(rawAddress.state, 80),
          postal,
        },
        items: verifiedItems,
        paymentMethod,
        courierId: clampStr(payload.courierId || "standard", 64),
        courierName: clampStr(payload.courierName || "Standard Courier", 120),
        rateSource: clampStr(payload.rateSource || "rule_estimate", 40),
        zone: clampStr(payload.zone || "national", 40),
        zoneLabel: clampStr(payload.zoneLabel || "National", 120),
        weightBreakdown:
          payload.weightBreakdown && typeof payload.weightBreakdown === "object"
            ? payload.weightBreakdown
            : {},
        productSubtotal,
        discountCode: clampStr(payload.discountCode || "", 40),
        discountAmount,
        shippingCharge,
        codFee,
        finalTotal,
        estimatedDeliveryLabel: clampStr(payload.estimatedDeliveryLabel || "3–5 business days", 80),
        deliveryStatus: "Order Placed",
        orderStatus: paymentMethod === "cod" ? "confirmed" : "awaiting_payment",
        paymentStatus: paymentMethod === "cod" ? "COD Due" : "Pending Payment",
        stockDeducted: true,
        trackingNumber: "",
        serverVerified: true,
        serverProcessedAt: FieldValue.serverTimestamp(),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };

      tx.set(db.collection("orders").doc(orderId), orderDoc);

      for (const item of verifiedItems) {
        tx.delete(db.collection("users").doc(uid).collection("cart").doc(item.id));
      }

      return {
        ...orderDoc,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    });

    logger.info("Verified DAYMARK order created via callable function", {
      orderId,
      orderNumber,
      uid,
      finalTotal: orderResult.finalTotal,
    });

    return orderResult;
  }
);

/**
 * Triggered whenever a new order is written to `orders/{orderId}`.
 * Verifies the order owner still exists and is active in Firebase Auth;
 * if deleted or disabled, flags the order as rejected and restores stock.
 */
export const onOrderCreated = onDocumentCreated(
  {
    document: "orders/{orderId}",
    database: FIRESTORE_DB_ID,
    region: "asia-south1",
  },
  async (event) => {
    const snap = event.data;
    if (!snap) return;

    const orderData = snap.data();
    const orderNumber = String(orderData.orderNumber || snap.id);
    const userId = String(orderData.userId || "");
    const items = Array.isArray(orderData.items) ? orderData.items : [];

    // Verify order owner account still exists and is enabled in Firebase Auth
    let rejectionReason: string | null = null;
    if (!userId) {
      rejectionReason = "missing_user_id";
    } else {
      try {
        const userRecord = await adminAuth.getUser(userId);
        if (userRecord.disabled) {
          rejectionReason = "user_disabled";
        } else if (!userRecord.emailVerified) {
          rejectionReason = "email_not_verified";
        }
      } catch (error) {
        const code = (error as { code?: string })?.code || "";
        if (code === "auth/user-not-found") {
          rejectionReason = "user_deleted";
        } else {
          logger.error("Failed to verify order owner in Firebase Auth", { orderId: snap.id, userId, code });
        }
      }
    }

    if (rejectionReason) {
      logger.warn("Rejecting DAYMARK order from invalid/deleted/disabled account", {
        orderId: snap.id,
        orderNumber,
        userId,
        rejectionReason,
      });

      await db.runTransaction(async (tx) => {
        // Restore stock ONLY if it was actually deducted when the order was created
        if (orderData.stockDeducted === true) {
          for (const rawItem of items) {
            const item = rawItem as Record<string, unknown>;
            const productId = String(item.id || "");
            const qty = Math.max(0, Math.floor(Number(item.qty) || 0));
            if (!productId || qty <= 0) continue;
            const pRef = db.collection("products").doc(productId);
            const pSnap = await tx.get(pRef);
            if (pSnap.exists) {
              const currentStock = Math.max(0, Math.floor(Number(pSnap.data()?.stock) || 0));
              const restoredStock = currentStock + qty;
              tx.update(pRef, {
                stock: restoredStock,
                isAvailable: restoredStock > 0,
                updatedAt: FieldValue.serverTimestamp(),
              });
            }
          }
        }

        tx.update(snap.ref, {
          serverVerified: false,
          authRejected: true,
          rejectionReason,
          stockDeducted: false,
          orderStatus: "cancelled",
          serverProcessedAt: FieldValue.serverTimestamp(),
        });
      });
      return;
    }

    const recomputedSubtotal = items.reduce((sum: number, item: Record<string, unknown>) => {
      const price = Number(item.unitPrice) || 0;
      const qty = Math.max(0, Math.floor(Number(item.qty) || 0));
      return sum + price * qty;
    }, 0);

    logger.info("DAYMARK order created", {
      orderId: snap.id,
      orderNumber,
      recomputedSubtotal,
      recordedSubtotal: Number(orderData.productSubtotal) || 0,
    });

    await snap.ref.update({
      serverVerified: true,
      authRejected: false,
      recomputedSubtotal,
      serverProcessedAt: FieldValue.serverTimestamp(),
    });
  }
);

/**
 * Triggered when an admin updates order deliveryStatus or trackingNumber.
 */
export const onOrderStatusUpdated = onDocumentUpdated(
  {
    document: "orders/{orderId}",
    database: FIRESTORE_DB_ID,
    region: "asia-south1",
  },
  async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after) return;

    if (before.deliveryStatus !== after.deliveryStatus || before.trackingNumber !== after.trackingNumber) {
      logger.info("DAYMARK order status changed", {
        orderId: event.params.orderId,
        orderNumber: after.orderNumber,
        from: before.deliveryStatus,
        to: after.deliveryStatus,
        trackingNumber: after.trackingNumber || "",
      });

      await db.collection("orders").doc(event.params.orderId).update({
        statusUpdatedAt: FieldValue.serverTimestamp(),
      });
    }
  }
);

/**
 * Callable endpoint for authorized admins to inspect live Firestore store summary.
 */
export const getAdminStoreSummary = onCall(
  { region: "asia-south1" },
  async (request) => {
    if (!request.auth || !request.auth.token.email_verified) {
      throw new HttpsError("unauthenticated", "Sign in with a verified admin account.");
    }

    const authTime =
      typeof request.auth.token.auth_time === "number" ? request.auth.token.auth_time : undefined;
    await assertActiveFirebaseUser(request.auth.uid, authTime);

    const email = (request.auth.token.email || "").toLowerCase();
    const hasAdminClaim = request.auth.token.admin === true;
    const adminDoc = await db.collection("admins").doc(request.auth.uid).get();
    if (!hasAdminClaim && email !== "sivaprakashpalraj@gmail.com" && !adminDoc.exists) {
      throw new HttpsError("permission-denied", "Administrator privileges required.");
    }

    const [productsSnap, ordersSnap, usersSnap] = await Promise.all([
      db.collection("products").count().get(),
      db.collection("orders").count().get(),
      db.collection("users").count().get(),
    ]);

    return {
      productCount: productsSnap.data().count,
      orderCount: ordersSnap.data().count,
      customerCount: usersSnap.data().count,
    };
  }
);

export const {
  razorpayWebhook,
  reconcilePendingPaymentsScheduled,
  triggerPaymentReconciliation,
  initiateOrderRefund,
} = createPaymentRecoveryHandlers(db, adminAuth);
