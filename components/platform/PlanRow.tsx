'use client';

import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, Pencil } from 'lucide-react';
import RowActions from '@/components/ui/RowActions';
import styles from './platform.module.css';

// A Plans & pricing table row that opens the plan's editor when clicked (or
// Enter when focused) — same behaviour as the Organizations table rows — and
// ends with an Edit action button (View for read-only platform roles).
export default function PlanRow({ id, name, canEdit, children }: { id: string; name: string; canEdit: boolean; children: ReactNode }) {
  const router = useRouter();
  const href = `/platform/plans/${id}`;
  const open = () => router.push(href);
  const verb = canEdit ? 'Edit' : 'View';
  return (
    <tr
      className={styles.clickRow}
      onClick={open}
      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) open(); }}
      tabIndex={0}
      aria-label={`${verb} ${name} plan`}
      title={`${verb} ${name} plan`}
    >
      {children}
      <td className={styles.actionsCell}>
        <RowActions
          label={`Actions for ${name}`}
          actions={[{ key: 'edit', label: verb, icon: canEdit ? <Pencil size={14} /> : <Eye size={14} />, href, title: `${verb} ${name} plan` }]}
        />
      </td>
    </tr>
  );
}
