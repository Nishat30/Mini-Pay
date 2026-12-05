import React, { useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useAppStore } from '@/store/useAppStore';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { ToastContainer } from '@/components/ui/ToastContainer';
import { LoginScreen } from '@/components/LoginScreen';
import { AppLayout } from '@/layouts/AppLayout';
import { PaymentDetailDrawer } from '@/components/PaymentDetailDrawer';
import { OverviewPage } from '@/pages/OverviewPage';
import { PaymentsPage } from '@/pages/PaymentsPage';
import { RiskPage } from '@/pages/RiskPage';
import { WebhooksPage } from '@/pages/WebhooksPage';
import { LedgerPage } from '@/pages/LedgerPage';
import { PlaygroundPage } from '@/pages/PlaygroundPage';
import { SystemHealthPage } from '@/pages/SystemHealthPage';

export const App: React.FC = () => {
  const isAuthenticated = useAppStore((s) => s.isAuthenticated);
  const [refreshTick, setRefreshTick] = useState(0);

  return (
    <ErrorBoundary>
      {!isAuthenticated ? (
        <LoginScreen />
      ) : (
        <BrowserRouter>
          <Routes>
            <Route element={<AppLayout key={refreshTick} />}>
              <Route path="/" element={<OverviewPage />} />
              <Route path="/payments" element={<PaymentsPage />} />
              <Route path="/risk" element={<RiskPage />} />
              <Route path="/webhooks" element={<WebhooksPage />} />
              <Route path="/ledger" element={<LedgerPage />} />
              <Route path="/playground" element={<PlaygroundPage />} />
              <Route path="/health" element={<SystemHealthPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
          <PaymentDetailDrawer onActionComplete={() => setRefreshTick((t) => t + 1)} />
        </BrowserRouter>
      )}
      <ToastContainer />
    </ErrorBoundary>
  );
};

export default App;

