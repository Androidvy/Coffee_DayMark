export const PENDING_AUTH_ACTION_KEY = "daymark-pending-auth-action";
const PENDING_TTL_MS = 15 * 60 * 1000;

export interface PendingAddToCartAction {
  type: "add_to_cart";
  productId: string;
  productName?: string;
  qty: number;
  toastText?: string;
  returnTo: string;
  createdAt: number;
}

export type PendingAuthAction = PendingAddToCartAction;

const ALLOWED_REDIRECT_PATHS = new Set([
  "/",
  "/shop",
  "/product",
  "/approach",
  "/cart",
  "/checkout",
  "/order-confirmation",
  "/payment-recovery",
  "/pages/shipping",
  "/account",
  "/admin",
  "/admin/shipping",
]);

export function sanitizeRedirectPath(raw: string | null | undefined): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return "";
  }
  if (/[\r\n]/.test(trimmed)) return "";
  try {
    const parsed = new URL(trimmed, "https://daymark.local");
    if (parsed.origin !== "https://daymark.local") return "";
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    if (!ALLOWED_REDIRECT_PATHS.has(pathname)) return "";
    return `${pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "";
  }
}

export function isAdminRoutePath(path: string): boolean {
  const clean = path.split("?")[0].split("#")[0].replace(/\/+$/, "") || "/";
  return clean === "/admin" || clean === "/admin/shipping";
}

export function buildAuthRouteUrl(mode: "login" | "signup", redirectTo?: string): string {
  const base = mode === "login" ? "/login" : "/signup";
  const safe = sanitizeRedirectPath(redirectTo);
  if (!safe) return base;
  return `${base}?redirect=${encodeURIComponent(safe)}`;
}

export function savePendingAuthAction(action: Omit<PendingAddToCartAction, "createdAt">): void {
  try {
    const payload: PendingAddToCartAction = {
      ...action,
      returnTo: sanitizeRedirectPath(action.returnTo) || "/shop",
      qty: Math.max(1, Math.min(99, Math.floor(action.qty || 1))),
      createdAt: Date.now(),
    };
    window.sessionStorage.setItem(PENDING_AUTH_ACTION_KEY, JSON.stringify(payload));
  } catch {
    /* sessionStorage unavailable */
  }
}

export function peekPendingAuthAction(): PendingAuthAction | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_AUTH_ACTION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingAuthAction>;
    if (
      parsed.type !== "add_to_cart" ||
      typeof parsed.productId !== "string" ||
      !parsed.productId.trim() ||
      typeof parsed.createdAt !== "number"
    ) {
      window.sessionStorage.removeItem(PENDING_AUTH_ACTION_KEY);
      return null;
    }
    if (Date.now() - parsed.createdAt > PENDING_TTL_MS) {
      window.sessionStorage.removeItem(PENDING_AUTH_ACTION_KEY);
      return null;
    }
    return {
      type: "add_to_cart",
      productId: parsed.productId,
      productName: typeof parsed.productName === "string" ? parsed.productName : undefined,
      qty: Math.max(1, Math.min(99, Math.floor(Number(parsed.qty) || 1))),
      toastText: typeof parsed.toastText === "string" ? parsed.toastText : undefined,
      returnTo: sanitizeRedirectPath(parsed.returnTo) || "/shop",
      createdAt: parsed.createdAt,
    };
  } catch {
    return null;
  }
}

export function consumePendingAuthAction(): PendingAuthAction | null {
  const action = peekPendingAuthAction();
  clearPendingAuthAction();
  return action;
}

export function clearPendingAuthAction(): void {
  try {
    window.sessionStorage.removeItem(PENDING_AUTH_ACTION_KEY);
  } catch {
    /* sessionStorage unavailable */
  }
}
