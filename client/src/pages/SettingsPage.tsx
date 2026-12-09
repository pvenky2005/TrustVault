import { AlertCircle, CheckCircle2, KeyRound, Monitor, ShieldCheck, Trash2, User } from 'lucide-react';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { DashboardLayout } from '../layouts/DashboardLayout';
import { api, getApiErrorMessage } from '../services/api';
import { formatDateTime } from '../utils/format';

interface ActiveSessionItem {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export function SettingsPage() {
  const { user, session, profileStats, refreshUser } = useAuth();
  const [name, setName] = useState(user?.name || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [sessions, setSessions] = useState<ActiveSessionItem[]>([]);

  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    try {
      const res = await api.get<{ sessions: ActiveSessionItem[] }>('/auth/sessions');
      setSessions(res.data.sessions);
    } catch {
      // Keep UI resilient
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const handleProfileSave = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setError(null);
    setNotice(null);
    try {
      await api.patch('/auth/profile', { name });
      await refreshUser();
      setNotice('Profile name updated.');
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to update profile'));
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePasswordChange = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPassword(true);
    setError(null);
    setNotice(null);
    try {
      await api.post('/auth/change-password', {
        currentPassword,
        newPassword,
        confirmNewPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setNotice('Password updated. All other active sessions have been invalidated.');
      await loadSessions();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to change password'));
    } finally {
      setSavingPassword(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    setError(null);
    setNotice(null);
    try {
      await api.delete(`/auth/sessions/${sessionId}`);
      setNotice('Session terminated.');
      await loadSessions();
      await refreshUser();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to terminate session'));
    }
  };

  const handleRevokeOthers = async () => {
    setError(null);
    setNotice(null);
    try {
      const res = await api.post<{ revokedCount: number }>('/auth/sessions/revoke-others');
      setNotice(`Terminated ${res.data.revokedCount} other active session(s).`);
      await loadSessions();
      await refreshUser();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Failed to terminate other sessions'));
    }
  };

  return (
    <DashboardLayout
      title="Profile & Security Settings"
      subtitle="Manage your account details, password, and active session status"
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

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-indigo-950 text-lg font-bold text-white shadow-sm">
              {(user?.name || 'U')
                .split(' ')
                .map((p) => p[0])
                .join('')
                .slice(0, 2)
                .toUpperCase()}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-indigo-950">{user?.name}</h2>
                <span className="rounded bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[10px] font-bold uppercase text-indigo-800">
                  {user?.role}
                </span>
                <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                  {user?.isActive === false ? 'SUSPENDED' : 'ACTIVE'}
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-0.5">{user?.email}</p>
              <p className="text-[11px] font-mono text-slate-400 mt-1">ID: {user?.id}</p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-lg font-bold text-indigo-950">
                {profileStats?.ownedDocumentsCount ?? 0}
              </p>
              <p className="text-[10px] font-semibold uppercase text-slate-500">Owned Docs</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-lg font-bold text-indigo-950">
                {profileStats?.activeSharesGrantedCount ?? 0}
              </p>
              <p className="text-[10px] font-semibold uppercase text-slate-500">Active Shares</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-lg font-bold text-indigo-950">
                {profileStats?.receivedSharesCount ?? 0}
              </p>
              <p className="text-[10px] font-semibold uppercase text-slate-500">Shared w/ Me</p>
            </div>
          </div>
        </div>

        <div className="mt-5 grid gap-3 border-t border-slate-100 pt-4 text-xs text-slate-600 sm:grid-cols-3">
          <div>
            <span className="font-semibold text-slate-800">Member Since:</span>{' '}
            {user?.createdAt ? formatDateTime(user.createdAt) : '—'}
          </div>
          <div>
            <span className="font-semibold text-slate-800">Last Updated:</span>{' '}
            {user?.updatedAt ? formatDateTime(user.updatedAt) : '—'}
          </div>
          <div>
            <span className="font-semibold text-slate-800">Last Login:</span>{' '}
            {profileStats?.lastLoginAt ? formatDateTime(profileStats.lastLoginAt) : 'Current session'}
            {profileStats?.lastLoginIp ? ` (${profileStats.lastLoginIp})` : ''}
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-sm font-bold text-indigo-950 flex items-center gap-2 mb-4">
            <User className="h-4 w-4 text-indigo-600" />
            Account Profile
          </h2>
          <form onSubmit={handleProfileSave} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
              <input
                type="email"
                disabled
                value={user?.email || ''}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Role</label>
              <p className="text-xs font-semibold text-indigo-800">{user?.role}</p>
            </div>
            <button
              type="submit"
              disabled={savingProfile}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {savingProfile ? 'Saving...' : 'Save Profile'}
            </button>
          </form>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="text-sm font-bold text-indigo-950 flex items-center gap-2 mb-4">
            <KeyRound className="h-4 w-4 text-indigo-600" />
            Change Password
          </h2>
          <form onSubmit={handlePasswordChange} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Current Password
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                New Password (min 12 chars, upper/lower/digit/symbol)
              </label>
              <input
                type="password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Confirm New Password
              </label>
              <input
                type="password"
                required
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={savingPassword}
              className="rounded-lg bg-indigo-950 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-900 disabled:opacity-50"
            >
              {savingPassword ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-sm font-bold text-indigo-950 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            Active Server-Side Sessions ({sessions.length || session?.activeSessionsCount || 1})
          </h2>
          {sessions.length > 1 && (
            <button
              type="button"
              onClick={handleRevokeOthers}
              className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
            >
              Sign Out All Other Sessions
            </button>
          )}
        </div>

        <div className="divide-y divide-slate-100">
          {sessions.map((s) => (
            <div
              key={s.id}
              className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between text-xs"
            >
              <div className="flex items-start gap-2.5">
                <Monitor className="h-4 w-4 text-slate-400 mt-0.5 shrink-0" />
                <div>
                  <p className="font-semibold text-slate-800 flex items-center gap-2">
                    <span className="font-mono">{s.id.slice(0, 13)}...</span>
                    {s.isCurrent && (
                      <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                        Current Session
                      </span>
                    )}
                  </p>
                  <p className="text-slate-500">
                    IP: {s.ipAddress || 'unknown'} · Expires {formatDateTime(s.expiresAt)}
                  </p>
                </div>
              </div>
              {!s.isCurrent && (
                <button
                  type="button"
                  onClick={() => handleRevokeSession(s.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50 w-fit"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Terminate
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </DashboardLayout>
  );
}
