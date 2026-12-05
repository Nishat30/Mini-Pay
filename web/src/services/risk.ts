import { api } from './api';
import type { RiskResponse } from '@/types/minipay';

export const riskService = {
  async getRiskData(params?: { outcome?: string; rule?: string }): Promise<RiskResponse> {
    const res = await api.get<RiskResponse>('/api/risk', { params });
    return res.data;
  },

  async reviewPayment(id: string, action: 'approve' | 'decline'): Promise<{ success: boolean; message: string }> {
    const body = new URLSearchParams({ id, action });
    const res = await api.post('/api/review-payment', body);
    return res.data;
  },
};

