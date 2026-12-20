import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
}

export interface ApiResponse {
  statusCode: number;
  setHeader: (name: string, value: string) => void;
  end: (chunk?: string) => void;
}

export interface RazorpayServerConfig {
  configured: boolean;
  keyId: string;
  keySecret: string;
  mode: "test" | "live";
  usedLegacyNames: boolean;
}

export function getRazorpayConfig(): RazorpayServerConfig {
  const stdId = (process.env.RAZORPAY_KEY_ID || "").trim();
  const stdSecret = (process.env.RAZORPAY_KEY_SECRET || "").trim();
  const legacyId = (process.env.key_id || "").trim();
  const legacySecret = (process.env.key_secret || "").trim();

  const keyId = stdId || legacyId;
  const keySecret = stdSecret || legacySecret;
  const configured = Boolean(keyId && keySecret);
  const mode: "test" | "live" = keyId.startsWith("rzp_live_") ? "live" : "test";
  const usedLegacyNames = Boolean((!stdId && legacyId) || (!stdSecret && legacySecret));

  return { configured, keyId, keySecret, mode, usedLegacyNames };
}

function getHeader(req: ApiRequest, name: string): string {
  const val = req.headers[name.toLowerCase()];
  if (Array.isArray(val)) return val[0] || "";
  return typeof val === "string" ? val : "";
}

export function sendJson(res: ApiResponse, status: number, body: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

export function applyCors(req: ApiRequest, res: ApiResponse): boolean {
  const origin = getHeader(req, "origin");
  const host = getHeader(req, "x-forwarded-host") || getHeader(req, "host");
  const allowedOrigins = new Set<string>(["https://coffee-day-mark.vercel.app"]);

  if (host) {
    allowedOrigins.add(`https://${host}`);
    if (host.startsWith("localhost") || host.startsWith("127.0.0.1")) {
      allowedOrigins.add(`http://${host}`);
    }
  }

  if (origin && allowedOrigins.has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if ((req.method || "").toUpperCase() === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return true;
  }
  return false;
}

export async function readJsonBody(req: ApiRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  if (typeof req.body === "string") {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  if (!req.on) return {};

  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const maxBytes = 64 * 1024;

    req.on!("data", (chunk: unknown) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        reject(new Error("Request payload too large."));
        return;
      }
      chunks.push(buf);
    });
    req.on!("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {});
      } catch {
        reject(new Error("Invalid JSON payload."));
      }
    });
    req.on!("error", (err: unknown) => {
      reject(err instanceof Error ? err : new Error("Could not read request body."));
    });
  });
}

// ---------- Firebase ID Token Verification (Zero-IAM Public X.509 Certs) ----------

const FIREBASE_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

let cachedProjectId = "";
let cachedCerts: Record<string, string> = {};
let cachedCertsExpiresAt = 0;

function getFirebaseProjectId(): string {
  if (cachedProjectId) return cachedProjectId;
  const fromEnv = (process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || "").trim();
  if (fromEnv) {
    cachedProjectId = fromEnv;
    return cachedProjectId;
  }
  try {
    const cfgPath = path.resolve(process.cwd(), "firebase-applet-config.json");
    const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8")) as { projectId?: string };
    if (parsed.projectId) {
      cachedProjectId = parsed.projectId;
      return cachedProjectId;
    }
  } catch {
    /* fallback below */
  }
  throw new Error("Firebase project ID is not configured on the server.");
}

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  if (Date.now() < cachedCertsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(FIREBASE_CERTS_URL);
  if (!resp.ok) {
    throw new Error("Unable to fetch Firebase authentication certificates.");
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get("cache-control") || "";
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3_600_000;
  cachedCerts = certs;
  cachedCertsExpiresAt = Date.now() + ttlMs;
  return cachedCerts;
}

function base64UrlDecode(segment: string): Buffer {
  const normalized = segment.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4;
  return Buffer.from(pad ? normalized + "=".repeat(4 - pad) : normalized, "base64");
}

export interface VerifiedCaller {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export async function verifyFirebaseCaller(req: ApiRequest): Promise<VerifiedCaller> {
  const authHeader = getHeader(req, "authorization");
  if (!authHeader.startsWith("Bearer ")) {
    throw new Error("Sign in required before starting payment.");
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid authentication token.");
  }

  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  };
  try {
    header = JSON.parse(base64UrlDecode(parts[0]).toString("utf8"));
    payload = JSON.parse(base64UrlDecode(parts[1]).toString("utf8"));
  } catch {
    throw new Error("Malformed authentication token.");
  }

  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("Unsupported authentication token format.");
  }

  const certs = await getGooglePublicCerts();
  const cert = certs[header.kid];
  if (!cert) {
    throw new Error("Authentication certificate expired. Please sign in again.");
  }

  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  const signatureOk = verifier.verify(cert, base64UrlDecode(parts[2]));
  if (!signatureOk) {
    throw new Error("Authentication signature verification failed.");
  }

  const projectId = getFirebaseProjectId();
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) {
    throw new Error("Authentication token audience mismatch.");
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error("Authentication token issuer mismatch.");
  }
  if (!payload.sub || typeof payload.sub !== "string" || payload.sub.length > 128) {
    throw new Error("Authentication token missing user identifier.");
  }
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
    throw new Error("Your session expired. Please sign in again.");
  }
  if (typeof payload.iat !== "number" || payload.iat > nowSec + 120) {
    throw new Error("Invalid authentication timestamp.");
  }
  if (payload.email_verified !== true) {
    throw new Error("Please verify your email address before paying online.");
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === "string" ? payload.email : "",
    emailVerified: true,
  };
}

export function buildRazorpayAuthHeader(keyId: string, keySecret: string): string {
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString("base64")}`;
}

export function verifyRazorpaySignature(
  orderId: string,
  paymentId: string,
  signature: string,
  keySecret: string
): boolean {
  if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expectedHex = crypto
    .createHmac("sha256", keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = Buffer.from(signature, "hex");
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}
