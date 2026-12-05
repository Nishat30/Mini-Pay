import axios from 'axios';
import { useAppStore } from '@/store/useAppStore';

const baseURL = import.meta.env.VITE_API_BASE_URL ?? '';

export const api = axios.create({
  baseURL,
  timeout: 15000,
});

api.interceptors.request.use((config) => {
  const { authHeader } = useAppStore.getState();
  if (authHeader && !config.headers.Authorization) {
    config.headers.Authorization = authHeader;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      const { isAuthenticated, logout } = useAppStore.getState();
      if (isAuthenticated) {
        logout();
      }
    }
    return Promise.reject(error);
  }
);

export function extractErrorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data;
    if (typeof data === 'string' && data.trim()) return data.trim();
    if (data && typeof data === 'object') {
      const maybeErr = (data as { error?: { message?: string }; message?: string });
      if (maybeErr.error?.message) return maybeErr.error.message;
      if (maybeErr.message) return maybeErr.message;
    }
    if (err.code === 'ECONNABORTED') return 'Request timed out. Verify the MiniPay backend is running.';
    return err.message;
  }
  if (err instanceof Error) return err.message;
  return 'An unexpected error occurred';
}

export async function verifyAdminCredentials(username: string, password: string): Promise<{
  authenticated: boolean;
  username: string;
  environment: string;
}> {
  const encoded = btoa(`${username}:${password}`);
  const authHeader = `Basic ${encoded}`;
  const res = await api.get('/api/auth/verify', {
    headers: { Authorization: authHeader },
  });
  return res.data;
}

