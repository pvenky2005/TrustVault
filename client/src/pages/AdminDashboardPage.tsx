import { FileText, History, Share2, Users } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { AuditActionBadge } from '../components/Badges';
import { AuditIntegrity, AuditVerifyBanner } from '../components/AuditVerifyBanner';
import { useAuth } from '../context/AuthContext';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { api, getApiErrorMessage } from '../services/api';
import { formatDateTime, formatFileSize, formatShortMime, truncateHash } from '../utils/format';

interface AdminOverview {
  stats: {
    totalUsers: number;
    totalDocuments: number;
    activeShares: number;
    totalAuditLogs: number;
  };
  integrity: AuditIntegrity;
}

interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: string;
  isActive: boolean;
  createdAt: string;
  documentCount: number;
  receivedShareCount: number;
}

interface AdminDoc {
  id: string;
  originalFileName: string;
  mimeType: string;
  fileSize: number;
  createdAt: string;
  owner: { name: string; email: string };
  activeShareCount: number;
}

interface AdminAudit {
  id: string;
  sequence: string;
  action: string;
  actor: { name: string; email: string };
  documentName: string | null;
  timestamp: string;
  currentHash: string;
}

export function AdminDashboardPage() {
  const { user: currentUser } = useAuth();
  const [tab, setTab] = useState<'users' | 'documents' | 'audit'>('audit');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [docs, setDocs] = useState<AdminDoc[]>([]);
  const [audits, setAudits] = useState<AdminAudit[]>([]);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ovRes, usersRes, docsRes, auditRes] = await Promise.all([
        api.get<AdminOverview>('/admin/overview'),
        api.get<{ items: AdminUser[] }>('/admin/users?page=1&limit=25'),
        api.get<{ items: AdminDoc[] }>('/admin/documents?page=1&limit=25'),
        api.get<{ items: AdminAudit[] }>('/admin/audit?page=1&limit=30'),
      ]);
      setOverview(ovRes.data);
      setUsers(usersRes.data.items);
      setDocs(docsRes.data.items);
      setAudits(auditRes.data.items);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Administrator privileges required'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleVerify = async () => {
    setVerifying(true);
    try {
      const res = await api.get<{ integrity: AuditIntegrity }>('/audit/verify');
      setOverview((prev) => (prev ? { ...prev, integrity: res.data.integrity } : prev));
    } finally {
      setVerifying(false);
    }
  };

  const handleToggleUserStatus = async (target: AdminUser) => {
    setError(null);
    try {
      const action = target.isActive ? 'suspend' : 'activate';
      await api.post(`/admin/users/${target.id}/${action}`);
      await loadAll();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to update user status'));
    }
  };

  return (
    <DashboardLayout
      title="Admin Security Console"
      subtitle="System-wide telemetry, user governance, and global tamper-evident audit inspection"
    >
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {error}
        </div>
      )}

      {overview && (
        <AuditVerifyBanner
          integrity={overview.integrity}
          verifying={verifying}
          onVerify={handleVerify}
        />
      )}

      <div className="grid gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-slate-500">
            Users <Users className="h-4 w-4 text-indigo-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-indigo-950">
            {overview?.stats.totalUsers ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-slate-500">
            Documents <FileText className="h-4 w-4 text-indigo-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-indigo-950">
            {overview?.stats.totalDocuments ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-slate-500">
            Active Shares <Share2 className="h-4 w-4 text-emerald-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-indigo-950">
            {overview?.stats.activeShares ?? 0}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold uppercase text-slate-500">
            Audit Entries <History className="h-4 w-4 text-amber-600" />
          </div>
          <p className="mt-2 text-2xl font-bold text-indigo-950">
            {overview?.stats.totalAuditLogs ?? 0}
          </p>
        </div>
      </div>

      <div className="flex gap-2 border-b border-slate-200">
        {(['audit', 'users', 'documents'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`px-4 py-2.5 text-xs font-semibold capitalize border-b-2 transition-colors ${
              tab === t
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {t === 'audit' ? 'System Audit Trail' : t === 'users' ? 'Registered Users' : 'All Documents'}
          </button>
        ))}
      </div>

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading admin console...</div>
        ) : tab === 'users' ? (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Owned Docs</th>
                  <th className="px-4 py-3">Received Shares</th>
                  <th className="px-4 py-3">Joined</th>
                  <th className="px-4 py-3 text-right">Governance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="px-4 py-3 font-semibold text-slate-800">{u.name}</td>
                    <td className="px-4 py-3 text-slate-600">{u.email}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                          u.role === 'ADMIN'
                            ? 'bg-indigo-950 text-white'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {u.role}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          u.isActive
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {u.isActive ? 'ACTIVE' : 'SUSPENDED'}
                      </span>
                    </td>
                    <td className="px-4 py-3">{u.documentCount}</td>
                    <td className="px-4 py-3">{u.receivedShareCount}</td>
                    <td className="px-4 py-3 text-slate-500">{formatDateTime(u.createdAt)}</td>
                    <td className="px-4 py-3 text-right">
                      {u.id !== currentUser?.id && (
                        <button
                          type="button"
                          onClick={() => handleToggleUserStatus(u)}
                          className={`rounded px-2.5 py-1 text-[11px] font-semibold border ${
                            u.isActive
                              ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          }`}
                        >
                          {u.isActive ? 'Suspend' : 'Reactivate'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : tab === 'documents' ? (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">File Name</th>
                  <th className="px-4 py-3">Owner</th>
                  <th className="px-4 py-3">Format</th>
                  <th className="px-4 py-3">Size</th>
                  <th className="px-4 py-3">Active Shares</th>
                  <th className="px-4 py-3">Uploaded</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {docs.map((d) => (
                  <tr key={d.id}>
                    <td className="px-4 py-3 font-semibold text-indigo-950">{d.originalFileName}</td>
                    <td className="px-4 py-3 text-slate-600">{d.owner.email}</td>
                    <td className="px-4 py-3">{formatShortMime(d.mimeType)}</td>
                    <td className="px-4 py-3">{formatFileSize(d.fileSize)}</td>
                    <td className="px-4 py-3">{d.activeShareCount}</td>
                    <td className="px-4 py-3 text-slate-500">{formatDateTime(d.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">#</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Document</th>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {audits.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-3 font-mono text-slate-400">{a.sequence}</td>
                    <td className="px-4 py-3">
                      <AuditActionBadge action={a.action} />
                    </td>
                    <td className="px-4 py-3 text-slate-700">{a.actor.email}</td>
                    <td className="px-4 py-3 text-slate-700">{a.documentName || '—'}</td>
                    <td className="px-4 py-3 text-slate-500">{formatDateTime(a.timestamp)}</td>
                    <td className="px-4 py-3 font-mono text-slate-500">
                      {truncateHash(a.currentHash)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
