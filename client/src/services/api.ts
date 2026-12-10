import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

function resolveApiBaseUrl(): string {
  const raw = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');
  if (!raw) {
    if (import.meta.env.PROD) {
      console.error(
        'VITE_API_URL is not configured. Set VITE_API_URL=https://<your-render-service>.onrender.com/api in Vercel Environment Variables and redeploy.'
      );
    }
    return '/api';
  }
  if (/^https?:\/\//i.test(raw) && !raw.endsWith('/api')) {
    return `${raw}/api`;
  }
  return raw;
}

const API_BASE_URL = resolveApiBaseUrl();

// In-memory CSRF token only — never stored in localStorage or sessionStorage
let inMemoryCsrfToken: string | null = null;

export function setCsrfToken(token: string | null) {
  inMemoryCsrfToken = token;
}

export function getCsrfToken(): string | null {
  return inMemoryCsrfToken;
}

export const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

export async function refreshCsrfToken(): Promise<string> {
  const response = await api.get<{ csrfToken: string }>('/auth/csrf');
  inMemoryCsrfToken = response.data.csrfToken;
  return response.data.csrfToken;
}

const MUTATING_METHODS = new Set(['post', 'put', 'patch', 'delete']);

api.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  const method = (config.method || 'get').toLowerCase();
  if (MUTATING_METHODS.has(method)) {
    if (!inMemoryCsrfToken) {
      await refreshCsrfToken();
    }
    if (inMemoryCsrfToken) {
      config.headers.set('X-CSRF-Token', inMemoryCsrfToken);
    }
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<{ error?: { code?: string; message?: string } }>) => {
    const originalConfig = error.config as (InternalAxiosRequestConfig & { _csrfRetried?: boolean }) | undefined;
    if (
      error.response?.status === 403 &&
      error.response?.data?.error?.code === 'CSRF_INVALID' &&
      originalConfig &&
      !originalConfig._csrfRetried
    ) {
      originalConfig._csrfRetried = true;
      await refreshCsrfToken();
      if (inMemoryCsrfToken) {
        originalConfig.headers.set('X-CSRF-Token', inMemoryCsrfToken);
      }
      return api(originalConfig);
    }
    return Promise.reject(error);
  }
);

export function getApiErrorMessage(err: unknown, fallback = 'Something went wrong'): string {
  if (axios.isAxiosError(err)) {
    if (err.response?.status === 405) {
      return 'API request hit the static frontend (405). Set VITE_API_URL in Vercel to your Render backend URL (e.g. https://your-api.onrender.com/api) and redeploy.';
    }
    const data = err.response?.data as {
      error?: { message?: string; details?: Array<{ message: string }> };
    } | undefined;
    if (data?.error?.details && data.error.details.length > 0) {
      return data.error.details.map((d) => d.message).join('. ');
    }
    if (data?.error?.message) {
      return data.error.message;
    }
  }
  if (err instanceof Error) return err.message;
  return fallback;
}
