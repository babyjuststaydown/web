export class ApiError extends Error {
  status: number;
  code?: string;
  data?: Record<string, unknown>;

  constructor(message: string, status: number, code?: string, data?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string | null;
  } = {}
): Promise<T> {
  const { method = 'GET', body, token } = options;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'CELINE-Dashboard',
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const base = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  const url = path.startsWith('http://') || path.startsWith('https://')
    ? path
    : base
    ? `${base}${path.startsWith('/') ? path : `/${path}`}`
    : path;

  const res = await fetch(url, {
    method,
    headers,
    credentials: 'same-origin',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let payload: Record<string, unknown> = {};
  try {
    payload = (await res.json()) as Record<string, unknown>;
  } catch {
    payload = {};
  }

  if (!res.ok) {
    const message =
      typeof payload.error === 'string'
        ? payload.error
        : `Request failed with status ${res.status}`;
    const code = typeof payload.code === 'string' ? payload.code : undefined;
    throw new ApiError(message, res.status, code, payload);
  }

  return payload as T;
}

export function maskSecret(value: string, visibleTail = 4): string {
  if (!value) return '';
  if (value.length <= visibleTail + 2) {
    return '•'.repeat(value.length);
  }
  const head = value.slice(0, Math.min(4, value.length - visibleTail));
  const tail = value.slice(-visibleTail);
  return `${head}••••••••${tail}`;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return 'Lifetime';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}
