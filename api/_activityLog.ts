import { FieldValue, Timestamp, type Firestore, type Transaction } from "firebase-admin/firestore";
import type {
  OrderActivityActor,
  OrderActivityEventType,
  OrderActivitySource,
} from "../shared/shippingTypes.js";

/**
 * Server-side immutable order activity logger (underscore-prefixed helper so
 * Vercel does not count it as an extra serverless function).
 *
 * Guarantees:
 * - Server-generated `occurredAt` via `FieldValue.serverTimestamp()` (never browser clock).
 * - Separate `gatewayEventAt` (from Razorpay Unix epoch `created_at`) and `webhookReceivedAt`.
 * - Deterministic activity IDs prevent duplicate rows on duplicate webhook retries.
 * - Existing milestone timestamps on orders/payments are never overwritten.
 */

export function gatewayEpochToTimestamp(epochSeconds?: number | null): Timestamp | undefined {
  if (typeof epochSeconds !== "number" || !Number.isFinite(epochSeconds) || epochSeconds <= 0) {
    return undefined;
  }
  // Convert seconds (typical Razorpay epoch) vs ms defensively
  const millis = epochSeconds < 1e11 ? Math.round(epochSeconds * 1000) : Math.round(epochSeconds);
  return Timestamp.fromMillis(millis);
}

/**
 * Sets a milestone timestamp field on `patch` only when it does not already exist
 * on `existingData`, enforcing immutability of historical timestamps.
 */
export function setImmutableMilestone(
  patch: Record<string, unknown>,
  existingData: Record<string, unknown> | undefined | null,
  field: string,
  value: unknown,
): void {
  if (value === undefined || value === null) return;
  const existing = existingData?.[field];
  if (existing !== undefined && existing !== null && existing !== "") {
    return;
  }
  patch[field] = value;
}

export function sanitizeActivityIdSegment(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 96);
}

export interface ServerActivityInput {
  orderId: string;
  eventId?: string;
  eventType: OrderActivityEventType;
  label: string;
  actor: OrderActivityActor;
  actorEmail?: string;
  source: OrderActivitySource;
  gatewayEventAt?: Timestamp;
  webhookReceivedAt?: FieldValue | Timestamp;
  webhookEventId?: string;
  paymentId?: string;
  razorpayOrderId?: string;
  refundId?: string;
  note?: string;
  previousStatus?: string;
  nextStatus?: string;
}

function buildActivityPayload(input: ServerActivityInput): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    orderId: input.orderId,
    eventType: input.eventType,
    label: input.label,
    actor: input.actor,
    source: input.source,
    occurredAt: FieldValue.serverTimestamp(),
  };

  if (input.actorEmail) payload.actorEmail = input.actorEmail.slice(0, 180);
  if (input.gatewayEventAt) payload.gatewayEventAt = input.gatewayEventAt;
  if (input.webhookReceivedAt) payload.webhookReceivedAt = input.webhookReceivedAt;
  if (input.webhookEventId) payload.webhookEventId = input.webhookEventId.slice(0, 120);
  if (input.paymentId) payload.paymentId = input.paymentId.slice(0, 120);
  if (input.razorpayOrderId) payload.razorpayOrderId = input.razorpayOrderId.slice(0, 120);
  if (input.refundId) payload.refundId = input.refundId.slice(0, 120);
  if (input.note) payload.note = input.note.slice(0, 500);
  if (input.previousStatus) payload.previousStatus = input.previousStatus.slice(0, 80);
  if (input.nextStatus) payload.nextStatus = input.nextStatus.slice(0, 80);

  return payload;
}

export function buildDeterministicActivityId(
  eventType: OrderActivityEventType,
  dedupeKey?: string,
): string {
  const safeType = sanitizeActivityIdSegment(eventType);
  if (!dedupeKey) {
    return `${safeType}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }
  const safeKey = sanitizeActivityIdSegment(dedupeKey);
  return `${safeType}__${safeKey}`.slice(0, 140);
}

/**
 * Records an immutable activity event inside an existing Firestore transaction.
 * When a deterministic `eventId` is provided and already exists, it is skipped
 * (idempotent deduplication). Note: caller must perform any reads before writes
 * inside the Firestore transaction, so pass `alreadyExists` if checked earlier.
 */
export function writeOrderActivityInTx(
  tx: Transaction,
  db: Firestore,
  input: ServerActivityInput,
  options?: { alreadyExists?: boolean },
): string | null {
  if (options?.alreadyExists) return null;
  const docId = input.eventId
    ? sanitizeActivityIdSegment(input.eventId)
    : buildDeterministicActivityId(input.eventType);
  const ref = db.collection("orders").doc(input.orderId).collection("activity").doc(docId);
  tx.set(ref, buildActivityPayload(input), { merge: false });
  return docId;
}

/**
 * Writes an immutable activity event outside a transaction, safely ignoring
 * already-exists conflicts when `eventId` is deterministic.
 */
export async function recordOrderActivity(
  db: Firestore,
  input: ServerActivityInput,
): Promise<{ id: string; created: boolean }> {
  const docId = input.eventId
    ? sanitizeActivityIdSegment(input.eventId)
    : buildDeterministicActivityId(input.eventType);
  const ref = db.collection("orders").doc(input.orderId).collection("activity").doc(docId);

  try {
    await ref.create(buildActivityPayload(input));
    return { id: docId, created: true };
  } catch (err: unknown) {
    const code = (err as { code?: number | string })?.code;
    // Firestore ALREADY_EXISTS (gRPC code 6 or string) means duplicate event — keep original immutable record.
    if (code === 6 || code === "already-exists") {
      return { id: docId, created: false };
    }
    throw err;
  }
}
