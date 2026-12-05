import type { PgInt4, PgText, PgTimestamptz } from '@/types/minipay';

export function unwrapText(val: PgText | string | null | undefined): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  return val.Valid && val.String ? val.String : '';
}

export function unwrapInt(val: PgInt4 | number | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') return val;
  return val.Valid && val.Int32 !== undefined ? val.Int32 : null;
}

export function unwrapTime(val: PgTimestamptz | string | null | undefined): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  return val.Valid && val.Time ? val.Time : '';
}

export function formatCurrency(minorUnits: number, currency = 'usd'): string {
  const code = currency.toUpperCase();
  const isZeroDecimal = code === 'JPY';
  const major = isZeroDecimal ? minorUnits : minorUnits / 100;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: isZeroDecimal ? 0 : 2,
      maximumFractionDigits: isZeroDecimal ? 0 : 2,
    }).format(major);
  } catch {
    return `${major.toFixed(2)} ${code}`;
  }
}

export function formatDateTime(val: PgTimestamptz | string | null | undefined): string {
  const iso = unwrapTime(val);
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatShortTime(val: PgTimestamptz | string | null | undefined): string {
  const iso = unwrapTime(val);
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function decodeBase64Json(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    const decoded = atob(raw);
    return JSON.parse(decoded);
  } catch {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
}

export interface ParsedMetricSample {
  name: string;
  labels: Record<string, string>;
  value: number;
  help?: string;
  type?: string;
}

export function parsePrometheusMetrics(raw: string): ParsedMetricSample[] {
  if (!raw) return [];
  const lines = raw.split('\n');
  const helpMap: Record<string, string> = {};
  const typeMap: Record<string, string> = {};
  const samples: ParsedMetricSample[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('# HELP ')) {
      const rest = trimmed.slice(7);
      const sp = rest.indexOf(' ');
      if (sp > 0) helpMap[rest.slice(0, sp)] = rest.slice(sp + 1);
      continue;
    }
    if (trimmed.startsWith('# TYPE ')) {
      const rest = trimmed.slice(7);
      const sp = rest.indexOf(' ');
      if (sp > 0) typeMap[rest.slice(0, sp)] = rest.slice(sp + 1);
      continue;
    }
    if (trimmed.startsWith('#')) continue;

    const match = trimmed.match(/^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{([^}]*)\})?\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)$/);
    if (!match) continue;
    const [, name, labelStr, valStr] = match;
    const labels: Record<string, string> = {};
    if (labelStr) {
      const labelRegex = /([a-zA-Z_][a-zA-Z0-9_]*)="([^"]*)"/g;
      let m: RegExpExecArray | null;
      while ((m = labelRegex.exec(labelStr)) !== null) {
        labels[m[1]] = m[2];
      }
    }
    samples.push({
      name,
      labels,
      value: Number(valStr),
      help: helpMap[name],
      type: typeMap[name],
    });
  }
  return samples;
}

