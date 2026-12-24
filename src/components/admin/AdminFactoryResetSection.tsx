import { useCallback, useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { RotateCcw, ShieldCheck, Loader2 } from "lucide-react";
import type {
  FactoryResetRazorpayMode,
  FactoryResetReportRecord,
} from "../../../shared/factoryResetTypes";
import { formatIstDateTime, NOT_AVAILABLE } from "../../utils/dateTime";
import { fetchFactoryResetHistoryApi } from "../../services/factoryResetApi";
import { AdminFactoryResetModal } from "./AdminFactoryResetModal";

interface AdminFactoryResetSectionProps {
  user: User;
  onResetComplete: (report: FactoryResetReportRecord) => void;
}

export function AdminFactoryResetSection({
  user,
  onResetComplete,
}: AdminFactoryResetSectionProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [reports, setReports] = useState<FactoryResetReportRecord[]>([]);
  const [serverMode, setServerMode] = useState<FactoryResetRazorpayMode | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    setHistoryError(null);
    try {
      const token = await user.getIdToken();
      const res = await fetchFactoryResetHistoryApi(token);
      setReports(res.reports || []);
      setServerMode(res.razorpayServerMode);
    } catch (err) {
      setHistoryError(
        err instanceof Error ? err.message : "Unable to load Factory Reset history."
      );
    } finally {
      setLoadingHistory(false);
    }
  }, [user]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  return (
    <div className="admin-panel space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="admin-panel-title flex items-center gap-2">
            <ShieldCheck size={18} aria-hidden="true" />
            <span>Factory Reset (Test Data Only)</span>
          </h2>
          <p className="admin-card-sub mb-0">
            Safely remove Razorpay test orders, test payments, linked activity/webhook/email logs,
            and optional selected test reviews or customer profile docs. Products, images, prices,
            stock, Admin accounts, Firebase Auth logins, settings, and live records are never
            deleted.
          </p>
          {serverMode && (
            <p className="text-xs text-[#5C5546] mt-1 mb-0">
              Current server Razorpay mode:{" "}
              <strong className={serverMode === "live" ? "text-amber-800" : "text-emerald-800"}>
                {serverMode === "live" ? "LIVE (live records hard-protected)" : "TEST MODE"}
              </strong>
            </p>
          )}
        </div>

        <button
          type="button"
          className="btn-pill btn-pill-danger shrink-0"
          onClick={() => setModalOpen(true)}
        >
          <RotateCcw size={15} aria-hidden="true" />
          <span>Reset Test Data</span>
        </button>
      </div>

      {/* Audit History */}
      <div className="border-t border-black/10 pt-3 space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold mb-0">Recent Factory Reset Reports</h3>
          <button
            type="button"
            className="text-xs underline text-[#5C5546]"
            onClick={() => void loadHistory()}
            disabled={loadingHistory}
          >
            Refresh
          </button>
        </div>

        {loadingHistory ? (
          <div className="flex items-center gap-2 text-xs text-[#5C5546] py-2">
            <Loader2 size={14} className="admin-spin" aria-hidden="true" />
            <span>Loading reset history…</span>
          </div>
        ) : historyError ? (
          <p className="text-xs text-amber-800 mb-0">{historyError}</p>
        ) : reports.length === 0 ? (
          <p className="text-xs text-[#5C5546] mb-0">
            No Factory Reset has been run yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-black/10 text-left text-[#5C5546]">
                  <th className="py-1.5 pr-3">Date &amp; Time (IST)</th>
                  <th className="py-1.5 pr-3">Admin</th>
                  <th className="py-1.5 pr-3">Orders</th>
                  <th className="py-1.5 pr-3">Payments</th>
                  <th className="py-1.5 pr-3">Total Records</th>
                  <th className="py-1.5">Backup SHA-256</th>
                </tr>
              </thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.resetId} className="border-b border-black/5">
                    <td className="py-1.5 pr-3 whitespace-nowrap">
                      {formatIstDateTime(r.executedAtIso) || NOT_AVAILABLE}
                    </td>
                    <td className="py-1.5 pr-3">{r.adminEmail}</td>
                    <td className="py-1.5 pr-3">{r.deletedOrdersCount}</td>
                    <td className="py-1.5 pr-3">{r.deletedPaymentsCount}</td>
                    <td className="py-1.5 pr-3 font-semibold">{r.totalDeletedRecords}</td>
                    <td className="py-1.5 font-mono">{r.backupSha256.slice(0, 12)}…</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modalOpen && (
        <AdminFactoryResetModal
          user={user}
          onClose={() => setModalOpen(false)}
          onResetComplete={(report) => {
            setReports((prev) => [report, ...prev]);
            onResetComplete(report);
          }}
        />
      )}
    </div>
  );
}
