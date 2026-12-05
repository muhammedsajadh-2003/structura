import { createContext, useCallback, useContext, useEffect, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

export type Role = 'SAAS_OWNER' | 'COMPANY_OWNER' | 'SITE_SUPERVISOR';
export interface Me {
  user: { id: string; role: Role; companyId: string | null; email: string; name: string; phone?: string; mfaEnabled: boolean; lastLoginAt?: string };
  company: null | { id: string; code: string; name: string; legalName?: string; logoUrl: string | null; status: string; brandColor?: string };
  entitlements: null | {
    features: string[]; limits: Record<string, number>; usage: Record<string, number>; writable: boolean; reason: string | null;
    subscription: null | { planName: string; planCode: string; status: string; effectiveStatus: string; currentPeriodEnd: string; trialEndsAt: string | null; graceEndsAt: string | null };
  };
  companySettings: null | { currency: string; supervisorCanSeeWages: boolean; supervisorCanSeeClient: boolean };
  announcements: Array<{ id: string; title: string; body: string; level: string }>;
  support: null | { companyId: string; expiresAt: string };
  platform: { name: string; maintenance: boolean };
}

interface AuthCtx {
  me: Me | null;
  loading: boolean;
  refresh: () => Promise<unknown>;
  logout: () => Promise<void>;
  hasFeature: (f: string) => boolean;
  /** Role used for navigation (support sessions view the company workspace). */
  role: Role | null;
}
const Ctx = createContext<AuthCtx>(null as unknown as AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/auth/me').catch((e) => (e.status === 401 ? null : Promise.reject(e))), staleTime: 60_000, retry: false });
  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ['me'] }), [qc]);
  const logout = useCallback(async () => {
    await api.post('/auth/logout').catch(() => undefined);
    qc.clear();
    window.location.href = '/login';
  }, [qc]);
  useEffect(() => {
    const h = () => { qc.setQueryData(['me'], null); };
    window.addEventListener('structura:unauthorized', h);
    return () => window.removeEventListener('structura:unauthorized', h);
  }, [qc]);
  const me = q.data ?? null;
  const role: Role | null = me ? (me.support ? 'COMPANY_OWNER' : me.user.role) : null;
  return (
    <Ctx.Provider value={{ me, loading: q.isLoading, refresh, logout, role, hasFeature: (f) => !!me?.entitlements?.features.includes(f) }}>
      {children}
    </Ctx.Provider>
  );
}
export const useAuth = () => useContext(Ctx);
export const homeFor = (role: Role | null) => (role === 'SAAS_OWNER' ? '/admin' : role === 'SITE_SUPERVISOR' ? '/site' : role === 'COMPANY_OWNER' ? '/app' : '/login');
