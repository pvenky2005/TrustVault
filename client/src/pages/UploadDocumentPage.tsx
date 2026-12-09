import { AlertCircle, CheckCircle2, FileUp, Shield } from 'lucide-react';
import { ChangeEvent, DragEvent, FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { api, getApiErrorMessage } from '../services/api';
import { formatFileSize } from '../utils/format';

export function UploadDocumentPage() {
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const selected = e.target.files?.[0] ?? null;
    setFile(selected);
  };

  const handleDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragging(false);
    setError(null);
    const dropped = e.dataTransfer.files?.[0] ?? null;
    if (dropped) setFile(dropped);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('Please select a file to upload.');
      return;
    }

    setUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await api.post<{ document: { id: string } }>('/documents', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      navigate(`/documents/${res.data.document.id}`);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to upload document'));
    } finally {
      setUploading(false);
    }
  };

  return (
    <DashboardLayout
      title="Upload Private Document"
      subtitle="Files are encrypted in transit, signature-validated, and stored privately under your ownership"
    >
      <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xs">
        {error && (
          <div className="mb-5 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          <label
            htmlFor="file-upload"
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-10 text-center transition-colors ${
              dragging
                ? 'border-indigo-600 bg-indigo-50/70'
                : 'border-slate-300 bg-slate-50/70 hover:border-indigo-400'
            }`}
          >
            <FileUp className="h-10 w-10 text-indigo-600 mb-3" />
            <p className="text-sm font-semibold text-indigo-950">
              {file ? file.name : 'Click to choose a file or drag and drop'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {file
                ? `${formatFileSize(file.size)} · Ready to upload`
                : 'Allowed: PDF, DOC, DOCX, TXT, PNG, JPG, JPEG (max 10 MB)'}
            </p>
            <input
              id="file-upload"
              type="file"
              accept=".pdf,.doc,.docx,.txt,.png,.jpg,.jpeg"
              onChange={handleFileChange}
              className="sr-only"
            />
          </label>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600 space-y-1.5">
            <div className="flex items-center gap-2 font-semibold text-indigo-950">
              <Shield className="h-4 w-4 text-indigo-600" />
              Upload Security Controls
            </div>
            <p className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
              Private by default — only you (and administrators) can access until shared.
            </p>
            <p className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
              Server validates extension, MIME type, and actual magic-byte file signature.
            </p>
            <p className="flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
              Stored under a random UUID storage key — never in a public directory.
            </p>
          </div>

          <button
            type="submit"
            disabled={uploading || !file}
            className="w-full rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50 transition-colors"
          >
            {uploading ? 'Validating & Uploading...' : 'Upload Private Document'}
          </button>
        </form>
      </div>
    </DashboardLayout>
  );
}
