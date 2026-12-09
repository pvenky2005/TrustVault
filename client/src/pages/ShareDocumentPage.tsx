import { AlertCircle, ArrowLeft, CheckCircle2, Search, ShieldOff, UserPlus } from 'lucide-react';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PermissionBadge } from '../components/Badges';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { api, getApiErrorMessage } from '../services/api';
import { formatDateTime } from '../utils/format';

interface UserMatch {
  id: string;
  name: string;
  email: string;
}

interface ShareRecord {
  id: string;
  permission: 'VIEW' | 'DOWNLOAD';
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  sharedWithUser: { id: string; name: string; email: string };
}

export function ShareDocumentPage() {
  const { id } = useParams<{ id: string }>();

  const [docName, setDocName] = useState('Document');
  const [shares, setShares] = useState<ShareRecord[]>([]);
  const [emailQuery, setEmailQuery] = useState('');
  const [matches, setMatches] = useState<UserMatch[]>([]);
  const [selectedUser, setSelectedUser] = useState<UserMatch | null>(null);
  const [permission, setPermission] = useState<'VIEW' | 'DOWNLOAD'>('VIEW');
  const [expiryHours, setExpiryHours] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const [docRes, sharesRes] = await Promise.all([
        api.get<{ document: { originalFileName: string } }>(`/documents/${id}`),
        api.get<{ shares: ShareRecord[] }>(`/documents/${id}/shares`),
      ]);
      setDocName(docRes.data.document.originalFileName);
      setShares(sharesRes.data.shares);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Only the document owner or an admin can manage sharing'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const q = emailQuery.trim();
    if (q.length < 2) {
      setMatches([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await api.get<{ users: UserMatch[] }>('/users/search', {
          params: { email: q },
        });
        setMatches(res.data.users);
      } catch {
        setMatches([]);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [emailQuery]);

  const handleShare = async (e: FormEvent) => {
    e.preventDefault();
    if (!id || !selectedUser) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const expiresAt = expiryHours
        ? new Date(Date.now() + Number(expiryHours) * 60 * 60 * 1000).toISOString()
        : null;
      await api.post(`/documents/${id}/shares`, {
        recipientUserId: selectedUser.id,
        permission,
        expiresAt,
      });
      setNotice(`Shared "${docName}" with ${selectedUser.email} (${permission}).`);
      setSelectedUser(null);
      setEmailQuery('');
      setExpiryHours('');
      setMatches([]);
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to share document'));
    } finally {
      setSubmitting(false);
    }
  };

  const handlePermissionChange = async (shareId: string, nextPerm: 'VIEW' | 'DOWNLOAD') => {
    if (!id) return;
    setError(null);
    setNotice(null);
    try {
      await api.patch(`/documents/${id}/shares/${shareId}`, { permission: nextPerm });
      setNotice(`Permission updated to ${nextPerm}.`);
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to update permission'));
    }
  };

  const handleRevoke = async (share: ShareRecord) => {
    if (!id) return;
    setError(null);
    setNotice(null);
    try {
      await api.post(`/documents/${id}/shares/${share.id}/revoke`);
      setNotice(`Access immediately revoked for ${share.sharedWithUser.email}.`);
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to revoke access'));
    }
  };

  const handleRevokeAll = async () => {
    if (!id) return;
    setError(null);
    setNotice(null);
    try {
      const res = await api.post<{ revokedCount: number }>(`/documents/${id}/shares/revoke-all`);
      setNotice(`Immediately revoked access for ${res.data.revokedCount} recipient(s).`);
      await loadData();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to revoke all shares'));
    }
  };

  const activeShares = shares.filter((s) => s.revokedAt === null);
  const revokedShares = shares.filter((s) => s.revokedAt !== null);

  return (
    <DashboardLayout
      title={`Share: ${docName}`}
      subtitle="Grant VIEW or DOWNLOAD access and revoke permissions immediately"
      actions={
        <Link
          to={`/documents/${id}`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Document
        </Link>
      }
    >
      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      {!loading && (
        <div className="grid gap-6 lg:grid-cols-5">
          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-6 shadow-xs h-fit">
            <h2 className="text-sm font-bold text-indigo-950 flex items-center gap-2 mb-4">
              <UserPlus className="h-4 w-4 text-indigo-600" />
              Grant Access
            </h2>

            <form onSubmit={handleShare} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Search Registered User by Email
                </label>
                <div className="relative">
                  <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    type="text"
                    value={emailQuery}
                    onChange={(e) => {
                      setEmailQuery(e.target.value);
                      setSelectedUser(null);
                    }}
                    placeholder="Type at least 2 characters..."
                    className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-indigo-600 focus:outline-none"
                  />
                </div>

                {matches.length > 0 && !selectedUser && (
                  <ul className="mt-2 max-h-40 overflow-auto rounded-lg border border-slate-200 divide-y divide-slate-100 bg-white">
                    {matches.map((u) => (
                      <li key={u.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedUser(u);
                            setEmailQuery(u.email);
                            setMatches([]);
                          }}
                          className="w-full px-3 py-2 text-left text-xs hover:bg-indigo-50"
                        >
                          <p className="font-semibold text-slate-800">{u.name}</p>
                          <p className="text-slate-500">{u.email}</p>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                {selectedUser && (
                  <div className="mt-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs text-indigo-900">
                    Selected: <strong>{selectedUser.name}</strong> ({selectedUser.email})
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Permission Level
                </label>
                <select
                  value={permission}
                  onChange={(e) => setPermission(e.target.value as 'VIEW' | 'DOWNLOAD')}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-600 focus:outline-none"
                >
                  <option value="VIEW">VIEW (Authenticated Preview Only)</option>
                  <option value="DOWNLOAD">DOWNLOAD (Preview &amp; Download Original)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Access Expiration (Optional)
                </label>
                <select
                  value={expiryHours}
                  onChange={(e) => setExpiryHours(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-600 focus:outline-none"
                >
                  <option value="">No automatic expiration</option>
                  <option value="1">1 Hour</option>
                  <option value="24">24 Hours</option>
                  <option value="168">7 Days</option>
                  <option value="720">30 Days</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={!selectedUser || submitting}
                className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {submitting ? 'Sharing...' : 'Share Document'}
              </button>
            </form>
          </div>

          <div className="lg:col-span-3 space-y-6">
            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="flex items-center justify-between gap-2 mb-4">
                <h2 className="text-sm font-bold text-indigo-950">
                  Active Recipients ({activeShares.length})
                </h2>
                {activeShares.length > 0 && (
                  <button
                    type="button"
                    onClick={handleRevokeAll}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <ShieldOff className="h-3.5 w-3.5" />
                    Revoke All
                  </button>
                )}
              </div>
              {activeShares.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No active shares. This document is currently private.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {activeShares.map((s) => (
                    <div
                      key={s.id}
                      className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div>
                        <p className="text-sm font-semibold text-slate-800">
                          {s.sharedWithUser.name}
                        </p>
                        <p className="text-xs text-slate-500">{s.sharedWithUser.email}</p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Shared {formatDateTime(s.createdAt)}
                          {s.expiresAt ? ` · Expires ${formatDateTime(s.expiresAt)}` : ' · No expiration'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          value={s.permission}
                          onChange={(e) =>
                            handlePermissionChange(s.id, e.target.value as 'VIEW' | 'DOWNLOAD')
                          }
                          aria-label={`Permission for ${s.sharedWithUser.email}`}
                          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700"
                        >
                          <option value="VIEW">VIEW</option>
                          <option value="DOWNLOAD">DOWNLOAD</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => handleRevoke(s)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                        >
                          <ShieldOff className="h-3.5 w-3.5" />
                          Revoke
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {revokedShares.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
                <h2 className="text-sm font-bold text-slate-700 mb-3">
                  Revoked History ({revokedShares.length})
                </h2>
                <div className="divide-y divide-slate-100">
                  {revokedShares.map((s) => (
                    <div key={s.id} className="flex items-center justify-between py-2.5 text-xs">
                      <div>
                        <span className="font-semibold text-slate-700">
                          {s.sharedWithUser.email}
                        </span>
                        <span className="ml-2 text-slate-400">
                          Revoked {s.revokedAt ? formatDateTime(s.revokedAt) : ''}
                        </span>
                      </div>
                      <PermissionBadge permission={s.permission} />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
