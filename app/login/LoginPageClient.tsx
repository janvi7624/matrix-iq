'use client';

import { FormEvent, Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Image from 'next/image';
import Link from '@/components/ui/AppLink';
import { Eye, EyeOff } from 'lucide-react';
import base from '@/components/landing/landing.module.css';
import SiteHeader from '@/components/landing/SiteHeader';
import { usePublicScene } from '@/components/landing/publicScene';
import visualStyles from '@/components/auth/matrixLoginVisual.module.css';
import LoginShowcase from '@/components/auth/LoginShowcase';
import showcaseStyles from '@/components/auth/loginShowcase.module.css';
import { BRAND } from '@/lib/branding';
import CommonButton from '@/components/ui/CommonButton';
import { clearFetchCache } from '@/lib/fetchCached';
import { POWERED_BY, type OrgBranding } from '@/lib/orgBrandingShared';
// Also registers the shell-data store's sign-out hook, so clearFetchCache()
// below clears its sessionStorage copy (the store module isn't otherwise
// loaded on the login page).
import { rememberOrgBranding } from '@/lib/shellDataStore';

/**
 * The form card's logo: the organization this address belongs to (resolved
 * on the server, app/login/page.tsx). NANTA's is the same image as always;
 * an organization without a logo shows its name in the logo's place.
 */
function FormLogo({ branding }: { branding: OrgBranding }) {
  if (!branding.logoUrl) return <div className={visualStyles.formLogoText}>{branding.displayName}</div>;
  return <Image src={branding.logoUrl} alt={`${branding.displayName} logo`} width={96} height={96} className={visualStyles.formLogo} unoptimized />;
}

// The form's fields/ids/validation/error handling/auth call are untouched
// from the original pre-redesign version — only the surrounding shell (now
// a full-page animated background with this card floating centered and
// transparent on top of it, instead of a side-by-side split) and the class
// names feeding its transparent/glassmorphic look are new. See
// components/auth/MatrixLoginVisual.tsx for the animated background.
function LoginForm({ branding }: { branding: OrgBranding }) {
  usePublicScene('login');
  const searchParams = useSearchParams();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Sent here by the idle timeout (components/SessionTimeoutWatcher.tsx)
  // rather than by a failed login — without this the person just finds
  // themselves back at a login screen with no explanation.
  const timedOut = searchParams.get('timeout') === '1';

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    // Controlled validation instead of the browser's native required-field
    // popup — that popup is anchored to whichever field is invalid, not to
    // this glassmorphic card, and behaves inconsistently across browsers on
    // a full-viewport fixed layout like this one. Uses the same .formError
    // slot as the fetch's own errors below.
    if (!username.trim() || !password.trim()) {
      setError('Please enter both username and password.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        setError(body?.error || 'Invalid username or password.');
        return;
      }
      // Hard navigation, not router.push()+refresh() — a client-side push
      // here is an RSC fetch, and if proxy.ts's mustChangePassword gate
      // redirects it (temp-password accounts get sent to /change-password
      // instead of `next`), the redirected request still carries RSC
      // headers, so the server returns raw flight-payload text instead of
      // rendered HTML. A full navigation always gets real HTML back.
      const next = searchParams.get('next') || '/';
      // Fresh session: forget any menu/quick-actions/notification data a
      // previous session in this tab left behind (an expired session never
      // ran sign-out). The sidebar then loads once for THIS user.
      clearFetchCache();
      // The app's header then paints this organization's logo on its first
      // frame instead of waiting for /api/sidebar.
      rememberOrgBranding(branding);
      window.location.href = next;
    } catch {
      setError('Could not reach the login API.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={`${base.page} ${visualStyles.pageRoot}`}>
      {/* Same header as the public pages (components/landing). */}
      <SiteHeader current="login" />
      {/* Split hero: a live glimpse of the product on the left
          (components/auth/LoginShowcase.tsx), sign-in on the right. */}
      <div className={showcaseStyles.split}>
      <LoginShowcase />
      <div className={showcaseStyles.formSide}>
        <form className={visualStyles.formCard} onSubmit={handleSubmit} noValidate>
          <FormLogo branding={branding} />
          <h1>{BRAND.appName}</h1>
          <span className={visualStyles.formSub}>
            {BRAND.tagline}
            <br />
            Sign in with your username and password to continue.
          </span>
          <div
            className={`${visualStyles.formError} ${error || (timedOut && !busy) ? visualStyles.formErrorVisible : ''}`}
            role="alert"
            aria-hidden={!error && !timedOut}
          >
            {error || (timedOut ? 'You were signed out because the session was idle. Please sign in again.' : '')}
          </div>
          <div className={visualStyles.formField}>
            <label htmlFor="loginUsername">Username</label>
            <input id="loginUsername" type="text" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus />
          </div>
          <div className={visualStyles.formField}>
            <label htmlFor="loginPassword">Password</label>
            <div className={visualStyles.formPasswordWrap}>
              <input
                id="loginPassword"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                className={visualStyles.formPasswordToggle}
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                tabIndex={-1}
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>
          <CommonButton type="submit" variant="primary" fullWidth style={{ marginTop: 6 }} loading={busy} loadingLabel="Signing in...">
            Sign in
          </CommonButton>
          <p className={visualStyles.formPoweredBy}>{POWERED_BY}</p>
        </form>
      </div>
      </div>
    </div>
  );
}

export default function LoginPageClient({ branding }: { branding: OrgBranding }) {
  return (
    <Suspense fallback={<div className={visualStyles.pageRoot} />}>
      <LoginForm branding={branding} />
    </Suspense>
  );
}
