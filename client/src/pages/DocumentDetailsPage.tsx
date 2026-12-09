import { AlertCircle, CheckCircle2, Download, Eye, History, Lock, Share2, ShieldCheck, ShieldOff, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AuditActionBadge, PermissionBadge } from '../components/Badges';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { api, getApiErrorMessage } from '../services/api';
import { formatDateTime, formatFileSize, formatShortMime, truncateHash } from '../utils/format';

interface DocumentDetail {
  id: string;
  originalFileName: string;
  mimeType: string;
  fileSize: number;
  contentSha256: string;
  createdAt: string;
  updatedAt: string;
  owner: { id: string; name: string; email: string };
  accessType: 'OWNER' | 'ADMIN' | 'SHARED';
  effectivePermission: 'OWNER' | 'ADMIN' | 'VIEW' | 'DOWNLOAD';
  expiresAt?: string | null;
  canPreview: boolean;
  canDownload: boolean;
  canManage: boolean;
  activeShares?: Array<{
    id: string;
    permission: 'VIEW' | 'DOWNLOAD';
    createdAt: string;
    expiresAt: string | null;
    sharedWithUser: { id: string; name: string; email: string };
  }>;
}

interface StorageIntegrityResult {
  verified: boolean;
  expectedSha256: string;
  actualSha256: string;
  verifiedAt: string;
}

interface DocAuditItem {
  id: string;
  action: string;
  timestamp: string;
  actor: { name: string; email: string };
  currentHash: string;
  metadata: Record<string, unknown>;
}

export function DocumentDetailsPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [auditLogs, setAuditLogs] = useState<DocAuditItem[]>([]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [storageIntegrity, setStorageIntegrity] = useState<StorageIntegrityResult | null>(null);
  const [verifyingStorage, setVerifyingStorage] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const loadDetails = useCallback(async (signal?: AbortSignal) => {
    if (!id) return;
    setLoading(true);
    setError(null);
    setPreviewError(null);

    try {
      const res = await api.get<{ document: DocumentDetail }>(`/documents/${id}`, { signal });
      const detail = res.data.document;
      setDoc(detail);

      if (detail.canManage) {
        const auditRes = await api.get<{ items: DocAuditItem[] }>(
          `/audit/documents/${id}?page=1&limit=20`,
          { signal }
        );
        setAuditLogs(auditRes.data.items);
      }

      if (
        detail.mimeType === 'application/pdf' ||
        detail.mimeType.startsWith('image/') ||
        detail.mimeType === 'text/plain'
      ) {
        try {
          const previewRes = await api.get<Blob>(`/documents/${id}/preview`, {
            responseType: 'blob',
            signal,
          });
          if (detail.mimeType === 'text/plain') {
            const text = await previewRes.data.text();
            setPreviewText(text);
          } else {
            const blobUrl = URL.createObjectURL(previewRes.data);
            setPreviewUrl(blobUrl);
          }
        } catch (pErr) {
          if (!signal?.aborted) {
            setPreviewError(getApiErrorMessage(pErr, 'Unable to load authenticated preview'));
          }
        }
      }
    } catch (err) {
      if (!signal?.aborted) {
        setError(getApiErrorMessage(err, 'Access denied or document not found'));
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    const controller = new AbortController();
    void loadDetails(controller.signal);
    return () => controller.abort();
  }, [loadDetails]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const handleDownload = async () => {
    if (!doc) return;
    try {
      const res = await api.get<Blob>(`/documents/${doc.id}/download`, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.originalFileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Download denied'));
    }
  };

  const handleDelete = async () => {
    if (!doc) return;
    if (!window.confirm(`Permanently delete "${doc.originalFileName}"?`)) return;
    try {
      await api.delete(`/documents/${doc.id}`);
      navigate('/documents');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to delete document'));
    }
  };

  const handleVerifyStorage = async () => {
    if (!doc) return;
    setVerifyingStorage(true);
    try {
      const res = await api.get<{ integrity: StorageIntegrityResult }>(
        `/documents/${doc.id}/verify-integrity`
      );
      setStorageIntegrity(res.data.integrity);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to verify storage digest'));
    } finally {
      setVerifyingStorage(false);
    }
  };

  const handleQuickRevoke = async (shareId: string) => {
    if (!doc) return;
    setRevokingId(shareId);
    setError(null);
    try {
      await api.post(`/documents/${doc.id}/shares/${shareId}/revoke`);
      await loadDetails();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to revoke access'));
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeAll = async () => {
    if (!doc) return;
    setRevokingId('all');
    setError(null);
    try {
      await api.post(`/documents/${doc.id}/shares/revoke-all`);
      await loadDetails();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to revoke all access'));
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <DashboardLayout
      title={doc?.originalFileName || 'Document Details'}
      subtitle={doc ? `Owned by ${doc.owner.name} (${doc.owner.email})` : 'Inspecting access & preview'}
      actions={
        doc && (
          <div className="flex flex-wrap items-center gap-2">
            {doc.canDownload && (
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </button>
            )}
            {doc.canManage && (
              <>
                <Link
                  to={`/documents/${doc.id}/share`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  Share &amp; Revoke
                </Link>
                <button
                  type="button"
                  onClick={handleDelete}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </>
            )}
          </div>
        )
      }
    >
      {loading ? (
        <div className="h-64 rounded-xl border border-slate-200 bg-white animate-pulse" />
      ) : error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800 flex items-start gap-3">
          <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Document Access Blocked</p>
            <p className="mt-1 text-xs">{error}</p>
          </div>
        </div>
      ) : (
        doc && (
          <>
            <div className="grid gap-4 sm:grid-cols-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <div>
                <span className="text-[11px] font-semibold uppercase text-slate-400">Format</span>
                <p className="mt-1 text-sm font-semibold text-indigo-950">
                  {formatShortMime(doc.mimeType)}
                </p>
              </div>
              <div>
                <span className="text-[11px] font-semibold uppercase text-slate-400">File Size</span>
                <p className="mt-1 text-sm font-semibold text-indigo-950">
                  {formatFileSize(doc.fileSize)}
                </p>
              </div>
              <div>
                <span className="text-[11px] font-semibold uppercase text-slate-400">Uploaded</span>
                <p className="mt-1 text-sm font-medium text-slate-700">
                  {formatDateTime(doc.createdAt)}
                </p>
              </div>
              <div>
                <span className="text-[11px] font-semibold uppercase text-slate-400">
                  Your Permission
                </span>
                <div className="mt-1 flex items-center gap-2 flex-wrap">
                  <PermissionBadge permission={doc.effectivePermission} />
                  {!doc.canDownload && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-amber-700">
                      <Lock className="h-3 w-3" /> Preview Only
                    </span>
                  )}
                </div>
                {doc.expiresAt && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    Expires {formatDateTime(doc.expiresAt)}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-slate-200 bg-white px-5 py-3.5 shadow-xs">
              <div className="min-w-0">
                <span className="text-[11px] font-semibold uppercase text-slate-400">
                  SHA-256 Storage Fingerprint
                </span>
                <p className="font-mono text-xs text-slate-700 truncate">{doc.contentSha256}</p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {storageIntegrity && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                      storageIntegrity.verified
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-rose-200 bg-rose-50 text-rose-700'
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {storageIntegrity.verified ? 'Storage Digest Verified' : 'Digest Mismatch'}
                  </span>
                )}
                <button
                  type="button"
                  disabled={verifyingStorage}
                  onClick={handleVerifyStorage}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-indigo-600" />
                  {verifyingStorage ? 'Verifying...' : 'Verify Integrity'}
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
              <h2 className="text-sm font-bold text-indigo-950 flex items-center gap-2 mb-4">
                <Eye className="h-4 w-4 text-indigo-600" />
                Authenticated Preview
              </h2>

              {previewError ? (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
                  {previewError}
                </div>
              ) : previewText !== null ? (
                <pre className="max-h-[480px] overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs font-mono text-slate-800 whitespace-pre-wrap">
                  {previewText}
                </pre>
              ) : previewUrl && doc.mimeType.startsWith('image/') ? (
                <div className="flex justify-center rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <img
                    src={previewUrl}
                    alt={doc.originalFileName}
                    className="max-h-[540px] object-contain rounded"
                  />
                </div>
              ) : previewUrl && doc.mimeType === 'application/pdf' ? (
                <iframe
                  src={previewUrl}
                  title={doc.originalFileName}
                  className="h-[560px] w-full rounded-lg border border-slate-200"
                />
              ) : (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-8 text-center text-xs text-slate-600">
                  Inline preview is supported for PDF, TXT, PNG, and JPEG files.{' '}
                  {doc.canDownload
                    ? 'Use the Download button above to inspect this Word document.'
                    : 'Your VIEW-only permission restricts downloading binary Word files.'}
                </div>
              )}
            </div>

            {doc.canManage && (
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <h2 className="text-sm font-bold text-indigo-950 flex items-center gap-2">
                    <Share2 className="h-4 w-4 text-indigo-600" />
                    Active Access Grants ({doc.activeShares?.length ?? 0})
                  </h2>
                  <div className="flex items-center gap-2">
                    {(doc.activeShares?.length ?? 0) > 0 && (
                      <button
                        type="button"
                        disabled={revokingId === 'all'}
                        onClick={handleRevokeAll}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                      >
                        <ShieldOff className="h-3.5 w-3.5" />
                        Revoke All
                      </button>
                    )}
                    <Link
                      to={`/documents/${doc.id}/share`}
                      className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                    >
                      Add Recipient
                    </Link>
                  </div>
                </div>
                {!doc.activeShares || doc.activeShares.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    This document is strictly private with no active recipients.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {doc.activeShares.map((s) => (
                      <div key={s.id} className="flex items-center justify-between py-2.5 gap-3 text-xs">
                        <div>
                          <span className="font-semibold text-slate-800">{s.sharedWithUser.name}</span>{' '}
                          <span className="text-slate-500">({s.sharedWithUser.email})</span>
                          {s.expiresAt && (
                            <span className="ml-2 text-amber-700">
                              · Expires {formatDateTime(s.expiresAt)}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <PermissionBadge permission={s.permission} />
                          <button
                            type="button"
                            disabled={revokingId === s.id}
                            onClick={() => handleQuickRevoke(s.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                          >
                            <ShieldOff className="h-3 w-3" />
                            Revoke
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {doc.canManage && (
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
                <h2 className="text-sm font-bold text-indigo-950 flex items-center gap-2 mb-4">
                  <History className="h-4 w-4 text-indigo-600" />
                  Document Audit Trail
                </h2>
                {auditLogs.length === 0 ? (
                  <p className="text-xs text-slate-500">No audit records yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-xs">
                      <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-500">
                        <tr>
                          <th className="px-4 py-2.5">Action</th>
                          <th className="px-4 py-2.5">Actor</th>
                          <th className="px-4 py-2.5">Details</th>
                          <th className="px-4 py-2.5">Timestamp</th>
                          <th className="px-4 py-2.5">Hash</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {auditLogs.map((log) => (
                          <tr key={log.id}>
                            <td className="px-4 py-2.5">
                              <AuditActionBadge action={log.action} />
                            </td>
                            <td className="px-4 py-2.5 text-slate-700">{log.actor.email}</td>
                            <td className="px-4 py-2.5 text-slate-500 font-mono">
                              {JSON.stringify(log.metadata)}
                            </td>
                            <td className="px-4 py-2.5 text-slate-500">
                              {formatDateTime(log.timestamp)}
                            </td>
                            <td className="px-4 py-2.5 font-mono text-slate-500">
                              {truncateHash(log.currentHash)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </>
        )
      )}
    </DashboardLayout>
  );
}
