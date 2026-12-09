import { ArrowRight, FileText, History, Share2, Upload, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AuditActionBadge, PermissionBadge } from '../components/Badges';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { api, getApiErrorMessage } from '../services/api';
import { formatDateTime, formatFileSize, formatShortMime } from '../utils/format';

interface DashboardSummary {
  stats: {
    totalOwned: number;
    sharedWithOthers: number;
    sharedWithMe: number;
  };
  recentOwnedDocs: Array<{
    id: string;
    originalFileName: string;
    mimeType: string;
    fileSize: number;
    createdAt: string;
    activeShareCount: number;
  }>;
  recentSharedDocs: Array<{
    shareId: string;
    permission: string;
    sharedAt: string;
    owner: { id: string; name: string; email: string };
    document: { id: string; originalFileName: string; mimeType: string; fileSize: number };
  }>;
}

interface AuditItem {
  id: string;
  action: string;
  documentName: string | null;
  timestamp: string;
  actor: { name: string; email: string };
}

export function DashboardPage() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [auditEvents, setAuditEvents] = useState<AuditItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [sumRes, auditRes] = await Promise.all([
          api.get<DashboardSummary>('/documents/dashboard/summary'),
          api.get<{ items: AuditItem[] }>('/audit?page=1&limit=6'),
        ]);
        if (!active) return;
        setSummary(sumRes.data);
        setAuditEvents(auditRes.data.items);
      } catch (err) {
        if (!active) return;
        setError(getApiErrorMessage(err, 'Failed to load dashboard'));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  return (
    <DashboardLayout
      title="Security Dashboard"
      subtitle="Overview of your private documents, active shares, and recent audit activity"
      actions={
        <Link
          to="/upload"
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700"
        >
          <Upload className="h-3.5 w-3.5" />
          Upload Document
        </Link>
      }
    >
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-28 rounded-xl border border-slate-200 bg-white animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Documents Owned
                </span>
                <FileText className="h-5 w-5 text-indigo-600" />
              </div>
              <p className="mt-3 text-3xl font-bold text-indigo-950">
                {summary?.stats.totalOwned ?? 0}
              </p>
              <Link
                to="/documents"
                className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
              >
                Manage documents <ArrowRight className="h-3 w-3" />
              </Link>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Shared With Others
                </span>
                <Users className="h-5 w-5 text-emerald-600" />
              </div>
              <p className="mt-3 text-3xl font-bold text-indigo-950">
                {summary?.stats.sharedWithOthers ?? 0}
              </p>
              <p className="mt-2 text-xs text-slate-500">Owned documents with active recipients</p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Shared With Me
                </span>
                <Share2 className="h-5 w-5 text-amber-600" />
              </div>
              <p className="mt-3 text-3xl font-bold text-indigo-950">
                {summary?.stats.sharedWithMe ?? 0}
              </p>
              <Link
                to="/shared"
                className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
              >
                View shared files <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-bold text-indigo-950">Recent Owned Documents</h2>
                <Link to="/documents" className="text-xs font-semibold text-indigo-600">
                  View all
                </Link>
              </div>
              {summary?.recentOwnedDocs.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">
                  No documents uploaded yet. Upload your first private document.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {summary?.recentOwnedDocs.map((doc) => (
                    <div key={doc.id} className="flex items-center justify-between py-3 gap-3">
                      <div className="min-w-0">
                        <Link
                          to={`/documents/${doc.id}`}
                          className="block truncate text-sm font-semibold text-slate-800 hover:text-indigo-600"
                        >
                          {doc.originalFileName}
                        </Link>
                        <p className="text-xs text-slate-500">
                          {formatShortMime(doc.mimeType)} · {formatFileSize(doc.fileSize)} ·{' '}
                          {doc.activeShareCount} active share(s)
                        </p>
                      </div>
                      <Link
                        to={`/documents/${doc.id}/share`}
                        className="shrink-0 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Share
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-bold text-indigo-950 flex items-center gap-2">
                  <History className="h-4 w-4 text-indigo-600" />
                  Recent Audit Events
                </h2>
                <Link to="/audit" className="text-xs font-semibold text-indigo-600">
                  Inspect trail
                </Link>
              </div>
              {auditEvents.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">No audit events recorded yet.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {auditEvents.map((ev) => (
                    <div key={ev.id} className="flex items-center justify-between py-3 gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <AuditActionBadge action={ev.action} />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-slate-800">
                            {ev.documentName || 'Account Authentication'}
                          </p>
                          <p className="truncate text-[11px] text-slate-500">{ev.actor.email}</p>
                        </div>
                      </div>
                      <span className="shrink-0 text-[11px] text-slate-400">
                        {formatDateTime(ev.timestamp)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {(summary?.recentSharedDocs.length ?? 0) > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-bold text-indigo-950">Recently Shared With Me</h2>
                <Link to="/shared" className="text-xs font-semibold text-indigo-600">
                  View all
                </Link>
              </div>
              <div className="divide-y divide-slate-100">
                {summary?.recentSharedDocs.map((item) => (
                  <div key={item.shareId} className="flex items-center justify-between py-3 gap-3">
                    <div className="min-w-0">
                      <Link
                        to={`/documents/${item.document.id}`}
                        className="block truncate text-sm font-semibold text-slate-800 hover:text-indigo-600"
                      >
                        {item.document.originalFileName}
                      </Link>
                      <p className="text-xs text-slate-500">
                        Shared by {item.owner.name} ({item.owner.email})
                      </p>
                    </div>
                    <PermissionBadge permission={item.permission} />
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </DashboardLayout>
  );
}
