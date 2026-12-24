import {
  applyCors,
  readJsonBody,
  sendJson,
  verifyFirebaseCaller,
  type ApiRequest,
  type ApiResponse,
} from "../_razorpayHelpers.js";
import { getFirebaseAdminDb } from "../_firebaseAdmin.js";
import {
  fetchFactoryResetHistory,
  getFactoryResetServerMode,
  runFactoryResetBackup,
  runFactoryResetExecute,
  runFactoryResetPreview,
} from "../_factoryResetEngine.js";

const ADMIN_BOOTSTRAP_EMAIL = "sivaprakashpalraj@gmail.com";

async function isAuthorizedAdmin(
  db: FirebaseFirestore.Firestore,
  caller: { uid: string; email: string }
): Promise<boolean> {
  const extraAdminEmails = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const allowedEmails = new Set([ADMIN_BOOTSTRAP_EMAIL, ...extraAdminEmails]);
  if (allowedEmails.has(caller.email.toLowerCase())) return true;

  try {
    const adminDoc = await db.collection("admins").doc(caller.uid).get();
    return adminDoc.exists;
  } catch {
    return false;
  }
}

/**
 * Admin-only Factory Reset (Test Data Only) serverless route.
 * Multiplexes history (GET), preview, backup, and execute (POST) into a single
 * Vercel Hobby function so the project stays within the 12-function free limit.
 */
export default async function handler(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (applyCors(req, res)) return;

  const method = (req.method || "").toUpperCase();
  if (method !== "GET" && method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }

  let caller;
  try {
    caller = await verifyFirebaseCaller(req);
  } catch (err) {
    sendJson(res, 401, {
      error: err instanceof Error ? err.message : "Authentication failed.",
    });
    return;
  }

  const db = getFirebaseAdminDb();
  if (!db) {
    sendJson(res, 503, {
      error:
        "Server-side Firebase Admin access is not configured yet. Set FIREBASE_SERVICE_ACCOUNT_JSON (or split FIREBASE_* env vars) on Vercel.",
    });
    return;
  }

  const allowed = await isAuthorizedAdmin(db, caller);
  if (!allowed) {
    sendJson(res, 403, {
      error: "Administrator privileges are required to access Factory Reset.",
    });
    return;
  }

  if (method === "GET") {
    try {
      const reports = await fetchFactoryResetHistory(db, 20);
      sendJson(res, 200, {
        ok: true,
        razorpayServerMode: getFactoryResetServerMode(),
        reports,
      });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : "Unable to load Factory Reset history.",
      });
    }
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { error: err instanceof Error ? err.message : "Invalid JSON body." });
    return;
  }

  const action = typeof body.action === "string" ? body.action.trim().toLowerCase() : "";

  try {
    if (action === "preview") {
      const preview = await runFactoryResetPreview(db);
      sendJson(res, 200, preview as unknown as Record<string, unknown>);
      return;
    }

    if (action === "backup") {
      const backup = await runFactoryResetBackup(
        db,
        { uid: caller.uid, email: caller.email },
        body.selection
      );
      sendJson(res, 200, backup as unknown as Record<string, unknown>);
      return;
    }

    if (action === "execute") {
      const report = await runFactoryResetExecute(
        db,
        { uid: caller.uid, email: caller.email, authTime: caller.authTime },
        {
          selection: body.selection,
          backupVerificationToken:
            typeof body.backupVerificationToken === "string" ? body.backupVerificationToken : "",
          backupSha256: typeof body.backupSha256 === "string" ? body.backupSha256 : "",
          confirmationPhrase:
            typeof body.confirmationPhrase === "string" ? body.confirmationPhrase : "",
          acknowledgedBackupSaved: body.acknowledgedBackupSaved === true,
          acknowledgedTestOnly: body.acknowledgedTestOnly === true,
        }
      );
      sendJson(res, 200, { ok: true, report });
      return;
    }

    sendJson(res, 400, { error: "Unsupported Factory Reset action." });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Factory Reset request failed.";
    const isUserValidation =
      /re-authentication|confirmation|backup|checksum|selection|mismatch|expired|protected|no eligible|new test records/i.test(
        msg
      );
    sendJson(res, isUserValidation ? 400 : 500, { error: msg });
  }
}
