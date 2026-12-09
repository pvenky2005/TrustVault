import { CheckCircle2, RefreshCw, ShieldAlert } from 'lucide-react';
import { truncateHash } from '../utils/format';

export interface AuditIntegrity {
  valid: boolean;
  totalEntries: number;
  verifiedEntries: number;
  genesisHash: string;
  latestHash: string;
  brokenEntryId?: string;
  reason?: string;
}

export function AuditVerifyBanner({
  integrity,
  verifying,
  onVerify,
}: {
  integrity: AuditIntegrity | null;
  verifying: boolean;
  onVerify: () => void;
}) {
  if (!integrity) return null;

  return (
    <div
      className={`rounded-xl border p-4 shadow-sm ${
        integrity.valid
          ? 'border-emerald-200 bg-emerald-50/60'
          : 'border-rose-300 bg-rose-50'
      }`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          {integrity.valid ? (
            <CheckCircle2 className="h-5 w-5 text-emerald-600 mt-0.5 shrink-0" />
          ) : (
            <ShieldAlert className="h-5 w-5 text-rose-600 mt-0.5 shrink-0" />
          )}
          <div>
            <h3
              className={`text-sm font-semibold ${
                integrity.valid ? 'text-emerald-900' : 'text-rose-900'
              }`}
            >
              {integrity.valid
                ? 'SHA-256 Hash Chain Verified — Zero Tampering Detected'
                : `Hash Chain Integrity Failure (${integrity.reason || 'Mismatch'})`}
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              Verified {integrity.verifiedEntries} of {integrity.totalEntries} append-only entries ·
              Latest hash: <code className="font-mono text-slate-800">{truncateHash(integrity.latestHash)}</code>
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onVerify}
          disabled={verifying}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${verifying ? 'animate-spin' : ''}`} />
          {verifying ? 'Verifying...' : 'Re-verify Chain'}
        </button>
      </div>
    </div>
  );
}
