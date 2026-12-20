const RELOAD_STORAGE_KEY = "daymark-chunk-reload-at";
const RELOAD_COOLDOWN_MS = 15_000;

export function isDynamicImportError(error: unknown): boolean {
  if (!error) return false;
  const name = (error as { name?: unknown })?.name;
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : String((error as { message?: unknown })?.message ?? "");

  if (name === "ChunkLoadError") return true;

  const lower = message.toLowerCase();
  return (
    lower.includes("failed to fetch dynamically imported module") ||
    lower.includes("error loading dynamically imported module") ||
    lower.includes("importing a module script failed") ||
    lower.includes("loading chunk") ||
    lower.includes("loading css chunk") ||
    lower.includes("unable to preload css")
  );
}

/**
 * Triggers a single hard reload after a stale-chunk deploy mismatch.
 * Guarded by a short sessionStorage cooldown so offline users never hit reload loops.
 */
export function attemptChunkReloadOnce(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.sessionStorage.getItem(RELOAD_STORAGE_KEY);
    const lastAttempt = raw ? Number(raw) : 0;
    const now = Date.now();
    if (Number.isFinite(lastAttempt) && lastAttempt > 0 && now - lastAttempt < RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(RELOAD_STORAGE_KEY, String(now));
  } catch {
    /* sessionStorage blocked; fall through to reload */
  }
  window.location.reload();
  return true;
}

export function clearChunkReloadFlag(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(RELOAD_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

export function installChunkErrorHandlers(): void {
  if (typeof window === "undefined") return;
  window.addEventListener("vite:preloadError", (event) => {
    event.preventDefault();
    attemptChunkReloadOnce();
  });
}
