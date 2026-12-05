import { useState } from 'react';
import { KeyRound, Laptop, ShieldCheck, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { ago, humanize } from '@/lib/format';
import { useGet, useMut } from '@/hooks/useApi';
import { Avatar, Badge, Button, Card, CardHeader, Field, Input } from '@/components/ui/primitives';
import { PageHeader } from '@/components/ui/layout-bits';
import { useConfirm } from '@/components/ui/overlay';

export function ProfilePage() {
  const { me, refresh } = useAuth();
  const confirm = useConfirm();
  const [profile, setProfile] = useState({ name: me?.user.name ?? '', phone: me?.user.phone ?? '' });
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const [mfa, setMfa] = useState<{ qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const sessions = useGet<any[]>('/auth/sessions');
  const saveProfile = useMut('patch', '/auth/profile', { success: 'Profile updated', onSuccess: () => refresh() });
  const changePw = useMut('post', '/auth/change-password', { success: 'Password changed — other sessions signed out', onSuccess: () => setPw({ currentPassword: '', newPassword: '' }) });
  const revoke = useMut('del', (id: string) => `/auth/sessions/${id}`, { success: 'Session revoked', invalidate: ['/auth/sessions'] });

  return (
    <>
      <PageHeader title="My profile" subtitle="Account, security and active sessions" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <div className="mb-5 flex items-center gap-4">
            <Avatar name={me?.user.name} size={56} />
            <div><div className="text-lg font-semibold">{me?.user.name}</div><div className="text-muted">{me?.user.email}</div><Badge tone="accent" className="mt-1">{humanize(me?.user.role)}</Badge></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Full name"><Input value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} /></Field>
            <Field label="Phone"><Input value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} /></Field>
          </div>
          <Button className="mt-4" variant="primary" loading={saveProfile.isPending} onClick={() => saveProfile.mutate(profile)}>Save changes</Button>
        </Card>
        <Card className="p-5" delay={60}>
          <h3 className="mb-4 flex items-center gap-2 font-semibold"><KeyRound className="h-4 w-4 text-accent-2" />Change password</h3>
          <div className="grid gap-3">
            <Field label="Current password"><Input type="password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} /></Field>
            <Field label="New password" hint="8+ characters, an uppercase letter and a number"><Input type="password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} /></Field>
          </div>
          <Button className="mt-4" loading={changePw.isPending} onClick={() => changePw.mutate(pw)}>Update password</Button>
        </Card>
        <Card className="p-5" delay={100}>
          <h3 className="mb-1 flex items-center gap-2 font-semibold"><ShieldCheck className="h-4 w-4 text-accent-2" />Two-factor authentication</h3>
          <p className="mb-4 text-[12.5px] text-muted">Protect your account with a time-based code from Google Authenticator, Authy or 1Password.</p>
          {me?.user.mfaEnabled ? (
            <div className="flex items-center gap-3">
              <Badge tone="good" dot>Enabled</Badge>
              <Button size="sm" variant="ghost" onClick={async () => {
                const password = window.prompt('Enter your password to disable two-factor authentication');
                if (!password) return;
                try { await api.post('/auth/mfa/disable', { password }); toast.success('Two-factor disabled'); refresh(); } catch (e: any) { toast.error(e.message); }
              }}>Disable</Button>
            </div>
          ) : mfa ? (
            <div className="flex flex-wrap items-start gap-5">
              <img src={mfa.qr} alt="Authenticator QR code" className="h-40 w-40 rounded-xl border border-line bg-white p-2" />
              <div className="min-w-[200px] flex-1 space-y-3">
                <p className="text-[12px] text-muted">Scan the QR code, or enter this key: <code className="break-all rounded bg-elevated px-1.5 py-0.5 text-fg">{mfa.secret}</code></p>
                <Field label="6-digit code"><Input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} /></Field>
                <Button variant="primary" onClick={async () => { try { await api.post('/auth/mfa/enable', { code }); toast.success('Two-factor enabled'); setMfa(null); refresh(); } catch (e: any) { toast.error(e.message); } }}>Verify & enable</Button>
              </div>
            </div>
          ) : <Button onClick={async () => setMfa(await api.post('/auth/mfa/setup'))} icon={<Smartphone className="h-4 w-4" />}>Set up authenticator</Button>}
        </Card>
        <Card delay={140}>
          <CardHeader title="Active sessions" subtitle="Signed-in devices — revoke anything you don't recognise" />
          <ul className="divide-y divide-line px-5 pb-3 pt-2">
            {(sessions.data ?? []).map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-3">
                <Laptop className="h-4 w-4 text-muted" />
                <div className="min-w-0 flex-1"><div className="truncate text-[12.5px]">{s.userAgent || 'Unknown device'}</div><div className="text-[11.5px] text-subtle">{s.ip} · active {ago(s.lastSeenAt)}</div></div>
                {s.current ? <Badge tone="good">This device</Badge> : <Button size="sm" variant="ghost" onClick={async () => { if ((await confirm({ title: 'Revoke this session?', tone: 'danger', confirmLabel: 'Revoke' })).ok) revoke.mutate(s.id); }}>Revoke</Button>}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
