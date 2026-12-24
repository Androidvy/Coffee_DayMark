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
  webhookSecret: string;
  mode: "test" | "live";
  usedLegacyNames: boolean;
}

export function getRazorpayConfig(): RazorpayServerConfig {
  const stdId = (process.env.RAZORPAY_KEY_ID || "").trim();
  const stdSecret = (process.env.RAZORPAY_KEY_SECRET || "").trim();
  const legacyId = (process.env.key_id || "").trim();
  const legacySecret = (process.env.key_secret || "").trim();
  const stdWebhook = (process.env.RAZORPAY_WEBHOOK_SECRET || "").trim();
  const legacyWebhook = (
    process.env.razorpay_webhook_secret ||
    process.env.webhook_secret ||
    ""
  ).trim();
  const webhookSecret = stdWebhook || legacyWebhook;

  const keyId = stdId || legacyId;
  const keySecret = stdSecret || legacySecret;
  const configured = Boolean(keyId && keySecret);
  const mode: "test" | "live" = keyId.startsWith("rzp_live_") ? "live" : "test";
  const usedLegacyNames = Boolean(
    (!stdId && legacyId) || (!stdSecret && legacySecret) || (!stdWebhook && legacyWebhook)
  );

  return { configured, keyId, keySecret, webhookSecret, mode, usedLegacyNames };
}

export function getRequestHeader(req: ApiRequest, name: string): string {
  const val = req.headers[name.toLowerCase()];
  if (Array.isArray(val)) return val[0] || "";
  return typeof val === "string" ? val : "";
}

function getHeader(req: ApiRequest, name: string): string {
  return getRequestHeader(req, name);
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

export async function readRawBody(req: ApiRequest, maxBytes = 128 * 1024): Promise<string> {
  if (typeof req.body === "string") {
    if (Buffer.byteLength(req.body, "utf8") > maxBytes) {
      throw new Error("Request payload too large.");
    }
    return req.body;
  }
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > maxBytes) {
      throw new Error("Request payload too large.");
    }
    return req.body.toString("utf8");
  }
  if (req.body && typeof req.body === "object") {
    return JSON.stringify(req.body);
  }
  if (!req.on) return "";

  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;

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
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on!("error", (err: unknown) => {
      reject(err instanceof Error ? err : new Error("Could not read request body."));
    });
  });
}

export async function readJsonBody(req: ApiRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) {
    return req.body as Record<string, unknown>;
  }
  const raw = (await readRawBody(req, 64 * 1024)).trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    throw new Error("Invalid JSON payload.");
  }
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

export interface FetchRetryOptions {
  timeoutMs?: number;
  retries?: number;
  retryDelaysMs?: number[];
}

export async function fetchWithTimeoutAndRetry(
  url: string,
  init: RequestInit = {},
  options: FetchRetryOptions = {}
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? 12_000;
  const retryDelaysMs = options.retryDelaysMs ?? [500, 1200];
  const maxRetries = options.retries ?? retryDelaysMs.length;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { ...init, signal: controller.signal });
      clearTimeout(timer);
      const isRetryableStatus =
        resp.status === 408 || resp.status === 429 || (resp.status >= 500 && resp.status <= 504);
      if (isRetryableStatus && attempt < maxRetries) {
        const delay = retryDelaysMs[attempt] ?? retryDelaysMs[retryDelaysMs.length - 1] ?? 1000;
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      return resp;
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (attempt >= maxRetries) {
        throw err;
      }
      const delay = retryDelaysMs[attempt] ?? retryDelaysMs[retryDelaysMs.length - 1] ?? 1000;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Upstream request timed out.");
}

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  if (Date.now() < cachedCertsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetchWithTimeoutAndRetry(FIREBASE_CERTS_URL, {}, { timeoutMs: 10_000, retries: 2 });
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
  authTime?: number;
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
    auth_time?: number;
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
    authTime: typeof payload.auth_time === "number" ? payload.auth_time : undefined,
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

export function verifyRazorpayWebhookSignature(
  rawBody: string,
  signature: string,
  webhookSecret: string
): boolean {
  if (!webhookSecret || !/^[a-f0-9]{64}$/i.test(signature.trim())) return false;
  const expectedHex = crypto
    .createHmac("sha256", webhookSecret)
    .update(rawBody, "utf8")
    .digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = Buffer.from(signature.trim(), "hex");
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function normalizeGatewayMethod(raw: unknown): "UPI" | "Card" | "Netbanking" | "Wallet" | "EMI" | "Online" {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "upi") return "UPI";
  if (val === "card" || val === "credit_card" || val === "debit_card") return "Card";
  if (val === "netbanking" || val === "net_banking") return "Netbanking";
  if (val === "wallet") return "Wallet";
  if (val === "emi" || val === "cardless_emi" || val === "paylater") return "EMI";
  return "Online";
}

export function sanitizeFailureReason(raw: unknown): string {
  return String(raw ?? "")
    .replace(/\b(?:\d[ -]*?){12,19}\b/g, "[redacted]")
    .replace(/\b(?:cvv|cvc|pin|otp)\s*[:=-]?\s*\d{3,8}\b/gi, "[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

export interface RazorpayPaymentDetailInput {
  method?: string;
  vpa?: string;
  bank?: string;
  wallet?: string;
  card?: {
    type?: string;
    network?: string;
  };
  upi?: {
    vpa?: string;
  };
  acquirer_data?: {
    upi_transaction_id?: string;
    rrn?: string;
    bank_transaction_id?: string;
    auth_code?: string;
  };
}

export interface SafeRazorpayPaymentDetails {
  method: "UPI" | "Card" | "Netbanking" | "Wallet" | "EMI" | "Online";
  paymentMethodDetail: string;
  methodProvider: string;
  transactionRef: string;
}

const UPI_HANDLE_TO_APP: ReadonlyArray<[RegExp, string]> = [
  [/@(okaxis|okhdfcbank|okicici|oksbi|okbizaxis)$/i, "Google Pay"],
  [/@(ybl|ibl|axl)$/i, "PhonePe"],
  [/@(paytm|ptsbi|pthdfc|ptaxis|ptyes|ptsb)$/i, "Paytm"],
];

function formatWalletName(raw: string): string {
  const key = raw.trim().toLowerCase();
  const known: Record<string, string> = {
    paytm: "Paytm",
    phonepe: "PhonePe",
    amazonpay: "Amazon Pay",
    mobikwik: "MobiKwik",
    freecharge: "Freecharge",
    olamoney: "Ola Money",
    airtelmoney: "Airtel Money",
    jiomoney: "JioMoney",
    payzapp: "PayZapp",
  };
  if (known[key]) return known[key];
  return key ? key.charAt(0).toUpperCase() + key.slice(1).slice(0, 30) : "";
}

/**
 * Derives exact customer-facing payment method labels from Razorpay's official
 * response without ever persisting sensitive card data, CVV, UPI PIN, or full VPAs.
 * Never guesses a UPI app when the handle is absent or unrecognized.
 */
export function extractSafeRazorpayPaymentDetails(
  entity: RazorpayPaymentDetailInput | null | undefined
): SafeRazorpayPaymentDetails {
  const rawMethod = String(entity?.method || "").trim().toLowerCase();
  const method = normalizeGatewayMethod(rawMethod);
  const acq = entity?.acquirer_data;
  const rawRef =
    acq?.upi_transaction_id || acq?.rrn || acq?.bank_transaction_id || acq?.auth_code || "";
  const transactionRef = String(rawRef)
    .replace(/[^A-Za-z0-9_.:/-]/g, "")
    .trim()
    .slice(0, 64);

  if (method === "UPI") {
    const vpa = String(entity?.vpa || entity?.upi?.vpa || "").trim();
    let appLabel = "";
    if (vpa.includes("@")) {
      const handle = vpa.slice(vpa.lastIndexOf("@"));
      for (const [pattern, label] of UPI_HANDLE_TO_APP) {
        if (pattern.test(handle)) {
          appLabel = label;
          break;
        }
      }
    }
    return {
      method: "UPI",
      paymentMethodDetail: appLabel || "UPI",
      methodProvider: appLabel,
      transactionRef,
    };
  }

  if (method === "Card") {
    const cardType = String(entity?.card?.type || "").trim().toLowerCase();
    const cardNetwork = String(entity?.card?.network || "")
      .replace(/[^A-Za-z0-9 -]/g, "")
      .trim()
      .slice(0, 32);
    const paymentMethodDetail =
      cardType === "credit"
        ? "Credit Card"
        : cardType === "debit"
          ? "Debit Card"
          : "Card";
    return {
      method: "Card",
      paymentMethodDetail,
      methodProvider: cardNetwork,
      transactionRef,
    };
  }

  if (method === "Netbanking") {
    const bankCode = String(entity?.bank || "")
      .replace(/[^A-Za-z0-9 -]/g, "")
      .trim()
      .slice(0, 32);
    return {
      method: "Netbanking",
      paymentMethodDetail: "Net Banking",
      methodProvider: bankCode,
      transactionRef,
    };
  }

  if (method === "Wallet") {
    const walletName = formatWalletName(String(entity?.wallet || ""));
    return {
      method: "Wallet",
      paymentMethodDetail: "Wallet",
      methodProvider: walletName,
      transactionRef,
    };
  }

  if (method === "EMI") {
    return {
      method: "EMI",
      paymentMethodDetail: "EMI",
      methodProvider: "",
      transactionRef,
    };
  }

  return {
    method: "Online",
    paymentMethodDetail: "Online",
    methodProvider: "",
    transactionRef,
  };
}


