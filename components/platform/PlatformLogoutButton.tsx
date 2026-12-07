'use client';

import styles from './platform.module.css';

export default function PlatformLogoutButton() {
  async function logout() {
    await fetch('/api/platform/auth/logout', { method: 'POST' }).catch(() => null);
    window.location.href = '/platform/login';
  }
  return (
    <button type="button" className={styles.linkBtn} onClick={logout}>
      Log out
    </button>
  );
}
