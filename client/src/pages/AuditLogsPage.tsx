import { Download } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { AuditActionBadge } from '../components/Badges';
import { AuditIntegrity, AuditVerifyBanner } from '../components/AuditVerifyBanner';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { api, getApiErrorMessage } from '../services/api';
import { formatDateTime, truncateHash } from '../utils/format';

interface AuditRow {
  id: string;
  sequence: string;
  action: string;
  actor: { id: string; name: string; email: string; role: string };
  documentId: string | null;
  documentName: string | null;
  metadata: Record<string, unknown>;
  timestamp: string;
  previousHash: string;
  currentHash: string;
}

const ACTIONS = [
  '',
  'LOGIN',
  'UPLOAD',
  'SHARE',
  'REVOKE',
  'VIEW',
  'DOWNLOAD',
  'DELETE',
  'ACCOUNT_SUSPEND',
  'ACCOUNT_ACTIVATE',
];

export function AuditLogsPage() {
  const [items, setItems] = useState<AuditRow[]>([]);
  const [actionFilter, setActionFilter] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [integrity, setIntegrity] = useState<AuditIntegrity | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadIntegrity = useCallback(async () => {
    setVerifying(true);
    try {
      const res = await api.get<{ integrity: AuditIntegrity }>('/audit/verify');
      setIntegrity(res.data.integrity);
    } catch {
      // Keep UI resilient
    } finally {
      setVerifying(false);
    }
  }, []);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{
        items: AuditRow[];
        pagination: { page: number; totalPages: number };
      }>('/audit', {
        params: {
          page,
          limit: 15,
          action: actionFilter || undefined,
        },
      });
      setItems(res.data.items);
      setTotalPages(res.data.pagination.totalPages);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to fetch audit logs'));
    } finally {
      setLoading(false);
    }
  }, [page, actionFilter]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  useEffect(() => {
    void loadIntegrity();
  }, [loadIntegrity]);

  const handleExport = async (format: 'json' | 'csv') => {
    try {
      const res = await api.get<Blob>('/audit/export', {
        params: {
          format,
          action: actionFilter || undefined,
        },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vaultsecure-audit.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to export audit logs'));
    }
  };

  return (
    <DashboardLayout
      title="Tamper-Evident Audit Logs"
      subtitle="Append-only SHA-256 hash-chained ledger of security events on your documents and logins"
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => handleExport('json')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export JSON
          </button>
        </div>
      }
    >
      <AuditVerifyBanner integrity={integrity} verifying={verifying} onVerify={loadIntegrity} />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex items-center gap-2">
          <label className="text-xs font-semibold text-slate-600" htmlFor="action-filter">
            Filter by Action:
          </label>
          <select
            id="action-filter"
            value={actionFilter}
            onChange={(e) => {
              setPage(1);
              setActionFilter(e.target.value);
            }}
            className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="">All Events</option>
            {ACTIONS.filter(Boolean).map((act) => (
              <option key={act} value={act}>
                {act}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {error}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-left font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">#</th>
                <th className="px-4 py-3">Action</th>
                <th className="px-4 py-3">Actor</th>
                <th className="px-4 py-3">Document</th>
                <th className="px-4 py-3">Details</th>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3">Hash Chain</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Loading audit chain...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-500">
                    No matching audit records found.
                  </td>
                </tr>
              ) : (
                items.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-slate-400">{row.sequence}</td>
                    <td className="px-4 py-3">
                      <AuditActionBadge action={row.action} />
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-800">{row.actor.name}</p>
                      <p className="text-[11px] text-slate-500">{row.actor.email}</p>
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-700">
                      {row.documentName || '—'}
                    </td>
                    <td className="px-4 py-3 max-w-xs truncate font-mono text-[11px] text-slate-500">
                      {JSON.stringify(row.metadata)}
                    </td>
                    <td className="px-4 py-3 text-slate-500 whitespace-nowrap">
                      {formatDateTime(row.timestamp)}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {truncateHash(row.currentHash)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
            <span>
              Page {page} of {totalPages}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="rounded border border-slate-300 px-3 py-1 disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded border border-slate-300 px-3 py-1 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
