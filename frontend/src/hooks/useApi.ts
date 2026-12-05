import { useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, ApiError, qs } from '@/lib/api';

export function useGet<T = any>(url: string | null, params?: Record<string, unknown>, opts: Partial<UseQueryOptions<T>> = {}) {
  const full = url ? `${url}${qs(params)}` : null;
  return useQuery<T>({ queryKey: [full], queryFn: () => api.get<T>(full!), enabled: !!full, ...opts });
}

type Method = 'post' | 'put' | 'patch' | 'del';
/** Mutation with toast feedback and cache invalidation by URL prefix. */
export function useMut<TBody = any, TRes = any>(method: Method, url: string | ((b: TBody) => string), o: { success?: string; invalidate?: string[]; onSuccess?: (r: TRes, b: TBody) => void; silent?: boolean } = {}) {
  const qc = useQueryClient();
  return useMutation<TRes, ApiError, TBody>({
    mutationFn: (body: TBody) => {
      const u = typeof url === 'function' ? url(body) : url;
      return method === 'del' ? api.del<TRes>(u) : (api[method] as any)(u, body);
    },
    onSuccess: (r, b) => {
      if (o.success) toast.success(o.success);
      const prefixes = o.invalidate ?? [];
      qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === 'string' && prefixes.some((p) => (q.queryKey[0] as string).startsWith(p)) });
      o.onSuccess?.(r, b);
    },
    onError: (e) => { if (!o.silent) toast.error(e.message); },
  });
}
