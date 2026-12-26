'use client';

import { useState } from 'react';
import { Search } from 'lucide-react';
import { AiNotice } from '../ai/AiUi';
import CommonButton from '../ui/CommonButton';
import Input from '../ui/Input';
import Modal from '../ui/Modal';
import Select from '../ui/Select';
import { useToast } from '../ui/ToastProvider';
import { DISCOVERY_CATEGORIES, MAX_ADD, type DiscoveredCompany, type DiscoveryCategory } from '@/lib/acquisition/discovery/types';
import styles from './acquisition.module.css';

interface Found {
  searchId: string;
  cached: boolean;
  searchedAt: string;
  truncated: boolean;
  companies: (DiscoveredCompany & { alreadyProspect: boolean })[];
  attribution: { text: string; url: string };
  /** What these results are for, which may no longer be what the form says. */
  title: string;
}

async function post<T>(url: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || 'The search did not finish. Try again in a few minutes.');
  return data as T;
}

export default function DiscoverModal({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const toast = useToast();
  const [city, setCity] = useState('');
  const [category, setCategory] = useState<DiscoveryCategory>('hospital');
  const [found, setFound] = useState<Found | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<'search' | 'add' | ''>('');
  const [err, setErr] = useState('');

  const search = async () => {
    if (busy || !city.trim()) return;
    setBusy('search');
    setErr('');
    setFound(null);
    setPicked(new Set());
    try {
      const r = await post<Omit<Found, 'title'>>('/api/acquisition/discovery', { city, category });
      setFound({ ...r, title: `${DISCOVERY_CATEGORIES[category].label} in ${city.trim()}` });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const add = async () => {
    if (!found) return;
    setBusy('add');
    setErr('');
    try {
      const r = await post<{ created: number; duplicates: number; rejected: number }>('/api/acquisition/discovery/add', { searchId: found.searchId, ids: [...picked] });
      const notes = [r.duplicates && `${r.duplicates} already a prospect`, r.rejected && `${r.rejected} could not be added`].filter(Boolean).join(', ');
      const message = `${r.created} prospect${r.created === 1 ? '' : 's'} added${notes ? ` (${notes})` : ''}.`;
      if (r.created) toast.success(message);
      else toast.error(message);
      setFound({ ...found, companies: found.companies.map((c) => (picked.has(c.externalId) ? { ...c, alreadyProspect: true } : c)) });
      setPicked(new Set());
      onAdded();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };
  const fresh = found?.companies.filter((c) => !c.alreadyProspect) ?? [];
  const full = picked.size >= MAX_ADD;

  return (
    <Modal title="Find companies" ariaLabel="Find companies" onClose={onClose} size="wide"
      footer={<>
        <CommonButton variant="ghost" onClick={onClose}>Close</CommonButton>
        <CommonButton variant="primary" onClick={add} loading={busy === 'add'} disabled={!picked.size || !!busy}>
          {picked.size ? `Add ${picked.size} prospect${picked.size === 1 ? '' : 's'}` : 'Add prospects'}
        </CommonButton>
      </>}>
      <div className={styles.body} style={{ padding: 0 }}>
        <form className={styles.discoverForm} onSubmit={(e) => { e.preventDefault(); void search(); }}>
          <label><span className={styles.label}>City</span><Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Surat" maxLength={80} /></label>
          <div>
            <span className={styles.label}>Type of company</span>
            <Select value={category} onValueChange={(v) => setCategory(v as DiscoveryCategory)} aria-label="Type of company">
              {Object.entries(DISCOVERY_CATEGORIES).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
            </Select>
          </div>
          <CommonButton type="submit" variant="secondary" leadingIcon={<Search size={15} />} loading={busy === 'search'} disabled={!city.trim() || !!busy}>Search</CommonButton>
        </form>
        <div role="status">
          {busy === 'search' && <span className={styles.muted}>Searching the map. This can take up to a minute when the map service is busy.</span>}
        </div>
        {err && <AiNotice tone="error">{err}</AiNotice>}
        {!found && !busy && !err && (
          <span className={styles.muted}>Looks within 15 km of the city centre on a public map. Lists are not complete: hospitals are covered well, most other types only partly.</span>
        )}
        {found && (
          <>
            <div className={styles.actions}>
              <strong>{found.title}: {found.companies.length}{found.truncated ? '+' : ''}</strong>
              {found.cached && <span className={styles.muted}>Saved search from {new Date(found.searchedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</span>}
              {fresh.length > 0 && (
                <CommonButton size="sm" variant="ghost" disabled={!!busy} style={{ marginLeft: 'auto' }}
                  onClick={() => setPicked(picked.size ? new Set() : new Set(fresh.slice(0, MAX_ADD).map((c) => c.externalId)))}>
                  {picked.size ? 'Clear selection' : `Select ${fresh.length > MAX_ADD ? `first ${MAX_ADD}` : 'all'}`}
                </CommonButton>
              )}
            </div>
            {found.truncated && <span className={styles.muted}>The map has more than this. Only the first {found.companies.length} are listed.</span>}
            {found.companies.length ? (
              <ul className={styles.found}>
                {found.companies.map((c) => {
                  const on = picked.has(c.externalId);
                  return (
                    <li key={c.externalId}>
                      <label className={styles.check}>
                        <input type="checkbox" checked={on} disabled={c.alreadyProspect || !!busy || (full && !on)} onChange={() => toggle(c.externalId)} />
                        <span className={styles.contactWho}>
                          <span className={styles.company}>{c.name}</span>
                          {(c.website || c.locality) && <span className={styles.muted}>{[c.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/.*$/, ''), c.locality].filter(Boolean).join(' · ')}</span>}
                        </span>
                        {c.alreadyProspect && <span className={`${styles.chip} ${styles.chip_draft}`}>Already a prospect</span>}
                      </label>
                    </li>
                  );
                })}
              </ul>
            ) : <span className={styles.muted}>Nothing of this type is on the map there. Try another type or a nearby city.</span>}
            <span className={styles.muted}>
              Each company you add gets one paid AI research run. Add up to {MAX_ADD} at a time. Map data{' '}
              <a href={found.attribution.url} target="_blank" rel="noopener noreferrer">{found.attribution.text}</a>.
            </span>
          </>
        )}
      </div>
    </Modal>
  );
}
