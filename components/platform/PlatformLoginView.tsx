'use client';

import { FormEvent, useState } from 'react';
import MatrixIqMark from '@/components/MatrixIqMark';
import styles from './platform.module.css';
import { usePublicScene } from '@/components/landing/publicScene';

// /platform/login — password, then the authenticator code. On first login the
// password step returns a setup key to add to an authenticator app (Google /
// Microsoft Authenticator, Authy…); entering its code turns two-factor on.

type Step = 'password' | 'setup' | 'code';

export default function PlatformLoginView() {
  // Shared 3D network (dark) behind the card — see components/landing/publicScene.ts.
  usePublicScene('platform-login');
  const [step, setStep] = useState<Step>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function post(url: string, body: unknown) {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error || 'Something went wrong.');
    return data;
  }

  async function submitPassword(event: FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const data = await post('/api/platform/auth/login', { email, password });
      if (data.step === 'done') {
        window.location.href = '/platform';
        return;
      }
      setSetup(data.setup ?? null);
      setStep(data.step === 'setup' ? 'setup' : 'code');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(event: FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      await post('/api/platform/auth/verify', { code });
      window.location.href = '/platform';
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not verify the code.');
      setBusy(false);
    }
  }

  return (
    <div className={styles.loginWrap}>
      {step === 'password' ? (
        <form className={styles.loginCard} onSubmit={submitPassword} noValidate>
          <div className={styles.loginBrand}><MatrixIqMark size={36} />MatrixIQ Platform</div>
          <h1>Welcome back</h1>
          <p>Sign in to manage organizations, subscriptions, billing and usage. This panel is for the MatrixIQ platform team — organization users sign in at their own organization&apos;s address.</p>
          {error && <div className={styles.error}>{error}</div>}
          <div className={styles.field}>
            <label htmlFor="pl-email">Email</label>
            <input id="pl-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          </div>
          <div className={styles.field}>
            <label htmlFor="pl-password">Password</label>
            <input id="pl-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <button className={styles.primary} type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Continue'}</button>
        </form>
      ) : (
        <form className={styles.loginCard} onSubmit={submitCode} noValidate>
          <h1>{step === 'setup' ? 'Set up two-factor' : 'Enter your code'}</h1>
          {step === 'setup' && setup ? (
            <>
              <p>
                Open an authenticator app (Google Authenticator, Microsoft Authenticator, Authy…), choose <strong>Add account → Enter a setup key</strong>,
                and type this key. Account name: <strong>{email}</strong>. Type: time-based.
              </p>
              <div className={styles.setupKey}>{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</div>
              <p>Then enter the 6-digit code the app shows.</p>
            </>
          ) : (
            <p>Enter the 6-digit code from your authenticator app.</p>
          )}
          {error && <div className={styles.error}>{error}</div>}
          <div className={styles.field}>
            <label htmlFor="pl-code">6-digit code</label>
            <input id="pl-code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
          </div>
          <button className={styles.primary} type="submit" disabled={busy || code.replace(/\s/g, '').length !== 6}>{busy ? 'Checking…' : 'Verify and sign in'}</button>
          <button type="button" className={styles.secondary} onClick={() => { setStep('password'); setCode(''); setError(''); }}>Back</button>
        </form>
      )}
    </div>
  );
}
