import { api } from './api';
import type { WebhooksResponse } from '@/types/minipay';

export const webhooksService = {
  async listWebhooks(params?: { state?: string; search?: string }): Promise<WebhooksResponse> {
    const res = await api.get<WebhooksResponse>('/api/webhooks', { params });
    return res.data;
  },

  async retryWebhook(id: string): Promise<{ success: boolean; message: string }> {
    const body = new URLSearchParams({ id });
    const res = await api.post('/api/retry-webhook', body);
    return res.data;
  },
};

