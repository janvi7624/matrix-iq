'use client';

import type { ReactNode } from 'react';
import LinkRow from './LinkRow';

// A Plans & pricing table row that opens the plan's editor when clicked (or
// Enter when focused) — same behaviour as the Organizations table rows — and
// ends with an Edit action button (View for read-only platform roles).
export default function PlanRow({ id, name, canEdit, children }: { id: string; name: string; canEdit: boolean; children: ReactNode }) {
  return (
    <LinkRow href={`/platform/plans/${id}`} label={`${name} plan`} canEdit={canEdit}>
      {children}
    </LinkRow>
  );
}
