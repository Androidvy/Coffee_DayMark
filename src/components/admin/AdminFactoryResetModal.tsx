import { useCallback, useEffect, useMemo, useState } from "react";
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  type User,
} from "firebase/auth";
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  KeyRound,
  Loader2,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import type {
  FactoryResetBackupResponse,
  FactoryResetPreviewResponse,
  FactoryResetReportRecord,
  FactoryResetSelection,
} from "../../../shared/factoryResetTypes";
import { googleProvider } from "../../lib/firebase";
import { formatPrice } from "../../data/products";
import { formatIstDateTime, NOT_AVAILABLE } from "../../utils/dateTime";
import {
  computeSha256HexBrowser,
  createFactoryResetBackupApi,
  executeFactoryResetApi,
  previewFactoryResetApi,
  triggerJsonBackupDownload,
} from "../../services/factoryResetApi";

const CONFIRM_PHRASE = "DELETE TEST DATA";

interface AdminFactoryResetModalProps {
  user: User;
  onClose: () => void;
  onResetComplete: (report: FactoryResetReportRecord) => void;
}

type ModalStep = "preview" | "backup" | "reauth" | "confirm" | "report";

export function AdminFactoryResetModal({
  user,
  onClose,
  onResetComplete,
}: AdminFactoryResetModalProps) {
  const [step, setStep] = useState<ModalStep>("preview");
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [preview, setPreview] = useState<FactoryResetPreviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Selection state (test orders & test payments ON by default; everything ambiguous OFF by default)
  const [includeTestOrders, setIncludeTestOrders] = useState(true);
  const [includeTestPayments, setIncludeTestPayments] = useState(true);
  const [selectedLegacyOrderIds, setSelectedLegacyOrderIds] = useState<Set<string>>(new Set());
  const [selectedCodOrderIds, setSelectedCodOrderIds] = useState<Set<string>>(new Set());
  const [selectedReviewIds, setSelectedReviewIds] = useState<Set<string>>(new Set());
  const [selectedCustomerUids, setSelectedCustomerUids] = useState<Set<string>>(new Set());

  // Backup verification state
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [backup, setBackup] = useState<FactoryResetBackupResponse | null>(null);
  const [backupVerifiedHash, setBackupVerifiedHash] = useState<string | null>(null);

  // Re-auth state
  const [reauthing, setReauthing] = useState(false);
  const [reauthPassword, setReauthPassword] = useState("");
  const [reauthDoneAt, setReauthDoneAt] = useState<number | null>(null);

  // Confirmation #1 & #2 state
  const [ackBackupSaved, setAckBackupSaved] = useState(false);
  const [ackTestOnly, setAckTestOnly] = useState(false);
  const [confirmPhrase, setConfirmPhrase] = useState("");

  // Execution & Report state
  const [executing, setExecuting] = useState(false);
  const [report, setReport] = useState<FactoryResetReportRecord | null>(null);

  const hasPasswordProvider = useMemo(
    () => user.providerData.some((p) => p.providerId === "password"),
    [user.providerData]
  );
  const hasGoogleProvider = useMemo(
    () => user.providerData.some((p) => p.providerId === "google.com"),
    [user.providerData]
  );

  const invalidateBackupAndConfirmations = useCallback(() => {
    setBackup(null);
    setBackupVerifiedHash(null);
    setAckBackupSaved(false);
    setAckTestOnly(false);
    setConfirmPhrase("");
  }, []);

  const loadPreview = useCallback(async () => {
    setLoadingPreview(true);
    setError(null);
    invalidateBackupAndConfirmations();
    try {
      const token = await user.getIdToken(true);
      const data = await previewFactoryResetApi(token);
      setPreview(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to scan test data right now.");
    } finally {
      setLoadingPreview(false);
    }
  }, [user, invalidateBackupAndConfirmations]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  const selection: FactoryResetSelection = useMemo(
    () => ({
      includeTestOrders,
      includeTestPayments,
      includeUnmarkedLegacyOrderIds: Array.from(selectedLegacyOrderIds),
      includeCodOrderIds: Array.from(selectedCodOrderIds),
      includeReviewIds: Array.from(selectedReviewIds),
      includeCustomerUids: Array.from(selectedCustomerUids),
    }),
    [
      includeTestOrders,
      includeTestPayments,
      selectedLegacyOrderIds,
      selectedCodOrderIds,
      selectedReviewIds,
      selectedCustomerUids,
    ]
  );

  const estimatedSelectedCount = useMemo(() => {
    if (!preview) return 0;
    return (
      (includeTestOrders ? preview.counts.testOrders + preview.counts.activityLogsForTestOrders : 0) +
      (includeTestPayments ? preview.counts.testPayments : 0) +
      selectedLegacyOrderIds.size +
      selectedCodOrderIds.size +
      selectedReviewIds.size +
      selectedCustomerUids.size
    );
  }, [
    preview,
    includeTestOrders,
    includeTestPayments,
    selectedLegacyOrderIds.size,
    selectedCodOrderIds.size,
    selectedReviewIds.size,
    selectedCustomerUids.size,
  ]);

  const toggleInSet = (
    setter: React.Dispatch<React.SetStateAction<Set<string>>>,
    id: string
  ) => {
    invalidateBackupAndConfirmations();
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCreateAndVerifyBackup = async () => {
    setCreatingBackup(true);
    setError(null);
    invalidateBackupAndConfirmations();
    try {
      const token = await user.getIdToken(true);
      const res = await createFactoryResetBackupApi(token, selection);
      const computedHash = await computeSha256HexBrowser(res.backupPayloadJson);
      if (computedHash !== res.sha256.toLowerCase()) {
        throw new Error(
          "Backup integrity verification failed (SHA-256 mismatch). Deletion remains locked."
        );
      }
      triggerJsonBackupDownload(res.filename, res.backupPayloadJson);
      setBackup(res);
      setBackupVerifiedHash(computedHash);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create verified backup.");
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleRedownloadBackup = () => {
    if (!backup) return;
    triggerJsonBackupDownload(backup.filename, backup.backupPayloadJson);
  };

  const handleReauthGoogle = async () => {
    setReauthing(true);
    setError(null);
    try {
      await reauthenticateWithPopup(user, googleProvider);
      await user.getIdToken(true);
      setReauthDoneAt(Date.now());
      setStep("confirm");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Google re-authentication failed. Please try again."
      );
    } finally {
      setReauthing(false);
    }
  };

  const handleReauthPassword = async () => {
    if (!user.email) {
      setError("Admin email is unavailable for password re-authentication.");
      return;
    }
    if (!reauthPassword.trim()) {
      setError("Enter your current admin password to re-authenticate.");
      return;
    }
    setReauthing(true);
    setError(null);
    try {
      const cred = EmailAuthProvider.credential(user.email, reauthPassword);
      await reauthenticateWithCredential(user, cred);
      await user.getIdToken(true);
      setReauthPassword("");
      setReauthDoneAt(Date.now());
      setStep("confirm");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Password verification failed. Please check and retry."
      );
    } finally {
      setReauthing(false);
    }
  };

  const isReauthFresh = Boolean(reauthDoneAt && Date.now() - reauthDoneAt < 4.5 * 60 * 1000);
  const canExecute =
    Boolean(backup) &&
    Boolean(backupVerifiedHash) &&
    backupVerifiedHash === backup?.sha256.toLowerCase() &&
    isReauthFresh &&
    ackBackupSaved &&
    ackTestOnly &&
    confirmPhrase.trim() === CONFIRM_PHRASE &&
    !executing;

  const handleExecuteReset = async () => {
    if (!backup || !backupVerifiedHash) return;
    setExecuting(true);
    setError(null);
    try {
      const freshToken = await user.getIdToken(true);
      const res = await executeFactoryResetApi(freshToken, {
        selection,
        backupVerificationToken: backup.verificationToken,
        backupSha256: backupVerifiedHash,
        confirmationPhrase: confirmPhrase.trim(),
        acknowledgedBackupSaved: ackBackupSaved,
        acknowledgedTestOnly: ackTestOnly,
      });
      setReport(res.report);
      setStep("report");
      onResetComplete(res.report);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Factory Reset failed.");
    } finally {
      setExecuting(false);
    }
  };

  const steps: Array<{ id: ModalStep; label: string }> = [
    { id: "preview", label: "1. Preview" },
    { id: "backup", label: "2. Backup" },
    { id: "reauth", label: "3. Re-Auth" },
    { id: "confirm", label: "4. Confirm" },
    { id: "report", label: "5. Report" },
  ];

  const activeIdx = steps.findIndex((s) => s.id === step);

  return (
    <div
      className="admin-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="factoryResetModalTitle"
      onClick={(e) => {
        if (e.target === e.currentTarget && !executing && !creatingBackup && !reauthing) {
          onClose();
        }
      }}
    >
      <div className="admin-modal-card" style={{ maxWidth: 720, maxHeight: "90vh", overflowY: "auto" }}>
        <div className="admin-modal-head">
          <div>
            <p className="admin-modal-kicker">Admin only · Test data cleanup</p>
            <h2 className="admin-modal-title" id="factoryResetModalTitle">
              Factory Reset — Test Data Only
            </h2>
          </div>
          <button
            type="button"
            className="admin-icon-btn"
            aria-label="Close Factory Reset dialog"
            disabled={executing || creatingBackup || reauthing}
            onClick={onClose}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className="admin-modal-body space-y-4">
          {/* Step Progress Strip */}
          <div className="flex flex-wrap gap-2 border-b border-black/10 pb-3">
            {steps.map((s, idx) => (
              <span
                key={s.id}
                className={`text-xs font-semibold px-2.5 py-1 rounded ${
                  idx === activeIdx
                    ? "bg-[#2C241B] text-[#FAF7F2]"
                    : idx < activeIdx
                      ? "bg-[#E6EFE9] text-[#2F5A41]"
                      : "bg-black/5 text-[#5C5546]"
                }`}
              >
                {s.label}
              </span>
            ))}
          </div>

          {preview?.razorpayServerMode === "live" && step !== "report" && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-400 bg-amber-50 p-3 text-sm text-amber-950">
              <AlertTriangle size={18} className="shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
              <div>
                <strong>Live Razorpay keys are active on the server.</strong> All{" "}
                <code>mode: live</code> orders and payments are hard-blocked and will never be
                deleted by Factory Reset. Double-check every item below before continuing.
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-900">
              {error}
            </div>
          )}

          {/* STEP 1: PREVIEW */}
          {step === "preview" && (
            <div className="space-y-4">
              {loadingPreview ? (
                <div className="flex items-center gap-2 py-8 justify-center text-sm text-[#5C5546]">
                  <Loader2 size={18} className="admin-spin" aria-hidden="true" />
                  <span>Scanning Firestore test records (read-only)…</span>
                </div>
              ) : preview ? (
                <>
                  <p className="text-sm text-[#5C5546] mb-0">
                    Scanned on <strong>{formatIstDateTime(preview.scannedAtIso)}</strong>. Nothing
                    has been modified or deleted.
                  </p>

                  {/* Auto-selected test records */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <label className="flex items-start gap-2.5 rounded-lg border border-black/15 bg-white p-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeTestOrders}
                        onChange={(e) => {
                          invalidateBackupAndConfirmations();
                          setIncludeTestOrders(e.target.checked);
                        }}
                        className="mt-1"
                      />
                      <div className="text-sm">
                        <strong>Test Orders ({preview.counts.testOrders})</strong>
                        <p className="text-xs text-[#5C5546] mb-0">
                          Tagged <code>razorpayMode: test</code> (failed, pending, cancelled,
                          captured) + {preview.counts.activityLogsForTestOrders} activity logs.
                        </p>
                      </div>
                    </label>

                    <label className="flex items-start gap-2.5 rounded-lg border border-black/15 bg-white p-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={includeTestPayments}
                        onChange={(e) => {
                          invalidateBackupAndConfirmations();
                          setIncludeTestPayments(e.target.checked);
                        }}
                        className="mt-1"
                      />
                      <div className="text-sm">
                        <strong>Test Payments ({preview.counts.testPayments})</strong>
                        <p className="text-xs text-[#5C5546] mb-0">
                          Tagged <code>mode: test</code> + linked webhook (
                          {preview.counts.linkedWebhookEvents}) &amp; email logs (
                          {preview.counts.linkedEmailOutbox}).
                        </p>
                      </div>
                    </label>
                  </div>

                  {/* Protected Guarantee Box */}
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-emerald-950 mb-1.5">
                      <ShieldCheck size={16} aria-hidden="true" />
                      <span>
                        Protected — Will NOT Be Deleted ({preview.counts.protectedProducts}{" "}
                        products · {preview.counts.protectedLiveOrders} live orders ·{" "}
                        {preview.counts.protectedLivePayments} live payments)
                      </span>
                    </div>
                    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs text-emerald-900 pl-4 list-disc mb-0">
                      {preview.protectedItems.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  {/* Optional: Unmarked legacy orders */}
                  {preview.unmarkedLegacyOrders.length > 0 && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-3 space-y-2">
                      <p className="text-sm font-semibold text-amber-950 mb-0">
                        Optional — Unmarked Prepaid Orders ({preview.unmarkedLegacyOrders.length})
                      </p>
                      <p className="text-xs text-amber-900 mb-0">
                        Older orders without a <code>razorpayMode</code> tag. Unchecked by default
                        for safety — tick only test orders you recognize.
                      </p>
                      <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                        {preview.unmarkedLegacyOrders.map((o) => (
                          <label
                            key={o.id}
                            className="flex items-center justify-between gap-2 text-xs bg-white rounded border border-amber-200 px-2.5 py-1.5 cursor-pointer"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={selectedLegacyOrderIds.has(o.id)}
                                onChange={() => toggleInSet(setSelectedLegacyOrderIds, o.id)}
                              />
                              <strong className="shrink-0">{o.orderNumber}</strong>
                              <span className="truncate text-[#5C5546]">{o.email}</span>
                            </span>
                            <span className="shrink-0 text-[#5C5546]">
                              {formatPrice(o.finalTotal)} · {o.paymentStatus || o.orderStatus}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Optional: COD orders */}
                  {preview.codOrders.length > 0 && (
                    <div className="rounded-lg border border-black/15 bg-white p-3 space-y-2">
                      <p className="text-sm font-semibold mb-0">
                        Optional — COD Orders ({preview.codOrders.length})
                      </p>
                      <p className="text-xs text-[#5C5546] mb-0">
                        Unchecked by default so real COD orders are never deleted. Tick only test
                        COD orders.
                      </p>
                      <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                        {preview.codOrders.map((o) => (
                          <label
                            key={o.id}
                            className="flex items-center justify-between gap-2 text-xs rounded border border-black/10 px-2.5 py-1.5 cursor-pointer"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={selectedCodOrderIds.has(o.id)}
                                onChange={() => toggleInSet(setSelectedCodOrderIds, o.id)}
                              />
                              <strong className="shrink-0">{o.orderNumber}</strong>
                              <span className="truncate text-[#5C5546]">{o.email}</span>
                            </span>
                            <span className="shrink-0 text-[#5C5546]">
                              {formatPrice(o.finalTotal)} · {o.paymentStatus}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Optional: Reviews */}
                  {preview.reviews.length > 0 && (
                    <div className="rounded-lg border border-black/15 bg-white p-3 space-y-2">
                      <p className="text-sm font-semibold mb-0">
                        Optional — Select Test Reviews ({preview.reviews.length})
                      </p>
                      <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
                        {preview.reviews.map((r) => (
                          <label
                            key={r.id}
                            className="flex items-center justify-between gap-2 text-xs rounded border border-black/10 px-2.5 py-1.5 cursor-pointer"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={selectedReviewIds.has(r.id)}
                                onChange={() => toggleInSet(setSelectedReviewIds, r.id)}
                              />
                              <strong className="shrink-0">{r.author}</strong>
                              <span className="truncate text-[#5C5546]">
                                {r.productName} · “{r.title}”
                              </span>
                            </span>
                            <span className="shrink-0">{r.rating}★</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Optional: Test Customer Profile Docs (Auth accounts NEVER touched) */}
                  {preview.selectableCustomers.length > 0 && (
                    <div className="rounded-lg border border-black/15 bg-white p-3 space-y-2">
                      <p className="text-sm font-semibold mb-0">
                        Optional — Test Customer Profile Docs ({preview.selectableCustomers.length})
                      </p>
                      <p className="text-xs text-[#5C5546] mb-0">
                        Deletes only Firestore profile docs, saved addresses, and cart items. Admin
                        accounts, live buyers, and all Firebase Authentication logins are never
                        deleted.
                      </p>
                      <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
                        {preview.selectableCustomers.map((c) => (
                          <label
                            key={c.uid}
                            className="flex items-center justify-between gap-2 text-xs rounded border border-black/10 px-2.5 py-1.5 cursor-pointer"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={selectedCustomerUids.has(c.uid)}
                                onChange={() => toggleInSet(setSelectedCustomerUids, c.uid)}
                              />
                              <strong className="truncate">{c.email || c.uid}</strong>
                            </span>
                            <span className="shrink-0 text-[#5C5546]">
                              {c.testOrderCount} test ord · {c.addressCount} addr
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-black/10">
                    <span className="text-xs text-[#5C5546]">
                      Selected estimate: <strong>{estimatedSelectedCount}</strong> test records
                      (linked webhook &amp; email logs calculated during backup).
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className="acct-btn acct-btn-outline"
                        onClick={() => void loadPreview()}
                      >
                        Rescan
                      </button>
                      <button
                        type="button"
                        className="acct-btn acct-btn-primary"
                        disabled={estimatedSelectedCount === 0}
                        onClick={() => setStep("backup")}
                      >
                        Continue to Backup
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    className="acct-btn acct-btn-outline"
                    onClick={() => void loadPreview()}
                  >
                    Retry scan
                  </button>
                </div>
              )}
            </div>
          )}

          {/* STEP 2: MANDATORY BACKUP & SHA-256 VERIFICATION */}
          {step === "backup" && (
            <div className="space-y-4">
              <div className="rounded-lg border border-black/15 bg-white p-4 space-y-2">
                <div className="flex items-center gap-2 font-semibold text-sm">
                  <Database size={16} aria-hidden="true" />
                  <span>Step 2: Create &amp; Verify Backup Before Reset</span>
                </div>
                <p className="text-xs text-[#5C5546] mb-0">
                  A complete JSON snapshot of <strong>only</strong> the selected test records will be
                  generated on the server, downloaded to your device, and verified byte-for-byte
                  with a SHA-256 checksum. Deletion stays locked until this backup is verified.
                </p>

                {!backup ? (
                  <button
                    type="button"
                    className="acct-btn acct-btn-primary mt-2"
                    disabled={creatingBackup}
                    onClick={() => void handleCreateAndVerifyBackup()}
                  >
                    {creatingBackup ? (
                      <Loader2 size={15} className="admin-spin" aria-hidden="true" />
                    ) : (
                      <Download size={15} aria-hidden="true" />
                    )}
                    <span>
                      {creatingBackup ? "Creating & verifying backup…" : "Create & Verify Backup"}
                    </span>
                  </button>
                ) : (
                  <div className="mt-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 space-y-1.5 text-xs text-emerald-950">
                    <div className="flex items-center gap-2 font-semibold">
                      <CheckCircle2 size={15} aria-hidden="true" />
                      <span>Backup verified &amp; downloaded: {backup.filename}</span>
                    </div>
                    <p className="mb-0">
                      Total records backed up: <strong>{backup.documentCount}</strong> (
                      {backup.counts.orders} orders, {backup.counts.payments} payments,{" "}
                      {backup.counts.activityLogs} activity logs, {backup.counts.webhookEvents}{" "}
                      webhook logs, {backup.counts.emailOutbox} email logs, {backup.counts.reviews}{" "}
                      reviews, {backup.counts.customerProfiles} customer profiles)
                    </p>
                    <p className="mb-0 font-mono break-all">SHA-256: {backup.sha256}</p>
                    <p className="mb-0 text-emerald-800">
                      Verification token expires:{" "}
                      {formatIstDateTime(backup.expiresAtIso) || NOT_AVAILABLE}
                    </p>
                    <button
                      type="button"
                      className="underline font-semibold mt-1"
                      onClick={handleRedownloadBackup}
                    >
                      Download backup JSON again
                    </button>
                  </div>
                )}
              </div>

              <div className="flex justify-between gap-2 pt-2 border-t border-black/10">
                <button
                  type="button"
                  className="acct-btn acct-btn-outline"
                  onClick={() => setStep("preview")}
                >
                  Back
                </button>
                <button
                  type="button"
                  className="acct-btn acct-btn-primary"
                  disabled={!backup || !backupVerifiedHash || backup.documentCount === 0}
                  onClick={() => setStep("reauth")}
                >
                  Continue to Admin Re-Auth
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: ADMIN RE-AUTHENTICATION */}
          {step === "reauth" && (
            <div className="space-y-4">
              <div className="rounded-lg border border-black/15 bg-white p-4 space-y-3">
                <div className="flex items-center gap-2 font-semibold text-sm">
                  <KeyRound size={16} aria-hidden="true" />
                  <span>Step 3: Re-Authenticate as Admin</span>
                </div>
                <p className="text-xs text-[#5C5546] mb-0">
                  Signed in as <strong>{user.email}</strong>. The server requires a fresh
                  re-authentication within the last 5 minutes before permitting any test data
                  deletion.
                </p>

                {hasGoogleProvider && (
                  <button
                    type="button"
                    className="acct-btn acct-btn-primary"
                    disabled={reauthing}
                    onClick={() => void handleReauthGoogle()}
                  >
                    {reauthing ? (
                      <Loader2 size={15} className="admin-spin" aria-hidden="true" />
                    ) : (
                      <ShieldCheck size={15} aria-hidden="true" />
                    )}
                    <span>{reauthing ? "Verifying…" : "Verify with Google Sign-In"}</span>
                  </button>
                )}

                {hasPasswordProvider && (
                  <div className="space-y-2 pt-2 border-t border-black/10">
                    <label className="ck-label" htmlFor="factoryResetReauthPwd">
                      Confirm your admin password
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <input
                        id="factoryResetReauthPwd"
                        type="password"
                        className="ck-input flex-1 min-w-[200px]"
                        placeholder="Enter current password"
                        value={reauthPassword}
                        onChange={(e) => setReauthPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        className="acct-btn acct-btn-primary"
                        disabled={reauthing || !reauthPassword.trim()}
                        onClick={() => void handleReauthPassword()}
                      >
                        {reauthing ? "Verifying…" : "Verify password"}
                      </button>
                    </div>
                  </div>
                )}

                {!hasGoogleProvider && !hasPasswordProvider && (
                  <p className="text-xs text-red-700 mb-0">
                    No supported re-authentication provider detected for this account. Sign out and
                    sign back in to refresh your session.
                  </p>
                )}
              </div>

              <div className="flex justify-between gap-2 pt-2 border-t border-black/10">
                <button
                  type="button"
                  className="acct-btn acct-btn-outline"
                  onClick={() => setStep("backup")}
                >
                  Back
                </button>
                <button
                  type="button"
                  className="acct-btn acct-btn-primary"
                  disabled={!isReauthFresh}
                  onClick={() => setStep("confirm")}
                >
                  Continue to Confirmation
                </button>
              </div>
            </div>
          )}

          {/* STEP 4: TWO-STEP CONFIRMATION */}
          {step === "confirm" && backup && (
            <div className="space-y-4">
              <div className="rounded-lg border border-red-200 bg-red-50/70 p-4 space-y-3">
                <div className="flex items-center gap-2 font-semibold text-sm text-red-950">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <span>Step 4: Final Two-Step Confirmation</span>
                </div>
                <p className="text-xs text-red-900 mb-0">
                  You are about to permanently delete <strong>{backup.documentCount}</strong> verified
                  test records ({backup.counts.orders} orders, {backup.counts.payments} payments,{" "}
                  {backup.counts.activityLogs} activity logs, {backup.counts.webhookEvents} webhook
                  logs, {backup.counts.emailOutbox} email logs, {backup.counts.reviews} reviews,{" "}
                  {backup.counts.customerProfiles} customer profiles). Products, images, stock,
                  accounts, settings, and live records remain untouched.
                </p>

                {/* Confirmation 1 */}
                <div className="space-y-2 rounded bg-white border border-red-200 p-3 text-xs">
                  <p className="font-semibold text-red-950 mb-1">Confirmation 1 of 2</p>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ackBackupSaved}
                      onChange={(e) => setAckBackupSaved(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I confirm the verified backup file (<code>{backup.filename}</code>) is safely
                      downloaded on my device.
                    </span>
                  </label>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ackTestOnly}
                      onChange={(e) => setAckTestOnly(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I understand this permanently deletes the {backup.documentCount} selected test
                      records and cannot be undone automatically.
                    </span>
                  </label>
                </div>

                {/* Confirmation 2 */}
                <div className="space-y-1.5">
                  <label className="ck-label text-red-950" htmlFor="factoryResetConfirmPhrase">
                    Confirmation 2 of 2 — Type <strong>{CONFIRM_PHRASE}</strong> exactly
                  </label>
                  <input
                    id="factoryResetConfirmPhrase"
                    type="text"
                    className="ck-input"
                    autoComplete="off"
                    placeholder={CONFIRM_PHRASE}
                    value={confirmPhrase}
                    onChange={(e) => setConfirmPhrase(e.target.value)}
                  />
                </div>
              </div>

              <div className="flex justify-between gap-2 pt-2 border-t border-black/10">
                <button
                  type="button"
                  className="acct-btn acct-btn-outline"
                  disabled={executing}
                  onClick={() => setStep("reauth")}
                >
                  Back
                </button>
                <button
                  type="button"
                  className="btn-pill btn-pill-danger"
                  disabled={!canExecute}
                  aria-busy={executing}
                  onClick={() => void handleExecuteReset()}
                >
                  {executing ? (
                    <Loader2 size={15} className="admin-spin" aria-hidden="true" />
                  ) : (
                    <Trash2 size={15} aria-hidden="true" />
                  )}
                  <span>{executing ? "Deleting test records…" : "Execute Factory Reset"}</span>
                </button>
              </div>
            </div>
          )}

          {/* STEP 5: RESET REPORT */}
          {step === "report" && report && (
            <div className="space-y-4">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 space-y-2 text-sm text-emerald-950">
                <div className="flex items-center gap-2 font-semibold">
                  <CheckCircle2 size={18} aria-hidden="true" />
                  <span>Factory Reset Completed</span>
                </div>
                <p className="text-xs mb-0">
                  Executed on{" "}
                  <strong>{formatIstDateTime(report.executedAtIso) || NOT_AVAILABLE}</strong> by{" "}
                  <strong>{report.adminEmail}</strong>.
                </p>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
                <div className="rounded-lg border border-black/10 bg-white p-3">
                  <div className="text-xs text-[#5C5546]">Deleted Test Orders</div>
                  <div className="text-xl font-semibold">{report.deletedOrdersCount}</div>
                </div>
                <div className="rounded-lg border border-black/10 bg-white p-3">
                  <div className="text-xs text-[#5C5546]">Deleted Test Payments</div>
                  <div className="text-xl font-semibold">{report.deletedPaymentsCount}</div>
                </div>
                <div className="rounded-lg border border-black/10 bg-white p-3">
                  <div className="text-xs text-[#5C5546]">Total Deleted Records</div>
                  <div className="text-xl font-semibold">{report.totalDeletedRecords}</div>
                </div>
                <div className="rounded-lg border border-black/10 bg-white p-3">
                  <div className="text-xs text-[#5C5546]">Activity Logs</div>
                  <div className="font-semibold">{report.deletedActivityCount}</div>
                </div>
                <div className="rounded-lg border border-black/10 bg-white p-3">
                  <div className="text-xs text-[#5C5546]">Webhook / Email Logs</div>
                  <div className="font-semibold">
                    {report.deletedWebhookEventsCount} / {report.deletedEmailOutboxCount}
                  </div>
                </div>
                <div className="rounded-lg border border-black/10 bg-white p-3">
                  <div className="text-xs text-[#5C5546]">Reviews / Profiles</div>
                  <div className="font-semibold">
                    {report.deletedReviewsCount} / {report.deletedCustomerProfilesCount}
                  </div>
                </div>
              </div>

              <div className="text-xs text-[#5C5546] space-y-1">
                <p className="mb-0">
                  Reset ID: <code>{report.resetId}</code>
                </p>
                <p className="mb-0 break-all">
                  Verified Backup SHA-256: <code>{report.backupSha256}</code>
                </p>
                <p className="mb-0">
                  Protected records preserved: <strong>{report.skippedProtectedCount}</strong>{" "}
                  (products, admins, live orders &amp; payments).
                </p>
              </div>

              <div className="flex justify-end pt-2 border-t border-black/10">
                <button type="button" className="acct-btn acct-btn-primary" onClick={onClose}>
                  Done
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
