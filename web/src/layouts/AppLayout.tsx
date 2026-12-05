import React, { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  CreditCard,
  ShieldAlert,
  Webhook,
  BookOpen,
  FlaskConical,
  Activity,
  PanelLeftClose,
  PanelLeftOpen,
  Bell,
  LogOut,
  Menu,
  X,
  User,
  ShieldCheck,
  Radio,
} from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/components/ui/Button';

const navItems = [
  { to: '/', label: 'Overview', icon: LayoutDashboard },
  { to: '/payments', label: 'Payments', icon: CreditCard },
  { to: '/risk', label: 'Risk Monitoring', icon: ShieldAlert },
  { to: '/webhooks', label: 'Webhooks', icon: Webhook },
  { to: '/ledger', label: 'Ledger', icon: BookOpen },
  { to: '/playground', label: 'Payment Playground', icon: FlaskConical },
  { to: '/health', label: 'System Health', icon: Activity },
];

export const AppLayout: React.FC = () => {
  const {
    sidebarCollapsed,
    toggleSidebar,
    mobileNavOpen,
    setMobileNavOpen,
    livePolling,
    setLivePolling,
    lastUpdatedAt,
    username,
    logout,
  } = useAppStore();

  const [profileOpen, setProfileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const location = useLocation();

  const currentNav = navItems.find((n) => n.to === location.pathname) ?? navItems[0];

  const SidebarContent = (
    <div className="flex h-full flex-col bg-[#0b101b] border-r border-slate-800/90">
      {/* Brand */}
      <div className="flex h-14 items-center justify-between px-4 border-b border-slate-800/80">
        <div className="flex items-center gap-2.5 overflow-hidden">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-indigo-600/20 border border-indigo-500/30 text-indigo-400">
            <ShieldCheck className="h-4 w-4" />
          </div>
          {!sidebarCollapsed && (
            <span className="text-sm font-semibold tracking-tight text-white whitespace-nowrap">
              MiniPay
            </span>
          )}
        </div>
        <button
          onClick={toggleSidebar}
          className="hidden lg:flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800/70 hover:text-slate-100 cursor-pointer"
          title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
        </button>
        <button
          onClick={() => setMobileNavOpen(false)}
          className="lg:hidden h-7 w-7 flex items-center justify-center rounded-md text-slate-400 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-2.5 py-4 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              onClick={() => setMobileNavOpen(false)}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 rounded-md px-2.5 py-2 text-[13px] font-medium transition-colors duration-150',
                  isActive
                    ? 'bg-indigo-600/15 text-indigo-300 border border-indigo-500/25'
                    : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-100 border border-transparent'
                )
              }
              title={sidebarCollapsed ? item.label : undefined}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
            </NavLink>
          );
        })}
      </nav>

      {/* Footer status */}
      <div className="p-3 border-t border-slate-800/80">
        {!sidebarCollapsed ? (
          <div className="rounded-md border border-slate-800/90 bg-[#0f1623] px-3 py-2 text-[11px]">
            <div className="flex items-center justify-between text-slate-300 font-medium">
              <span>Test Mode</span>
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
            </div>
            <div className="mt-0.5 text-slate-500">Live Stripe keys blocked</div>
          </div>
        ) : (
          <div className="flex justify-center" title="Test Mode Active">
            <span className="h-2 w-2 rounded-full bg-amber-400" />
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#090d16] text-slate-100">
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          'hidden lg:block shrink-0 transition-all duration-200 sticky top-0 h-screen',
          sidebarCollapsed ? 'w-16' : 'w-60'
        )}
      >
        {SidebarContent}
      </aside>

      {/* Mobile Sidebar */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full">{SidebarContent}</div>
          <div
            className="flex-1 bg-black/60"
            onClick={() => setMobileNavOpen(false)}
          />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-14 border-b border-slate-800/90 bg-[#090d16]/95 backdrop-blur-sm px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
            >
              <Menu className="h-4 w-4" />
            </button>
            <h1 className="text-sm font-semibold text-slate-100">{currentNav.label}</h1>
            <Badge variant="warning" dot className="hidden sm:inline-flex">
              Test Mode
            </Badge>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Live polling toggle */}
            <button
              onClick={() => setLivePolling(!livePolling)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                livePolling
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                  : 'border-slate-700 bg-slate-800/60 text-slate-400'
              )}
              title={lastUpdatedAt ? `Last synced: ${lastUpdatedAt}` : 'Toggle live polling'}
            >
              <Radio className={cn('h-3 w-3', livePolling && 'animate-pulse')} />
              <span>{livePolling ? 'Live' : 'Paused'}</span>
            </button>

            {/* Notifications */}
            <div className="relative">
              <button
                onClick={() => {
                  setNotifOpen(!notifOpen);
                  setProfileOpen(false);
                }}
                className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-800 bg-[#0f1623] text-slate-400 hover:text-slate-100 cursor-pointer"
                title="Notifications"
              >
                <Bell className="h-3.5 w-3.5" />
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-72 rounded-lg border border-slate-800 bg-[#0f1623] p-3 shadow-xl z-40">
                  <div className="text-xs font-semibold text-slate-200 mb-1.5">System Notices</div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    All payment, risk, ledger, and webhook metrics are streamed directly from your MiniPay Go backend.
                  </p>
                  {lastUpdatedAt && (
                    <div className="mt-2 pt-2 border-t border-slate-800 text-[11px] text-slate-500">
                      Last sync: {lastUpdatedAt}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Profile */}
            <div className="relative">
              <button
                onClick={() => {
                  setProfileOpen(!profileOpen);
                  setNotifOpen(false);
                }}
                className="flex items-center gap-2 rounded-md border border-slate-800 bg-[#0f1623] px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800/70 cursor-pointer"
              >
                <User className="h-3.5 w-3.5 text-indigo-400" />
                <span className="hidden sm:inline font-medium">{username || 'admin'}</span>
              </button>
              {profileOpen && (
                <div className="absolute right-0 mt-2 w-48 rounded-lg border border-slate-800 bg-[#0f1623] p-1.5 shadow-xl z-40">
                  <div className="px-2.5 py-1.5 text-[11px] text-slate-400 border-b border-slate-800 mb-1">
                    Signed in as <span className="text-slate-200 font-medium">{username || 'admin'}</span>
                  </div>
                  <button
                    onClick={logout}
                    className="w-full flex items-center gap-2 rounded px-2.5 py-1.5 text-xs text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                  >
                    <LogOut className="h-3.5 w-3.5" /> Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Container */}
        <main className="flex-1 p-4 sm:p-6 max-w-[1600px] w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
};

