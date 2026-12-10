import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { api, getCsrfToken, refreshCsrfToken, setCsrfToken } from '../services/api';

export type UserRole = 'USER' | 'ADMIN';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  isActive?: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface SessionInfo {
  id: string;
  expiresAt: string;
  activeSessionsCount?: number;
}

export interface ProfileStats {
  ownedDocumentsCount: number;
  activeSharesGrantedCount: number;
  receivedSharesCount: number;
  lastLoginAt: string | null;
  lastLoginIp: string | null;
}

interface AuthContextValue {
  user: AuthUser | null;
  session: SessionInfo | null;
  profileStats: ProfileStats | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  register: (payload: {
    name: string;
    email: string;
    password: string;
    confirmPassword: string;
  }) => Promise<void>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [profileStats, setProfileStats] = useState<ProfileStats | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    try {
      const res = await api.get<{
        authenticated: boolean;
        user: AuthUser | null;
        session: SessionInfo | null;
        profileStats: ProfileStats | null;
        csrfToken: string;
      }>('/auth/session');
      setUser(res.data.user);
      setSession(res.data.session);
      setProfileStats(res.data.profileStats ?? null);
      setCsrfToken(res.data.csrfToken);
    } catch {
      setUser(null);
      setSession(null);
      setProfileStats(null);
      await refreshCsrfToken().catch(() => undefined);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const login = async (email: string, password: string): Promise<AuthUser> => {
    if (!getCsrfToken()) {
      await refreshCsrfToken();
    }
    const res = await api.post<{
      user: AuthUser;
      session: SessionInfo;
      csrfToken: string;
    }>('/auth/login', { email, password });

    setCsrfToken(res.data.csrfToken);
    setUser(res.data.user);
    setSession(res.data.session);
    void refreshUser();
    return res.data.user;
  };

  const register = async (payload: {
    name: string;
    email: string;
    password: string;
    confirmPassword: string;
  }) => {
    if (!getCsrfToken()) {
      await refreshCsrfToken();
    }
    await api.post('/auth/register', payload);
  };

  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      setUser(null);
      setSession(null);
      setProfileStats(null);
      setCsrfToken(null);
      await refreshCsrfToken().catch(() => undefined);
    }
  };

  return (
    <AuthContext.Provider
      value={{ user, session, profileStats, loading, login, register, logout, refreshUser }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
