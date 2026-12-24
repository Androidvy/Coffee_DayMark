import { cert, getApp, getApps, initializeApp, type App, type ServiceAccount } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

const ADMIN_APP_NAME = "daymark-vercel-admin";

export interface FirebaseAdminConfigStatus {
  configured: boolean;
  source: "service_account_json" | "split_env" | "missing";
  projectId: string;
  databaseId: string;
}

interface RawServiceAccountJson {
  project_id?: string;
  client_email?: string;
  private_key?: string;
}

function normalizePrivateKey(raw: string): string {
  const trimmed = raw.trim();
  const unwrapped =
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
      ? trimmed.slice(1, -1)
      : trimmed;
  return unwrapped.replace(/\\n/g, "\n");
}

function parseServiceAccountFromJsonEnv(): ServiceAccount | null {
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "").trim();
  if (!raw) return null;

  let jsonText = raw;
  if (!raw.startsWith("{")) {
    try {
      jsonText = Buffer.from(raw, "base64").toString("utf8");
    } catch {
      return null;
    }
  }

  try {
    const parsed = JSON.parse(jsonText) as RawServiceAccountJson;
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) {
      return null;
    }
    return {
      projectId: parsed.project_id.trim(),
      clientEmail: parsed.client_email.trim(),
      privateKey: normalizePrivateKey(parsed.private_key),
    };
  } catch {
    return null;
  }
}

function parseServiceAccountFromSplitEnv(): ServiceAccount | null {
  const projectId = (process.env.FIREBASE_PROJECT_ID || "").trim();
  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || "").trim();
  const privateKeyRaw = process.env.FIREBASE_PRIVATE_KEY || "";

  if (!projectId || !clientEmail || !privateKeyRaw.trim()) {
    return null;
  }

  const privateKey = normalizePrivateKey(privateKeyRaw);
  if (!privateKey.includes("PRIVATE KEY")) {
    return null;
  }

  return { projectId, clientEmail, privateKey };
}

function resolveDatabaseId(): string {
  const raw = (process.env.FIREBASE_DATABASE_ID || "").trim();
  if (!raw || raw === "(default)" || raw.toLowerCase() === "default") {
    return "(default)";
  }
  return raw;
}

/**
 * Returns non-sensitive status metadata about server-side Firebase Admin configuration.
 * Never exposes private keys or client emails.
 */
export function getFirebaseAdminStatus(): FirebaseAdminConfigStatus {
  const fromJson = parseServiceAccountFromJsonEnv();
  const databaseId = resolveDatabaseId();
  if (fromJson) {
    return {
      configured: true,
      source: "service_account_json",
      projectId: fromJson.projectId || "",
      databaseId,
    };
  }
  const fromSplit = parseServiceAccountFromSplitEnv();
  if (fromSplit) {
    return {
      configured: true,
      source: "split_env",
      projectId: fromSplit.projectId || "",
      databaseId,
    };
  }
  return {
    configured: false,
    source: "missing",
    projectId: (process.env.FIREBASE_PROJECT_ID || "").trim(),
    databaseId,
  };
}

let cachedDb: Firestore | null = null;

function getOrInitAdminApp(): App | null {
  const existing = getApps().find((candidate) => candidate.name === ADMIN_APP_NAME);
  if (existing) return existing;

  const serviceAccount = parseServiceAccountFromJsonEnv() || parseServiceAccountFromSplitEnv();
  if (!serviceAccount) return null;

  try {
    return initializeApp(
      {
        credential: cert(serviceAccount),
        projectId: serviceAccount.projectId,
      },
      ADMIN_APP_NAME
    );
  } catch {
    const retry = getApps().find((candidate) => candidate.name === ADMIN_APP_NAME);
    return retry || null;
  }
}

/**
 * Returns a singleton Firestore Admin instance targeting the configured user-owned
 * Firebase Spark project (e.g. `daymark-store`).
 * Returns `null` when server-side env vars are not yet configured.
 */
export function getFirebaseAdminDb(): Firestore | null {
  if (cachedDb) return cachedDb;
  const app = getOrInitAdminApp();
  if (!app) return null;

  const databaseId = resolveDatabaseId();
  cachedDb = databaseId === "(default)" ? getFirestore(app) : getFirestore(app, databaseId);
  return cachedDb;
}

export function getAdminAppForScript(): App | null {
  return getOrInitAdminApp() || (getApps().length ? getApp() : null);
}

export function sanitizeDocId(raw: string, maxLen = 120): string {
  return String(raw || "")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, maxLen) || `evt_${Date.now()}`;
}
