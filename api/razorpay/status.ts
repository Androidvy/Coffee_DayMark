import {
  applyCors,
  getRazorpayConfig,
  sendJson,
  type ApiRequest,
  type ApiResponse,
} from "../_razorpayHelpers.js";
import { getFirebaseAdminStatus } from "../_firebaseAdmin.js";

export default function handler(req: ApiRequest, res: ApiResponse): void {
  if (applyCors(req, res)) return;
  if ((req.method || "").toUpperCase() !== "GET") {
    sendJson(res, 405, { error: "Method not allowed." });
    return;
  }

  const config = getRazorpayConfig();
  const adminStatus = getFirebaseAdminStatus();
  sendJson(res, 200, {
    configured: config.configured,
    mode: config.configured ? config.mode : null,
    keyId: config.configured ? config.keyId : null,
    webhookConfigured: Boolean(config.webhookSecret),
    firebaseAdminConfigured: adminStatus.configured,
    firebaseProjectId: adminStatus.projectId || null,
  });
}
