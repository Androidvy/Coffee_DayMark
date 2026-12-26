import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
} from "firebase/firestore";
import { getStorage } from "firebase/storage";
import firebaseAppletConfig from "../../firebase-applet-config.json";

export const ADMIN_BOOTSTRAP_EMAIL = "sivaprakashpalraj@gmail.com";

const env = import.meta.env as Record<string, string | undefined>;
const rawDatabaseId = (env.VITE_FIREBASE_DATABASE_ID || firebaseAppletConfig.firestoreDatabaseId || "").trim();
const resolvedDatabaseId = rawDatabaseId && rawDatabaseId !== "(default)" ? rawDatabaseId : "(default)";

const firebaseConfig = {
  ...firebaseAppletConfig,
  apiKey: (env.VITE_FIREBASE_API_KEY || firebaseAppletConfig.apiKey || "").trim(),
  authDomain: (env.VITE_FIREBASE_AUTH_DOMAIN || firebaseAppletConfig.authDomain || "").trim(),
  projectId: (env.VITE_FIREBASE_PROJECT_ID || firebaseAppletConfig.projectId || "").trim(),
  storageBucket: (env.VITE_FIREBASE_STORAGE_BUCKET || firebaseAppletConfig.storageBucket || "").trim(),
  messagingSenderId: (env.VITE_FIREBASE_MESSAGING_SENDER_ID || firebaseAppletConfig.messagingSenderId || "").trim(),
  appId: (env.VITE_FIREBASE_APP_ID || firebaseAppletConfig.appId || "").trim(),
  firestoreDatabaseId: resolvedDatabaseId,
};

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = (() => {
  const firestoreSettings =
    typeof window !== "undefined"
      ? {
          // Force HTTP long-polling to avoid QUIC/WebChannel stalls and buffering proxy
          // timeouts that trigger "Backend didn't respond within 10 seconds".
          experimentalForceLongPolling: true,
          experimentalLongPollingOptions: { timeoutSeconds: 15 },
        }
      : {};
  const hasNamedDatabase = resolvedDatabaseId !== "(default)";
  try {
    return hasNamedDatabase
      ? initializeFirestore(app, firestoreSettings, resolvedDatabaseId)
      : initializeFirestore(app, firestoreSettings);
  } catch {
    return hasNamedDatabase ? getFirestore(app, resolvedDatabaseId) : getFirestore(app);
  }
})();
export const storage = getStorage(app);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export { app, firebaseConfig };

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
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
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let inFlightConnectionTest: Promise<boolean> | null = null;
let lastConnectionTestOk = false;

function isTransientOfflineError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error ?? "").toLowerCase();
  const code = String((error as { code?: unknown })?.code ?? "").toLowerCase();
  return (
    code === "unavailable" ||
    msg.includes("the client is offline") ||
    msg.includes("could not reach cloud firestore")
  );
}

export async function testConnection(): Promise<boolean> {
  if (lastConnectionTestOk) return true;
  if (!firebaseConfig.projectId || !firebaseConfig.apiKey || !firebaseConfig.appId) {
    console.error("Please check your Firebase configuration.");
    return false;
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) return false;
  if (inFlightConnectionTest) return inFlightConnectionTest;

  inFlightConnectionTest = (async () => {
    const ref = doc(db, "test", "connection");
    const retryDelaysMs = [2000, 4000];
    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
      try {
        await getDocFromServer(ref);
        lastConnectionTestOk = true;
        return true;
      } catch (err) {
        if (!isTransientOfflineError(err)) {
          return false;
        }
        if (attempt < retryDelaysMs.length) {
          await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]));
          if (typeof navigator !== "undefined" && !navigator.onLine) return false;
          continue;
        }
        console.warn(
          "Firestore backend is temporarily unreachable; operating in offline mode until connectivity returns."
        );
        return false;
      }
    }
    return false;
  })().finally(() => {
    inFlightConnectionTest = null;
  });

  return inFlightConnectionTest;
}

export function isFirestoreInternalAssertionError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return (
    msg.includes("INTERNAL ASSERTION FAILED") ||
    msg.includes("(ID: ca9)") ||
    msg.includes("(ID: b815)")
  );
}

// Blueprint-synchronized validation helpers
export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const PINCODE_PATTERN = /^[1-9][0-9]{5}$/;

export function clampStr(val: unknown, maxLen: number): string {
  return String(val ?? "").trim().slice(0, maxLen);
}

export function toSlugId(raw: string, fallbackPrefix = "item"): string {
  const cleaned = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  if (cleaned.length >= 2 && ID_PATTERN.test(cleaned)) return cleaned;
  return `${fallbackPrefix}-${Date.now().toString(36)}`;
}
