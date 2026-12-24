'use client';

import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, Pencil } from 'lucide-react';
import RowActions from '@/components/ui/RowActions';
import styles from './platform.module.css';

// A Platform table row that opens `href` when clicked (or Enter when
// focused), ending with an Edit action button (View for read-only roles).
// `label` names the row for screen readers, e.g. "Growth plan".
export default function LinkRow({ href, label, canEdit, children }: { href: string; label: string; canEdit: boolean; children: ReactNode }) {
  const router = useRouter();
  const open = () => router.push(href);
  const verb = canEdit ? 'Edit' : 'View';
  return (
    <tr
      className={styles.clickRow}
      onClick={open}
      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) open(); }}
      tabIndex={0}
      aria-label={`${verb} ${label}`}
      title={`${verb} ${label}`}
    >
      {children}
      <td className={styles.actionsCell}>
        <RowActions
          label={`Actions for ${label}`}
          actions={[{ key: 'edit', label: verb, icon: canEdit ? <Pencil size={14} /> : <Eye size={14} />, href, title: `${verb} ${label}` }]}
        />
      </td>
    </tr>
  );
}
