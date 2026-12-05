/** Fetch wrapper: same-origin cookies + double-submit CSRF token, typed errors. */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: any) {
    super(message);
  }
  get fieldErrors(): Record<string, string[]> {
    return this.details?.fieldErrors ?? {};
  }
}

const csrf = () => document.cookie.split('; ').find((c) => c.startsWith('csrf='))?.split('=')[1] ?? '';

type Opts = { headers?: Record<string, string>; signal?: AbortSignal };

async function request<T>(method: string, url: string, body?: unknown, opts: Opts = {}): Promise<T> {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`/api${url}`, {
      method,
      credentials: 'include',
      signal: opts.signal,
      headers: {
        ...(isForm || body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(method !== 'GET' ? { 'X-CSRF-Token': decodeURIComponent(csrf()) } : {}),
        ...opts.headers,
      },
      body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
    });
  } catch (e) {
    throw new ApiError(0, 'NETWORK', 'You appear to be offline. Changes will sync when the connection returns.');
  }
  if (res.status === 204) return undefined as T;
  const ct = res.headers.get('content-type') ?? '';
  if (!ct.includes('application/json')) {
    if (!res.ok) throw new ApiError(res.status, 'HTTP', res.statusText);
    return (await res.blob()) as unknown as T;
  }
  const json = await res.json();
  if (!res.ok) {
    const err = json?.error ?? {};
    if (res.status === 401 && !url.startsWith('/auth/login') && !url.startsWith('/auth/me')) window.dispatchEvent(new Event('structura:unauthorized'));
    throw new ApiError(res.status, err.code ?? 'ERROR', err.message ?? 'Request failed', err.details);
  }
  return json.data as T;
}

export const api = {
  get: <T = any>(url: string, opts?: Opts) => request<T>('GET', url, undefined, opts),
  post: <T = any>(url: string, body?: unknown, opts?: Opts) => request<T>('POST', url, body ?? {}, opts),
  put: <T = any>(url: string, body?: unknown, opts?: Opts) => request<T>('PUT', url, body ?? {}, opts),
  patch: <T = any>(url: string, body?: unknown, opts?: Opts) => request<T>('PATCH', url, body ?? {}, opts),
  del: <T = any>(url: string, opts?: Opts) => request<T>('DELETE', url, undefined, opts),
  upload: <T = any>(url: string, form: FormData, opts?: Opts) => request<T>('POST', url, form, opts),
  download: async (url: string, filename: string) => {
    const res = await fetch(`/api${url}`, { credentials: 'include' });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw new ApiError(res.status, j?.error?.code ?? 'HTTP', j?.error?.message ?? 'Download failed');
    }
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  },
};

/** Builds a query string, skipping empty values. */
export const qs = (params: Record<string, unknown> = {}) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
