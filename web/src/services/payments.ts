import { api } from './api';
import type {
  CreatePaymentBatchResponse,
  OverviewResponse,
  PaymentDetailResponse,
  PaymentsPageResponse,
  PlaygroundExecuteResponse,
} from '@/types/minipay';

export interface PaymentsFilterParams {
  page?: number;
  limit?: number;
  status?: string;
  merchant_id?: string;
  search?: string;
  min_amount?: string;
  max_amount?: string;
  date_from?: string;
  date_to?: string;
  sort_by?: string;
}

export const paymentsService = {
  async getOverview(): Promise<OverviewResponse> {
    const res = await api.get<OverviewResponse>('/api/overview');
    return res.data;
  },

  async listPayments(params: PaymentsFilterParams): Promise<PaymentsPageResponse> {
    const res = await api.get<PaymentsPageResponse>('/api/payments', { params });
    return res.data;
  },

  async getPaymentDetail(id: string): Promise<PaymentDetailResponse> {
    const res = await api.get<PaymentDetailResponse>('/api/payment-detail', {
      params: { id },
    });
    return res.data;
  },

  async refundPayment(id: string, amount: number): Promise<{ success: boolean; message: string }> {
    const body = new URLSearchParams({ id, amount: String(amount) });
    const res = await api.post('/api/refund-payment', body);
    return res.data;
  },

  async createPaymentBatch(payload: {
    merchant_id?: string;
    amount: number;
    currency: string;
    idempotency_key?: string;
    concurrency: number;
  }): Promise<CreatePaymentBatchResponse> {
    const body = new URLSearchParams({
      merchant_id: payload.merchant_id ?? '',
      amount: String(payload.amount),
      currency: payload.currency,
      idempotency_key: payload.idempotency_key ?? '',
      concurrency: String(payload.concurrency),
    });
    const res = await api.post<CreatePaymentBatchResponse>('/api/create-payment', body);
    return res.data;
  },

  async executePlayground(payload: {
    merchant_id?: string;
    amount: number;
    currency: string;
    description?: string;
    idempotency_key: string;
    auto_settle: boolean;
  }): Promise<PlaygroundExecuteResponse> {
    const res = await api.post<PlaygroundExecuteResponse>('/api/playground/execute', payload);
    return res.data;
  },

  async generateDemoTraffic(): Promise<{ success: boolean; message: string }> {
    const res = await api.post('/api/generate-demo-traffic');
    return res.data;
  },
};

