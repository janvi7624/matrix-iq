'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import { registerStepUpDialog, type StepUpNeed } from '@/lib/platform/stepUpClient';
import styles from './platform.module.css';

// The step-up dialog (docs/enterprise-saas-audit.md §17), mounted once in the
// Platform layout. Someone with two-factor enters a current authenticator
// code; someone without it re-enters their sign-in password ('confirm'). With
// PLATFORM_MFA=required, someone without two-factor first sets it up
// (password → secret to add to an app → a code from it). Resolves true once
// the server accepted the confirmation.

type Stage = 'code' | 'confirm' | 'password' | 'secret';

export default function StepUpDialog() {
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<Stage>('code');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  useEffect(
    () =>
      registerStepUpDialog(
        (need: StepUpNeed) =>
          new Promise<boolean>((resolve) => {
            resolver.current?.(false);
            resolver.current = resolve;
            setStage(need === 'enroll' ? 'password' : need === 'password' ? 'confirm' : 'code');
            setCode('');
            setPassword('');
            setSetup(null);
            setError('');
            setOpen(true);
          })
      ),
    []
  );

  function finish(ok: boolean) {
    setOpen(false);
    setPassword('');
    setCode('');
    resolver.current?.(ok);
    resolver.current = null;
  }

  async function post(body: Record<string, unknown>) {
    setBusy(true);
    setError('');
    const response = await fetch('/api/platform/auth/step-up', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    setBusy(false);
    return { ok: response.ok, data: data as Record<string, unknown> };
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (stage === 'confirm') {
      const { ok, data } = await post({ action: 'password', password });
      setPassword('');
      if (ok) return finish(true);
      if (data.stepUp === 'required') return setStage('code');
      if (data.stepUp === 'enroll') return setStage('password');
      return setError(String(data.error || 'That password is not right.'));
    }
    if (stage === 'password') {
      const { ok, data } = await post({ action: 'setup', password });
      setPassword('');
      if (!ok) return setError(String(data.error || 'Could not start two-factor setup.'));
      setSetup({ secret: String(data.secret), uri: String(data.uri) });
      setStage('secret');
      return;
    }
    const { ok, data } = await post({ code });
    if (ok) return finish(true);
    if (data.stepUp === 'enroll') return setStage('password');
    setError(String(data.error || 'That code is not right.'));
  }

  if (!open) return null;
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="stepup-title" style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.45)', display: 'grid', placeItems: 'center', zIndex: 1000 }}>
      <form onSubmit={submit} className={styles.card} style={{ width: 'min(440px, 92vw)', padding: 20, display: 'grid', gap: 12 }} noValidate>
        <h2 id="stepup-title" style={{ margin: 0, fontSize: 18 }}>{stage === 'code' || stage === 'confirm' ? 'Confirm it’s you' : 'Set up two-factor sign-in'}</h2>
        {stage === 'code' && <p className={styles.muted} style={{ margin: 0 }}>This change needs a fresh code from your authenticator app. It stays confirmed for 10 minutes.</p>}
        {stage === 'password' && <p className={styles.muted} style={{ margin: 0 }}>Changes to infrastructure need two-step verification. Enter <strong>your own Platform sign-in password</strong> (the one you log in to this Platform with — not the database password) to set it up.</p>}
        {stage === 'confirm' && (
          <p className={styles.muted} style={{ margin: 0 }}>
            This change needs a fresh confirmation. Enter <strong>your own Platform sign-in password</strong> — the one you log in to this Platform with, not the
            database password. It stays confirmed for 10 minutes.
          </p>
        )}
        {(stage === 'password' || stage === 'confirm') && (
          <div className={styles.field}>
            <label htmlFor="stepup-password">Your Platform sign-in password</label>
            <input id="stepup-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
          </div>
        )}
        {stage === 'secret' && setup && (
          <div style={{ display: 'grid', gap: 6, fontSize: 14 }}>
            <span>Add this key to your authenticator app (Google Authenticator, Microsoft Authenticator, 1Password …), then enter the code it shows. It won’t be shown again.</span>
            <span className={styles.code} style={{ userSelect: 'all', wordBreak: 'break-all' }}>{setup.secret}</span>
            <a href={setup.uri} className={styles.muted}>Open in an authenticator app on this device</a>
          </div>
        )}
        {(stage === 'code' || stage === 'secret') && (
          <div className={styles.field}>
            <label htmlFor="stepup-code">6-digit code</label>
            <input id="stepup-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus />
          </div>
        )}
        {error && <div className={styles.error} role="alert">{error}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className={styles.secondary} onClick={() => finish(false)} disabled={busy}>Cancel</button>
          <button type="submit" className={styles.primary} disabled={busy || (stage === 'password' || stage === 'confirm' ? !password : code.length !== 6)}>
            {busy ? 'Checking…' : stage === 'password' ? 'Continue' : 'Confirm'}
          </button>
        </div>
      </form>
    </div>
  );
}
