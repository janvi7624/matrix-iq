'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, Pause, Play, Trash2 } from 'lucide-react';
import Modal, { ModalCancelButton } from '@/components/ui/Modal';
import CommonButton from '@/components/ui/CommonButton';
import RowActions, { type RowAction } from '@/components/ui/RowActions';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/ToastProvider';
import styles from './platform.module.css';

// View / Pause–Resume / Delete for one organization.
//   - Organizations list: a ⋮ menu at the end of each row (variant 'row').
//   - The organization's page: labelled buttons in its header (variant 'page').
// Both ask first: pausing with a confirm, deleting by typing the organization's
// name. The home organization (NANTA) can be neither paused nor deleted.

interface OrgRef {
  id: string;
  name: string;
  status: string;
}

interface Props {
  org: OrgRef;
  isHome: boolean;
  /** Whether the viewer may pause / delete (platform owners and admins). */
  canManage: boolean;
  variant: 'row' | 'page';
  /** After a change: refresh the list, or (deleted) leave the org's page. */
  onChanged: (change: 'paused' | 'resumed' | 'deleted') => void;
}

export default function OrgActions({ org, isHome, canManage, variant, onChanged }: Props) {
  const confirm = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [typedName, setTypedName] = useState('');
  const [error, setError] = useState('');

  const manageable = canManage && !isHome && org.status !== 'deleted';
  const paused = org.status === 'suspended';

  async function togglePause() {
    const ok = await confirm(
      paused
        ? { title: `Resume ${org.name}?`, message: 'Its people can sign in and use MatrixIQ again straight away.', confirmLabel: 'Resume' }
        : {
            title: `Pause ${org.name}?`,
            message: 'Nobody in this organization can sign in, and anyone signed in now is stopped on their next action. Nothing is deleted — you can resume it any time.',
            confirmLabel: 'Pause organization',
            danger: true
          }
    );
    if (!ok) return;
    setBusy(true);
    const response = await fetch(`/api/platform/organizations/${org.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: paused ? 'active' : 'suspended' })
    }).catch(() => null);
    setBusy(false);
    if (!response?.ok) {
      const data = await response?.json().catch(() => ({}));
      toast.error(data?.error || 'Could not change the status.');
      return;
    }
    toast.success(paused ? `${org.name} resumed.` : `${org.name} paused.`);
    onChanged(paused ? 'resumed' : 'paused');
  }

  function askDelete() {
    setTypedName('');
    setError('');
    setDeleting(true);
  }

  async function confirmDelete() {
    setBusy(true);
    setError('');
    const response = await fetch(`/api/platform/organizations/${org.id}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmName: typedName })
    }).catch(() => null);
    setBusy(false);
    if (!response?.ok) {
      const data = await response?.json().catch(() => ({}));
      setError(data?.error || 'Could not delete the organization.');
      return;
    }
    setDeleting(false);
    toast.success(`${org.name} deleted.`);
    onChanged('deleted');
  }

  const nameMatches = typedName.trim().toLowerCase() === org.name.trim().toLowerCase();

  const menu: RowAction[] = [
    { key: 'view', label: 'View', icon: <Eye size={15} />, href: `/platform/organizations/${org.id}` },
    { key: 'pause', label: paused ? 'Resume organization' : 'Pause organization', icon: paused ? <Play size={15} /> : <Pause size={15} />, onClick: togglePause, hidden: !manageable, disabled: busy },
    { key: 'delete', label: 'Delete organization', icon: <Trash2 size={15} />, onClick: askDelete, destructive: true, hidden: !manageable, disabled: busy }
  ];

  if (variant === 'page' && !manageable) return null;

  return (
    // Stops clicks — including those inside the portalled menu and dialog,
    // which React still bubbles through here — from reaching the clickable row.
    <span className={styles.orgActions} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {variant === 'row' ? (
        <RowActions actions={menu} maxInline={0} label={`Actions for ${org.name}`} />
      ) : (
        <>
          <button type="button" className={paused ? styles.primary : styles.secondary} onClick={togglePause} disabled={busy}>
            {paused ? <Play size={15} /> : <Pause size={15} />} {paused ? 'Resume organization' : 'Pause organization'}
          </button>
          <button type="button" className={styles.dangerBtn} onClick={askDelete} disabled={busy}>
            <Trash2 size={15} /> Delete
          </button>
        </>
      )}

      {deleting && (
        <Modal
          title={`Delete ${org.name}?`}
          ariaLabel={`Delete ${org.name}`}
          onClose={() => setDeleting(false)}
          dismissible={!busy}
          footer={
            <>
              <ModalCancelButton onClick={() => setDeleting(false)} disabled={busy}>Cancel</ModalCancelButton>
              <CommonButton variant="destructiveSolid" onClick={confirmDelete} disabled={!nameMatches || busy} loading={busy} loadingLabel="Deleting…">
                Delete organization
              </CommonButton>
            </>
          }
        >
          <div className={styles.deleteBody}>
            <p>
              <strong>{org.name}</strong> will be removed from the list and nobody in it will be able to sign in. Its data is kept, and its short name becomes free for a new organization.
            </p>
            <label htmlFor={`del-${org.id}`}>
              Type <strong>{org.name}</strong> to confirm
            </label>
            <input
              id={`del-${org.id}`}
              value={typedName}
              onChange={(e) => setTypedName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && nameMatches && !busy) confirmDelete(); }}
              autoFocus
              autoComplete="off"
            />
            {error && <div className={styles.error}>{error}</div>}
          </div>
        </Modal>
      )}
    </span>
  );
}

/** The organization page's header buttons: refresh after pause/resume, back to the list after delete. */
export function OrgPageActions({ org, isHome }: { org: OrgRef; isHome: boolean }) {
  const router = useRouter();
  return (
    <OrgActions
      org={org}
      isHome={isHome}
      canManage
      variant="page"
      onChanged={(change) => (change === 'deleted' ? router.push('/platform/organizations') : router.refresh())}
    />
  );
}
