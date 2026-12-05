import { api } from './api';
import type { LedgerResponse } from '@/types/minipay';

export const ledgerService = {
  async getLedger(params?: { page?: number; direction?: string; search?: string }): Promise<LedgerResponse> {
    const res = await api.get<LedgerResponse>('/api/ledger', { params });
    return res.data;
  },
};

