'use client';
import { useEffect, useRef } from 'react';

/**
 * Fills the username from the full name ("nanta.ravi.sharma") until the person
 * types their own — a username that still equals the last suggestion (or is
 * empty) keeps following the name.
 */
export function useUsernameSuggestion(name: string, username: string, setUsername: (value: string) => void) {
  const lastSuggested = useRef('');
  const current = useRef(username);
  current.current = username;
  useEffect(() => {
    if (current.current && current.current !== lastSuggested.current) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    const timer = setTimeout(async () => {
      const res = await fetch(`/api/users/username-suggestion?name=${encodeURIComponent(trimmed)}`).catch(() => null);
      const body: { username?: string } | null = res?.ok ? await res.json().catch(() => null) : null;
      if (!body?.username) return;
      if (current.current && current.current !== lastSuggested.current) return;
      lastSuggested.current = body.username;
      setUsername(body.username);
    }, 350);
    return () => clearTimeout(timer);
  }, [name, setUsername]);
}
