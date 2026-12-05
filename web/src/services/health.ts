import { api } from './api';
import type { SystemHealthResponse } from '@/types/minipay';

export const healthService = {
  async getSystemHealth(): Promise<SystemHealthResponse> {
    const res = await api.get<SystemHealthResponse>('/api/system-health');
    return res.data;
  },
};

