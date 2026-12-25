export type AuthSessionErrorCode =
  | "AUTH_LOGGED_OUT"
  | "AUTH_ACCOUNT_DELETED"
  | "AUTH_ACCOUNT_DISABLED"
  | "AUTH_SESSION_INVALID"
  | "AUTH_UNVERIFIED"
  | "AUTH_UID_MISMATCH";

export class AuthSessionError extends Error {
  readonly code: AuthSessionErrorCode;

  constructor(code: AuthSessionErrorCode, message?: string) {
    super(message || getAuthSessionMessage(code));
    this.name = "AuthSessionError";
    this.code = code;
  }
}

export function getAuthSessionMessage(code: AuthSessionErrorCode): string {
  switch (code) {
    case "AUTH_ACCOUNT_DELETED":
      return "Your account no longer exists. Please create a new account to continue with DAYMARK.";
    case "AUTH_ACCOUNT_DISABLED":
      return "This account has been disabled. Please contact support or sign in with another account.";
    case "AUTH_SESSION_INVALID":
      return "Your session has expired or is no longer valid. Please sign in again.";
    case "AUTH_UNVERIFIED":
      return "Please verify your email address before placing an order.";
    case "AUTH_UID_MISMATCH":
      return "Your active account changed. Please sign in again to continue.";
    case "AUTH_LOGGED_OUT":
    default:
      return "Please sign in to continue.";
  }
}

export function getAuthReasonParam(code: AuthSessionErrorCode): string {
  switch (code) {
    case "AUTH_ACCOUNT_DELETED":
      return "deleted";
    case "AUTH_ACCOUNT_DISABLED":
      return "disabled";
    case "AUTH_SESSION_INVALID":
    case "AUTH_UID_MISMATCH":
      return "expired";
    default:
      return "";
  }
}

export function getLoginNoticeFromReason(reason: string | null): string | null {
  switch (reason) {
    case "deleted":
      return getAuthSessionMessage("AUTH_ACCOUNT_DELETED");
    case "disabled":
      return getAuthSessionMessage("AUTH_ACCOUNT_DISABLED");
    case "expired":
      return getAuthSessionMessage("AUTH_SESSION_INVALID");
    default:
      return null;
  }
}

export function extractFirebaseErrorCode(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : "";
}

/**
 * Classifies Firebase Auth errors indicating a deleted, disabled, expired,
 * revoked, or otherwise invalid user session. Returns null for unrelated errors
 * such as transient offline/network failures.
 */
export function classifyInvalidAuthError(error: unknown): AuthSessionError | null {
  if (error instanceof AuthSessionError) {
    return error.code === "AUTH_UNVERIFIED" ? null : error;
  }

  const code = extractFirebaseErrorCode(error).toLowerCase();
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error || "").toLowerCase();

  if (
    code === "auth/user-not-found" ||
    msg.includes("auth/user-not-found") ||
    msg.includes("user_not_found")
  ) {
    return new AuthSessionError("AUTH_ACCOUNT_DELETED");
  }

  if (
    code === "auth/user-disabled" ||
    msg.includes("auth/user-disabled") ||
    msg.includes("user_disabled")
  ) {
    return new AuthSessionError("AUTH_ACCOUNT_DISABLED");
  }

  if (
    code === "auth/user-token-expired" ||
    code === "auth/invalid-user-token" ||
    code === "auth/token-expired" ||
    code === "auth/user-token-revoked" ||
    code === "auth/id-token-revoked" ||
    code === "auth/id-token-expired" ||
    code === "auth/requires-recent-login" ||
    code === "auth/invalid-refresh-token" ||
    code === "auth/session-cookie-expired" ||
    code === "auth/session-cookie-revoked" ||
    msg.includes("auth/user-token-expired") ||
    msg.includes("auth/invalid-user-token") ||
    msg.includes("token_expired") ||
    msg.includes("invalid_id_token") ||
    msg.includes("invalid_refresh_token") ||
    msg.includes("user-token-expired") ||
    msg.includes("invalid-user-token") ||
    msg.includes("id-token-revoked") ||
    msg.includes("user-token-revoked")
  ) {
    return new AuthSessionError("AUTH_SESSION_INVALID");
  }

  return null;
}

export function isInvalidAuthSessionError(error: unknown): boolean {
  return classifyInvalidAuthError(error) !== null;
}

export function isAuthNetworkError(error: unknown): boolean {
  const code = extractFirebaseErrorCode(error).toLowerCase();
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error || "").toLowerCase();
  return code === "auth/network-request-failed" || msg.includes("network-request-failed");
}

/**
 * Clears all user-specific browser session caches when a user signs out or
 * their Firebase Auth account is deleted/disabled/invalidated.
 */
export function clearLocalAuthSessionData(): void {
  try {
    window.localStorage.removeItem("daymark-cart");
    window.localStorage.removeItem("daymark-cart-owner");
    window.localStorage.removeItem("daymark-cart-pending");
    window.localStorage.removeItem("daymark-cleared-orders");
    window.localStorage.removeItem("daymark-last-order");
    window.sessionStorage.removeItem("daymark-pending-auth-action");
  } catch {
    /* storage unavailable */
  }
}

export function buildInvalidSessionLoginUrl(
  redirectPath: string,
  code?: AuthSessionErrorCode
): string {
  const params = new URLSearchParams();
  if (redirectPath && redirectPath.startsWith("/") && !redirectPath.startsWith("//")) {
    params.set("redirect", redirectPath);
  }
  const reason = code ? getAuthReasonParam(code) : "";
  if (reason) {
    params.set("reason", reason);
  }
  const qs = params.toString();
  return qs ? `/login?${qs}` : "/login";
}
