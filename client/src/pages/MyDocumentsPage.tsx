import { Download, Eye, FileText, Search, Share2, ShieldOff, Trash2, Upload } from 'lucide-react';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { api, getApiErrorMessage } from '../services/api';
import { formatDateTime, formatFileSize, formatShortMime } from '../utils/format';

interface OwnedDoc {
  id: string;
  originalFileName: string;
  mimeType: string;
  fileSize: number;
  createdAt: string;
  activeShareCount: number;
}

export function MyDocumentsPage() {
  const [items, setItems] = useState<OwnedDoc[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadDocuments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{
        items: OwnedDoc[];
        pagination: { page: number; totalPages: number };
      }>('/documents', { params: { page, limit: 10, search: search || undefined } });
      setItems(res.data.items);
      setTotalPages(res.data.pagination.totalPages);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to fetch documents'));
    } finally {
      setLoading(false);
    }
  }, [page, search]);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  };

  const handleDownload = async (doc: OwnedDoc) => {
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
      setError(getApiErrorMessage(err, 'Download failed'));
    }
  };

  const handleDelete = async (doc: OwnedDoc) => {
    if (!window.confirm(`Permanently delete "${doc.originalFileName}"? All active shares will be removed.`)) {
      return;
    }
    setBusyId(doc.id);
    setError(null);
    try {
      await api.delete(`/documents/${doc.id}`);
      await loadDocuments();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to delete document'));
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeAll = async (doc: OwnedDoc) => {
    setBusyId(doc.id);
    setError(null);
    try {
      await api.post(`/documents/${doc.id}/shares/revoke-all`);
      await loadDocuments();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to revoke shares'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <DashboardLayout
      title="My Documents"
      subtitle="Documents you own and control"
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
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <form onSubmit={handleSearchSubmit} className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search your documents by filename..."
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-indigo-600 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-indigo-950 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-900"
          >
            Search
          </button>
        </form>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {error}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-3.5">Document</th>
                <th className="px-5 py-3.5">Type</th>
                <th className="px-5 py-3.5">Size</th>
                <th className="px-5 py-3.5">Uploaded</th>
                <th className="px-5 py-3.5">Sharing Status</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-xs text-slate-500">
                    Loading documents...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-xs text-slate-500">
                    No documents found.
                  </td>
                </tr>
              ) : (
                items.map((doc) => (
                  <tr key={doc.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5">
                      <Link
                        to={`/documents/${doc.id}`}
                        className="flex items-center gap-2 font-semibold text-indigo-950 hover:text-indigo-600"
                      >
                        <FileText className="h-4 w-4 text-indigo-600 shrink-0" />
                        <span className="truncate max-w-xs">{doc.originalFileName}</span>
                      </Link>
                    </td>
                    <td className="px-5 py-3.5 text-xs font-medium text-slate-600">
                      {formatShortMime(doc.mimeType)}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-600">
                      {formatFileSize(doc.fileSize)}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-500">
                      {formatDateTime(doc.createdAt)}
                    </td>
                    <td className="px-5 py-3.5">
                      {doc.activeShareCount > 0 ? (
                        <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                          Shared ({doc.activeShareCount})
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                          Private
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          to={`/documents/${doc.id}`}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                          title="View Details & Preview"
                        >
                          <Eye className="h-4 w-4" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => handleDownload(doc)}
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100"
                          title="Download"
                        >
                          <Download className="h-4 w-4" />
                        </button>
                        <Link
                          to={`/documents/${doc.id}/share`}
                          className="rounded-lg border border-indigo-200 bg-indigo-50 p-1.5 text-indigo-700 hover:bg-indigo-100"
                          title="Manage Sharing"
                        >
                          <Share2 className="h-4 w-4" />
                        </Link>
                        {doc.activeShareCount > 0 && (
                          <button
                            type="button"
                            disabled={busyId === doc.id}
                            onClick={() => handleRevokeAll(doc)}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                            title="Revoke All Active Shares"
                          >
                            <ShieldOff className="h-3.5 w-3.5" />
                            Revoke
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyId === doc.id}
                          onClick={() => handleDelete(doc)}
                          className="rounded-lg border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                          title="Delete Document"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3 text-xs text-slate-600">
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
