import type {
  FactoryResetBackupResponse,
  FactoryResetExecuteResponse,
  FactoryResetHistoryResponse,
  FactoryResetPreviewResponse,
  FactoryResetSelection,
} from "../../shared/factoryResetTypes";

const ENDPOINT = "/api/admin/factory-reset";

async function parseApiJson<T>(resp: Response): Promise<T> {
  const contentType = (resp.headers.get("content-type") || "").toLowerCase();
  const isJson = contentType.includes("application/json");
  let payload: Record<string, unknown> = {};
  if (isJson) {
    try {
      payload = (await resp.json()) as Record<string, unknown>;
    } catch {
      payload = {};
    }
  }
  if (!resp.ok) {
    if (resp.status === 404) {
      const host = typeof window !== "undefined" ? window.location.hostname : "";
      const isLiveVercel = host.endsWith("vercel.app");
      throw new Error(
        isLiveVercel
          ? "The Factory Reset API route (/api/admin/factory-reset) is not deployed yet on Vercel. Push your latest code to GitHub to trigger a Vercel deploy, then try again."
          : "Factory Reset runs on your Vercel backend and is unavailable inside this static preview (HTTP 404). Push your changes to GitHub to deploy to Vercel, then open Admin Panel → Account on https://coffee-day-mark.vercel.app."
      );
    }
    const errText =
      typeof payload.error === "string" && payload.error.trim()
        ? payload.error
        : `Factory Reset request failed (HTTP ${resp.status}).`;
    throw new Error(errText);
  }
  if (!isJson) {
    throw new Error(
      "Factory Reset backend returned an unexpected non-JSON response. Confirm the latest build is deployed on Vercel."
    );
  }
  return payload as T;
}

export async function fetchFactoryResetHistoryApi(
  idToken: string
): Promise<FactoryResetHistoryResponse> {
  const resp = await fetch(ENDPOINT, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
    cache: "no-store",
  });
  return parseApiJson<FactoryResetHistoryResponse>(resp);
}

export async function previewFactoryResetApi(
  idToken: string
): Promise<FactoryResetPreviewResponse> {
  const resp = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ action: "preview" }),
    cache: "no-store",
  });
  return parseApiJson<FactoryResetPreviewResponse>(resp);
}

export async function createFactoryResetBackupApi(
  idToken: string,
  selection: FactoryResetSelection
): Promise<FactoryResetBackupResponse> {
  const resp = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ action: "backup", selection }),
    cache: "no-store",
  });
  return parseApiJson<FactoryResetBackupResponse>(resp);
}

export async function executeFactoryResetApi(
  idToken: string,
  params: {
    selection: FactoryResetSelection;
    backupVerificationToken: string;
    backupSha256: string;
    confirmationPhrase: string;
    acknowledgedBackupSaved: boolean;
    acknowledgedTestOnly: boolean;
  }
): Promise<FactoryResetExecuteResponse> {
  const resp = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      action: "execute",
      ...params,
    }),
    cache: "no-store",
  });
  return parseApiJson<FactoryResetExecuteResponse>(resp);
}

/**
 * Computes SHA-256 hex digest in the browser using Web Crypto API to verify
 * that the downloaded backup JSON matches the server checksum byte-for-byte.
 */
export async function computeSha256HexBrowser(text: string): Promise<string> {
  const encoded = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function triggerJsonBackupDownload(filename: string, jsonText: string): void {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, "_") || "daymark-backup.json";
  const blob = new Blob([jsonText], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
}
