export function PermissionBadge({ permission }: { permission: string }) {
  const styles: Record<string, string> = {
    OWNER: 'bg-indigo-50 text-indigo-800 border-indigo-200',
    ADMIN: 'bg-slate-900 text-white border-slate-900',
    DOWNLOAD: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    VIEW: 'bg-amber-50 text-amber-700 border-amber-200',
  };

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
        styles[permission] || 'bg-slate-100 text-slate-700 border-slate-200'
      }`}
    >
      {permission}
    </span>
  );
}

export function AuditActionBadge({ action }: { action: string }) {
  const styles: Record<string, string> = {
    LOGIN: 'bg-sky-50 text-sky-700 border-sky-200',
    UPLOAD: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    SHARE: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    REVOKE: 'bg-rose-50 text-rose-700 border-rose-200',
    VIEW: 'bg-slate-100 text-slate-700 border-slate-200',
    DOWNLOAD: 'bg-violet-50 text-violet-700 border-violet-200',
    DELETE: 'bg-red-100 text-red-800 border-red-300',
    ACCOUNT_SUSPEND: 'bg-rose-100 text-rose-800 border-rose-300',
    ACCOUNT_ACTIVATE: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  };

  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${
        styles[action] || 'bg-slate-100 text-slate-700 border-slate-200'
      }`}
    >
      {action}
    </span>
  );
}
