import { create } from 'zustand';

export type ToastVariant = 'success' | 'error' | 'info' | 'warning';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant: ToastVariant;
}

interface AuthSession {
  authHeader: string | null;
  username: string | null;
  environment: string;
}

const SESSION_KEY = 'minipay_admin_session';

function loadSession(): AuthSession {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return { authHeader: null, username: null, environment: 'test_mode' };
    const parsed = JSON.parse(raw) as AuthSession;
    return {
      authHeader: parsed.authHeader ?? null,
      username: parsed.username ?? null,
      environment: parsed.environment ?? 'test_mode',
    };
  } catch {
    return { authHeader: null, username: null, environment: 'test_mode' };
  }
}

interface AppState {
  authHeader: string | null;
  username: string | null;
  environment: string;
  isAuthenticated: boolean;
  setAuth: (authHeader: string, username: string, environment: string) => void;
  logout: () => void;

  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  mobileNavOpen: boolean;
  setMobileNavOpen: (open: boolean) => void;

  livePolling: boolean;
  setLivePolling: (enabled: boolean) => void;
  lastUpdatedAt: string | null;
  setLastUpdatedAt: (ts: string) => void;

  selectedPaymentId: string | null;
  openPaymentDetail: (id: string) => void;
  closePaymentDetail: () => void;

  toasts: ToastItem[];
  addToast: (toast: Omit<ToastItem, 'id'>) => void;
  removeToast: (id: string) => void;
}

const initialSession = loadSession();

export const useAppStore = create<AppState>((set) => ({
  authHeader: initialSession.authHeader,
  username: initialSession.username,
  environment: initialSession.environment,
  isAuthenticated: Boolean(initialSession.authHeader),

  setAuth: (authHeader, username, environment) => {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ authHeader, username, environment }));
    } catch {
      // ignore storage quota errors
    }
    set({ authHeader, username, environment, isAuthenticated: true });
  },

  logout: () => {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
    set({ authHeader: null, username: null, isAuthenticated: false });
  },

  sidebarCollapsed: false,
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  mobileNavOpen: false,
  setMobileNavOpen: (open) => set({ mobileNavOpen: open }),

  livePolling: true,
  setLivePolling: (enabled) => set({ livePolling: enabled }),
  lastUpdatedAt: null,
  setLastUpdatedAt: (ts) => set({ lastUpdatedAt: ts }),

  selectedPaymentId: null,
  openPaymentDetail: (id) => set({ selectedPaymentId: id }),
  closePaymentDetail: () => set({ selectedPaymentId: null }),

  toasts: [],
  addToast: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((s) => ({ toasts: [...s.toasts, { ...toast, id }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 4500);
  },
  removeToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

