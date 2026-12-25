'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from '../ui/AppLink';
import { Plus } from 'lucide-react';
import AppShell from '../AppShell';
import CommonButton from '../ui/CommonButton';
import SearchInput from '../ui/SearchInput';
import EmptyState from '../ui/EmptyState';
import ErrorState from '../ui/ErrorState';
import { SkeletonTable } from '../ui/Skeleton';
import Modal, { ModalCancelButton, ModalOkButton } from '../ui/Modal';
import ProjectSelect from '../ui/ProjectSelect';
import type { DesignSummary } from '@/lib/imd/designStore';
import styles from './imd.module.css';

export const STATUS_TONE: Record<string, string> = {
  draft: '', ready: 'badgeBlue', shared: 'badgeBlue', changes_requested: 'badgeAmber', quoted: 'badgeBlue', approved: 'badgeGreen', cancelled: ''
};
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

export default function InteriorDesignsView({ initialProjectId = '' }: { initialProjectId?: string }) {
  const router = useRouter();
  const [designs, setDesigns] = useState<DesignSummary[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [projectId, setProjectId] = useState(initialProjectId);
  const [name, setName] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setError('');
      const res = await fetch(initialProjectId ? `/api/interior/designs?projectId=${encodeURIComponent(initialProjectId)}` : '/api/interior/designs');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not load designs');
      setDesigns(json.designs);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load designs');
    }
  }, [initialProjectId]);
  useEffect(() => void load(), [load]);

  async function create() {
    setSaving(true);
    setFormError('');
    try {
      const res = await fetch('/api/interior/designs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ projectId, name }) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not create');
      router.push(`/interior/designs/${json.id}`);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not create');
      setSaving(false);
    }
  }

  const q = query.trim().toLowerCase();
  const rows = (designs || []).filter((d) => !q || `${d.name} ${d.project_name} ${d.client_name}`.toLowerCase().includes(q));

  return (
    <AppShell title="Interior Designs" subtitle="Room-by-room modular designs on your Sales projects, priced live into a BOQ and quotation.">
      <div className={styles.toolbar}>
        <SearchInput value={query} onChange={setQuery} placeholder="Search design, project or client" />
        <div className={styles.grow} />
        <CommonButton href="/interior/catalogue" variant="outlined">Catalogue</CommonButton>
        <CommonButton variant="primary" leadingIcon={<Plus size={16} />} onClick={() => setCreating(true)}>New design</CommonButton>
      </div>
      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : !designs ? (
        <SkeletonTable />
      ) : rows.length === 0 ? (
        <EmptyState title="No designs yet" message="Start a design on a Sales project, add rooms and modules, and the BOQ prices itself." />
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead><tr><th>Design</th><th>Project</th><th>Status</th><th className={styles.num}>Version</th><th className={styles.num}>Last total</th><th>By</th><th>Updated</th></tr></thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id}>
                  <td><Link href={`/interior/designs/${d.id}`}><strong>{d.name}</strong></Link></td>
                  <td>{d.project_name || d.client_name}<div className={styles.muted}>{d.client_name}</div></td>
                  <td><span className={`${styles.badge} ${STATUS_TONE[d.status] ? styles[STATUS_TONE[d.status]] : ''}`}>{d.status.replace('_', ' ')}</span></td>
                  <td className={styles.num}>{d.current_version ? `v${d.current_version}` : '—'}</td>
                  <td className={styles.num}>{d.grand_total != null ? inr(d.grand_total) : '—'}</td>
                  <td>{d.created_by_name}</td>
                  <td className={styles.muted}>{new Date(d.updated_at).toLocaleDateString('en-IN')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {creating && (
        <Modal
          title="New interior design"
          ariaLabel="New interior design"
          onClose={() => setCreating(false)}
          footer={<><ModalCancelButton onClick={() => setCreating(false)}>Cancel</ModalCancelButton><ModalOkButton onClick={create} disabled={saving || !projectId || !name.trim()}>{saving ? 'Creating…' : 'Create'}</ModalOkButton></>}
        >
          <div className={styles.grid2} style={{ gridTemplateColumns: '1fr' }}>
            <label className={styles.field}>Sales project *<ProjectSelect value={projectId} onChange={(id) => setProjectId(id)} required /></label>
            <label className={styles.field}>Design name *<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. 3BHK Kitchen + Wardrobes" /></label>
          </div>
          {formError && <p className={styles.error} role="alert">{formError}</p>}
        </Modal>
      )}
    </AppShell>
  );
}
