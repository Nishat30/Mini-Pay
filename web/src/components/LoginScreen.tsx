import React, { useState } from 'react';
import { Lock, ShieldCheck, ArrowRight, AlertCircle } from 'lucide-react';
import { verifyAdminCredentials, extractErrorMessage } from '@/services/api';
import { useAppStore } from '@/store/useAppStore';
import { Button } from '@/components/ui/Button';

export const LoginScreen: React.FC = () => {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const setAuth = useAppStore((s) => s.setAuth);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await verifyAdminCredentials(username.trim(), password);
      const header = `Basic ${btoa(`${username.trim()}:${password}`)}`;
      setAuth(header, res.username, res.environment);
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#090d16] px-4">
      <div className="w-full max-w-sm">
        <div className="flex items-center justify-center gap-2.5 mb-7">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-600/15 border border-indigo-500/30 text-indigo-400">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <div className="text-base font-semibold tracking-tight text-white">MiniPay</div>
            <div className="text-[11px] text-slate-400">Payment Infrastructure Console</div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#0f1623] p-6">
          <div className="mb-5">
            <h1 className="text-sm font-semibold text-slate-100">Admin Console Sign In</h1>
            <p className="mt-1 text-xs text-slate-400">
              Authenticate with your MiniPay admin dashboard credentials (`minipay admin dashboard`).
            </p>
          </div>

          {error && (
            <div className="mb-4 flex items-start gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Username</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="w-full rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                placeholder="admin"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="w-full rounded-md border border-slate-700/80 bg-[#090d16] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
                placeholder="Enter admin password"
              />
            </div>

            <Button type="submit" className="w-full" disabled={loading}>
              <Lock className="h-3.5 w-3.5" />
              {loading ? 'Verifying...' : 'Sign In'}
              {!loading && <ArrowRight className="h-3.5 w-3.5" />}
            </Button>
          </form>
        </div>

        <p className="mt-4 text-center text-[11px] text-slate-500">
          Test Mode Environment · Live Stripe keys are blocked at the backend.
        </p>
      </div>
    </div>
  );
};

