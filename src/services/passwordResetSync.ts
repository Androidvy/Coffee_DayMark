import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  type Unsubscribe,
} from "firebase/firestore";
import { auth, db, OperationType, type FirestoreErrorInfo } from "../lib/firebase";

export const RESET_SESSION_COLLECTION = "passwordResetSessions";
export const ACTIVE_RESET_SESSION_STORAGE_KEY = "dm_active_pw_reset_session";
export const RESET_SESSION_TTL_MS = 60 * 60 * 1000; // 60 minutes (matches Firebase reset link lifetime)

const RESET_SESSION_ID_RE = /^pwr_[a-f0-9]{48}$/;
const SYNC_KEY_RE = /^[a-f0-9]{48}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type PasswordResetSessionStatus = "pending" | "completed" | "expired" | "invalid";
export type PasswordResetSource = "hosted_redirect" | "in_app";

export interface CreatedResetSession {
  sessionId: string;
  syncKey: string;
  expiresAtMs: number;
}

export interface ActivePendingResetSession {
  sessionId: string;
  email: string;
  expiresAtMs: number;
}

export interface PasswordResetSessionSnapshot {
  id: string;
  status: PasswordResetSessionStatus;
  source?: PasswordResetSource;
  expiresAtMs: number | null;
  completedAtMs: number | null;
}

export interface ResetSyncParams {
  sessionId: string;
  syncKey: string;
}

function logFirestoreSyncError(
  error: unknown,
  operationType: OperationType,
  path: string
): void {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
  };
  console.error("Firestore Reset Sync Error: ", JSON.stringify(errInfo));
}

function generateHexBytes(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else if (typeof globalThis !== "undefined" && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    throw new Error("Secure random generator is unavailable in this browser.");
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(value: string): Promise<string> {
  const subtle =
    (typeof window !== "undefined" && window.crypto?.subtle) ||
    (typeof globalThis !== "undefined" && globalThis.crypto?.subtle);
  if (!subtle) {
    throw new Error("Web Crypto API is unavailable in this browser.");
  }
  const encoded = new TextEncoder().encode(value);
  const digest = await subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function isValidResetSessionId(value: string | null | undefined): value is string {
  return typeof value === "string" && RESET_SESSION_ID_RE.test(value);
}

export function isValidSyncKey(value: string | null | undefined): value is string {
  return typeof value === "string" && SYNC_KEY_RE.test(value);
}

/**
 * Extracts `resetSession` and `resetToken` either directly from the URL search
 * string or nested inside Firebase's `continueUrl` query parameter.
 */
export function extractResetSyncParams(search: string): ResetSyncParams | null {
  if (!search) return null;
  const params = new URLSearchParams(search);
  let sessionId = params.get("resetSession") || "";
  let syncKey = params.get("resetToken") || "";

  if (!isValidResetSessionId(sessionId) || !isValidSyncKey(syncKey)) {
    const continueUrl = params.get("continueUrl") || "";
    if (continueUrl) {
      try {
        const parsed = new URL(continueUrl);
        if (!isValidResetSessionId(sessionId)) {
          sessionId = parsed.searchParams.get("resetSession") || "";
        }
        if (!isValidSyncKey(syncKey)) {
          syncKey = parsed.searchParams.get("resetToken") || "";
        }
      } catch {
        /* ignore malformed continueUrl */
      }
    }
  }

  if (!isValidResetSessionId(sessionId) || !isValidSyncKey(syncKey)) {
    return null;
  }
  return { sessionId, syncKey };
}

/**
 * Tab-local pointer remembering which Firestore reset session this desktop tab
 * is currently listening to across accidental reloads. Cross-device sync itself
 * runs exclusively through Firestore real-time `onSnapshot`.
 */
export function saveActivePendingResetSession(session: ActivePendingResetSession): void {
  try {
    if (!isValidResetSessionId(session.sessionId) || !EMAIL_RE.test(session.email.trim())) {
      return;
    }
    window.sessionStorage.setItem(
      ACTIVE_RESET_SESSION_STORAGE_KEY,
      JSON.stringify({
        sessionId: session.sessionId,
        email: session.email.trim().toLowerCase(),
        expiresAtMs: session.expiresAtMs,
      })
    );
  } catch {
    /* sessionStorage unavailable */
  }
}

export function readActivePendingResetSession(): ActivePendingResetSession | null {
  try {
    const raw = window.sessionStorage.getItem(ACTIVE_RESET_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActivePendingResetSession>;
    if (
      !isValidResetSessionId(parsed.sessionId) ||
      typeof parsed.email !== "string" ||
      !EMAIL_RE.test(parsed.email.trim()) ||
      typeof parsed.expiresAtMs !== "number" ||
      !Number.isFinite(parsed.expiresAtMs)
    ) {
      window.sessionStorage.removeItem(ACTIVE_RESET_SESSION_STORAGE_KEY);
      return null;
    }
    if (parsed.expiresAtMs <= Date.now()) {
      window.sessionStorage.removeItem(ACTIVE_RESET_SESSION_STORAGE_KEY);
      return null;
    }
    return {
      sessionId: parsed.sessionId,
      email: parsed.email.trim().toLowerCase(),
      expiresAtMs: parsed.expiresAtMs,
    };
  } catch {
    return null;
  }
}

export function clearActivePendingResetSession(): void {
  try {
    window.sessionStorage.removeItem(ACTIVE_RESET_SESSION_STORAGE_KEY);
  } catch {
    /* sessionStorage unavailable */
  }
}

/**
 * Creates a zero-PII cross-device password reset sync document in Firestore.
 * Stores only SHA-256 hashes of the normalized email and one-time sync key.
 */
export async function createPasswordResetSession(email: string): Promise<CreatedResetSession> {
  const normalizedEmail = email.trim().toLowerCase();
  if (!EMAIL_RE.test(normalizedEmail)) {
    throw new Error("Enter a valid email address.");
  }

  const sessionId = `pwr_${generateHexBytes(24)}`;
  const syncKey = generateHexBytes(24);
  const [syncKeyHash, emailHash] = await Promise.all([
    sha256Hex(syncKey),
    sha256Hex(normalizedEmail),
  ]);
  const expiresAtMs = Date.now() + RESET_SESSION_TTL_MS;
  const docPath = `${RESET_SESSION_COLLECTION}/${sessionId}`;

  try {
    await setDoc(doc(db, RESET_SESSION_COLLECTION, sessionId), {
      id: sessionId,
      syncKeyHash,
      emailHash,
      status: "pending",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      expiresAt: Timestamp.fromMillis(expiresAtMs),
    });
  } catch (error) {
    logFirestoreSyncError(error, OperationType.CREATE, docPath);
    throw error;
  }

  saveActivePendingResetSession({
    sessionId,
    email: normalizedEmail,
    expiresAtMs,
  });

  return { sessionId, syncKey, expiresAtMs };
}

/**
 * Updates a pending cross-device password reset session using the one-time
 * `syncKey` proof verified server-side by Firestore Security Rules (SHA-256).
 */
export async function updatePasswordResetSessionStatus(params: {
  sessionId: string;
  syncKey: string;
  status: Exclude<PasswordResetSessionStatus, "pending">;
  source: PasswordResetSource;
  email?: string | null;
}): Promise<{ ok: boolean; alreadyHandled?: boolean; reason?: string }> {
  const { sessionId, syncKey, status, source, email } = params;
  if (!isValidResetSessionId(sessionId) || !isValidSyncKey(syncKey)) {
    return { ok: false, reason: "invalid_params" };
  }

  const docPath = `${RESET_SESSION_COLLECTION}/${sessionId}`;
  const ref = doc(db, RESET_SESSION_COLLECTION, sessionId);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      return { ok: false, reason: "not_found" };
    }
    const existing = snap.data() as Record<string, unknown>;
    if (existing.status !== "pending") {
      return { ok: true, alreadyHandled: true };
    }

    // Double-check email association on the client before signaling completion
    const normalizedEmail = (email || "").trim().toLowerCase();
    if (normalizedEmail && EMAIL_RE.test(normalizedEmail) && typeof existing.emailHash === "string") {
      const candidateHash = await sha256Hex(normalizedEmail);
      if (candidateHash !== existing.emailHash) {
        return { ok: false, reason: "email_mismatch" };
      }
    }

    const patch: Record<string, unknown> = {
      status,
      source,
      completionProof: syncKey,
      updatedAt: serverTimestamp(),
    };
    if (status === "completed") {
      patch.completedAt = serverTimestamp();
    }

    await updateDoc(ref, patch);
    return { ok: true };
  } catch (error) {
    logFirestoreSyncError(error, OperationType.UPDATE, docPath);
    return { ok: false, reason: "firestore_error" };
  }
}

function toMillis(val: unknown): number | null {
  if (val && typeof val === "object" && "toMillis" in val && typeof (val as { toMillis: () => number }).toMillis === "function") {
    return (val as { toMillis: () => number }).toMillis();
  }
  return null;
}

/**
 * Subscribes in real time (Firestore `onSnapshot`) to a single password reset
 * session document so the waiting desktop browser updates immediately when
 * the mobile device completes (or hits an expired/invalid) reset link.
 */
export function subscribeToPasswordResetSession(
  sessionId: string,
  callbacks: {
    onUpdate: (snapshot: PasswordResetSessionSnapshot) => void;
    onError?: (error: unknown) => void;
  }
): Unsubscribe {
  if (!isValidResetSessionId(sessionId)) {
    callbacks.onError?.(new Error("Invalid reset session ID."));
    return () => {};
  }

  const docPath = `${RESET_SESSION_COLLECTION}/${sessionId}`;
  return onSnapshot(
    doc(db, RESET_SESSION_COLLECTION, sessionId),
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data() as Record<string, unknown>;
      const rawStatus = data.status;
      const status: PasswordResetSessionStatus =
        rawStatus === "completed" || rawStatus === "expired" || rawStatus === "invalid"
          ? rawStatus
          : "pending";
      const source =
        data.source === "hosted_redirect" || data.source === "in_app" ? data.source : undefined;

      callbacks.onUpdate({
        id: snap.id,
        status,
        source,
        expiresAtMs: toMillis(data.expiresAt),
        completedAtMs: toMillis(data.completedAt),
      });
    },
    (error) => {
      logFirestoreSyncError(error, OperationType.GET, docPath);
      callbacks.onError?.(error);
    }
  );
}
