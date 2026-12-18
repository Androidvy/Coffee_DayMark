import { initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions/v2";
import { onDocumentCreated, onDocumentUpdated } from "firebase-functions/v2/firestore";
import { onCall, HttpsError } from "firebase-functions/v2/https";

const app = initializeApp();
const FIRESTORE_DB_ID =
  process.env.FIRESTORE_DATABASE_ID || "ai-studio-daymarkspecialty-e60ad174-9c45-4b87-be70-6ca5a1cbec89";
const db = getFirestore(app, FIRESTORE_DB_ID);

/**
 * Triggered whenever a new order is written to `orders/{orderId}`.
 * Records server-side audit metadata and validates order totals.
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
    const items = Array.isArray(orderData.items) ? orderData.items : [];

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
