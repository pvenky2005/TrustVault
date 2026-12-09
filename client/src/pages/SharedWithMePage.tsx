import { Download, Eye, FileText, Search } from 'lucide-react';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PermissionBadge } from '../components/Badges';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { api, getApiErrorMessage } from '../services/api';
import { formatDateTime, formatFileSize, formatShortMime } from '../utils/format';

interface SharedItem {
  shareId: string;
  permission: 'VIEW' | 'DOWNLOAD';
  sharedAt: string;
  expiresAt: string | null;
  owner: { id: string; name: string; email: string };
  document: {
    id: string;
    originalFileName: string;
    mimeType: string;
    fileSize: number;
  };
}

export function SharedWithMePage() {
  const [items, setItems] = useState<SharedItem[]>([]);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadShared = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<{
        items: SharedItem[];
        pagination: { page: number; totalPages: number };
      }>('/documents/shared-with-me', { params: { page, limit: 10, search: search || undefined } });
      setItems(res.data.items);
      setTotalPages(res.data.pagination.totalPages);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to load shared documents'));
    } finally {
      setLoading(false);
    }
  }, [page, search]);

  useEffect(() => {
    void loadShared();
  }, [loadShared]);

  const handleSearchSubmit = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  };

  const handleDownload = async (item: SharedItem) => {
    setError(null);
    try {
      const res = await api.get<Blob>(`/documents/${item.document.id}/download`, {
        responseType: 'blob',
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.document.originalFileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Download denied'));
    }
  };

  return (
    <DashboardLayout
      title="Shared With Me"
      subtitle="Documents actively shared with your account by their owners"
    >
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <form onSubmit={handleSearchSubmit} className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search shared documents..."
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
                <th className="px-5 py-3.5">Owner</th>
                <th className="px-5 py-3.5">Permission</th>
                <th className="px-5 py-3.5">Shared Date</th>
                <th className="px-5 py-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-xs text-slate-500">
                    Loading shared documents...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-10 text-center text-xs text-slate-500">
                    No active shares found.
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.shareId} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3.5">
                      <Link
                        to={`/documents/${item.document.id}`}
                        className="flex items-center gap-2 font-semibold text-indigo-950 hover:text-indigo-600"
                      >
                        <FileText className="h-4 w-4 text-indigo-600 shrink-0" />
                        <span className="truncate max-w-xs">{item.document.originalFileName}</span>
                      </Link>
                      <span className="text-[11px] text-slate-500">
                        {formatShortMime(item.document.mimeType)} ·{' '}
                        {formatFileSize(item.document.fileSize)}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      <p className="text-xs font-medium text-slate-800">{item.owner.name}</p>
                      <p className="text-[11px] text-slate-500">{item.owner.email}</p>
                    </td>
                    <td className="px-5 py-3.5">
                      <PermissionBadge permission={item.permission} />
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-500">
                      <p>{formatDateTime(item.sharedAt)}</p>
                      {item.expiresAt && (
                        <p className="text-[11px] text-amber-700">
                          Expires {formatDateTime(item.expiresAt)}
                        </p>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        <Link
                          to={`/documents/${item.document.id}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          View
                        </Link>
                        {item.permission === 'DOWNLOAD' && (
                          <button
                            type="button"
                            onClick={() => handleDownload(item)}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Download
                          </button>
                        )}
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
