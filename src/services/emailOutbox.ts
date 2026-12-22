import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { db } from "../lib/firebase";

export type OutboxEmailType =
  | "order_confirmation"
  | "payment_pending"
  | "payment_failed"
  | "refund_update";

export type OutboxEmailStatus = "sent" | "queued_no_provider" | "failed";

export interface EmailOutboxRecord {
  dedupeKey: string;
  type: OutboxEmailType;
  to: string;
  subject: string;
  orderId?: string;
  paymentId?: string;
  status: OutboxEmailStatus;
  provider?: string;
  providerMessageId?: string;
  error?: string;
  userId?: string;
  createdAt: string;
  updatedAt?: string;
}

function sanitizeKey(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);
}

function timestampToIso(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (typeof val === "string") return val;
  if (typeof (val as { toDate?: () => Date }).toDate === "function") {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return new Date().toISOString();
}

function buildDefaultSubject(type: OutboxEmailType, orderNumber?: string): string {
  const ref = orderNumber || "DAYMARK";
  if (type === "order_confirmation") return `DAYMARK Order Confirmed (${ref})`;
  if (type === "refund_update") return `DAYMARK Refund Update (${ref})`;
  if (type === "payment_failed") return `Payment could not be completed (${ref})`;
  return `DAYMARK Payment Received — Confirming ${ref}`;
}

/**
 * Spark-compatible deduplicated transactional email queue & dispatcher.
 * 1. Claims `emailOutbox/{dedupeKey}` via deterministic doc ID so duplicate emails never fire.
 * 2. Calls `/api/notifications/email` (Vercel Hobby free tier, Brevo Free / Resend Free).
 * 3. Updates outbox status safely (`sent`, `queued_no_provider`, or `failed`) without ever
 *    failing order recovery or refund tracking if no email provider key is configured yet.
 */
export async function queueAndSendTransactionalEmail(params: {
  idToken: string;
  dedupeKey: string;
  type: OutboxEmailType;
  to: string;
  userId?: string;
  orderId?: string;
  orderNumber?: string;
  paymentId?: string;
  refundId?: string;
  amount?: number;
  reason?: string;
  forceRetry?: boolean;
}): Promise<{ status: OutboxEmailStatus; provider?: string; skippedDuplicate?: boolean }> {
  const dedupeKey = sanitizeKey(params.dedupeKey);
  const to = params.to.trim().slice(0, 160);
  if (!dedupeKey || !to || !to.includes("@")) {
    return { status: "failed", skippedDuplicate: false };
  }

  const outboxRef = doc(db, "emailOutbox", dedupeKey);
  const subject = buildDefaultSubject(params.type, params.orderNumber);

  // Check if this dedupeKey already exists so retries never re-send already-sent emails
  try {
    const existing = await getDoc(outboxRef);
    if (existing.exists()) {
      const existingStatus = String(existing.data()?.status || "queued_no_provider");
      if (existingStatus === "sent" || !params.forceRetry) {
        return {
          status:
            existingStatus === "sent" || existingStatus === "failed"
              ? existingStatus
              : "queued_no_provider",
          skippedDuplicate: true,
        };
      }
    } else {
      await setDoc(outboxRef, {
        dedupeKey,
        type: params.type,
        to,
        subject: subject.slice(0, 200),
        orderId: (params.orderId || "").slice(0, 64),
        paymentId: (params.paymentId || "").slice(0, 64),
        status: "queued_no_provider",
        provider: "none",
        ...(params.userId ? { userId: params.userId.slice(0, 128) } : {}),
        createdAt: serverTimestamp(),
      });
    }
  } catch {
    // Another tab or caller already claimed this dedupeKey — never send a duplicate
    return { status: "queued_no_provider", skippedDuplicate: true };
  }

  // Attempt free-tier server-side email dispatch via Vercel Hobby route
  try {
    const resp = await fetch("/api/notifications/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.idToken}`,
      },
      body: JSON.stringify({
        dedupeKey,
        type: params.type,
        to,
        orderNumber: params.orderNumber || "",
        paymentId: params.paymentId || "",
        refundId: params.refundId || "",
        amount: params.amount || 0,
        reason: params.reason || "",
      }),
    });

    const data = (await resp.json().catch(() => ({}))) as {
      status?: OutboxEmailStatus;
      provider?: string;
      providerMessageId?: string;
      error?: string;
    };

    const nextStatus: OutboxEmailStatus =
      resp.ok && data.status === "sent"
        ? "sent"
        : data.status === "queued_no_provider"
          ? "queued_no_provider"
          : "failed";

    await updateDoc(outboxRef, {
      status: nextStatus,
      provider: String(data.provider || "none").slice(0, 40),
      providerMessageId: String(data.providerMessageId || "").slice(0, 128),
      error: nextStatus === "failed" ? String(data.error || `HTTP ${resp.status}`).slice(0, 300) : "",
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);

    if (nextStatus === "sent" && params.type === "order_confirmation" && params.orderId) {
      await updateDoc(doc(db, "orders", params.orderId), {
        confirmationEmailSent: true,
        confirmationEmailSentAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    }

    return { status: nextStatus, provider: data.provider };
  } catch (err) {
    await updateDoc(outboxRef, {
      status: "failed",
      error: (err instanceof Error ? err.message : "Network error").slice(0, 300),
      updatedAt: serverTimestamp(),
    }).catch(() => undefined);
    return { status: "failed" };
  }
}

export async function fetchEmailOutboxAdmin(): Promise<EmailOutboxRecord[]> {
  const q = query(collection(db, "emailOutbox"), orderBy("createdAt", "desc"), limit(50));
  const snap = await getDocs(q);
  return snap.docs.map((d) => {
    const data = d.data() as Record<string, unknown>;
    const rawStatus = String(data.status || "queued_no_provider");
    return {
      dedupeKey: String(data.dedupeKey || d.id),
      type: (String(data.type || "order_confirmation") as OutboxEmailType),
      to: String(data.to || ""),
      subject: String(data.subject || ""),
      orderId: typeof data.orderId === "string" ? data.orderId : undefined,
      paymentId: typeof data.paymentId === "string" ? data.paymentId : undefined,
      status:
        rawStatus === "sent" || rawStatus === "failed" ? rawStatus : "queued_no_provider",
      provider: typeof data.provider === "string" ? data.provider : undefined,
      providerMessageId:
        typeof data.providerMessageId === "string" ? data.providerMessageId : undefined,
      error: typeof data.error === "string" ? data.error : undefined,
      userId: typeof data.userId === "string" ? data.userId : undefined,
      createdAt: timestampToIso(data.createdAt),
      updatedAt: data.updatedAt ? timestampToIso(data.updatedAt) : undefined,
    };
  });
}
