/**
 * Offline queue for site supervisors. Submissions that fail because the device is
 * offline are stored locally with an idempotency key and replayed when the
 * connection returns. The server validates everything again (no approval bypass)
 * and the idempotency key prevents duplicates.
 */
import { api, ApiError } from './api';
import { safeStorage, uid } from './utils';

export interface QueuedRequest { id: string; method: 'POST' | 'PUT'; url: string; body: unknown; label: string; createdAt: string; attempts: number; lastError?: string }
const KEY = 'structura-offline-queue';
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const offlineQueue = {
  list: (): QueuedRequest[] => safeStorage.get<QueuedRequest[]>(KEY, []),
  subscribe(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); },
  add(r: Omit<QueuedRequest, 'id' | 'createdAt' | 'attempts'> & { id?: string }) {
    const list = offlineQueue.list();
    list.push({ ...r, id: r.id ?? uid(), createdAt: new Date().toISOString(), attempts: 0 });
    safeStorage.set(KEY, list); emit();
  },
  remove(id: string) { safeStorage.set(KEY, offlineQueue.list().filter((x) => x.id !== id)); emit(); },
  async flush() {
    if (!navigator.onLine) return { synced: 0, failed: 0 };
    let synced = 0, failed = 0;
    for (const r of offlineQueue.list()) {
      try {
        await (r.method === 'PUT' ? api.put : api.post)(r.url, r.body, { headers: { 'Idempotency-Key': r.id } });
        offlineQueue.remove(r.id); synced++;
      } catch (e) {
        const err = e as ApiError;
        if (err.status === 0) break; // still offline
        failed++;
        safeStorage.set(KEY, offlineQueue.list().map((x) => (x.id === r.id ? { ...x, attempts: x.attempts + 1, lastError: err.message } : x)));
        emit();
      }
    }
    return { synced, failed };
  },
};

/** Submit with automatic offline fallback. Returns 'queued' if stored for later. */
export async function submitOrQueue<T>(method: 'POST' | 'PUT', url: string, body: unknown, label: string): Promise<T | 'queued'> {
  const id = uid();
  try {
    return await (method === 'PUT' ? api.put<T> : api.post<T>)(url, body, { headers: { 'Idempotency-Key': id } });
  } catch (e) {
    if ((e as ApiError).status === 0) { offlineQueue.add({ id, method, url, body, label }); return 'queued'; }
    throw e;
  }
}

/** Local draft autosave for long supervisor forms. */
export const drafts = {
  get: <T,>(key: string) => safeStorage.get<T | null>(`structura-draft:${key}`, null),
  set: (key: string, value: unknown) => safeStorage.set(`structura-draft:${key}`, value),
  clear: (key: string) => safeStorage.remove(`structura-draft:${key}`),
};
