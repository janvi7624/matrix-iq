'use client';

import { useProjectLeads } from './useProjectLeads';
import Select from './Select';

interface ProjectLeadFieldProps {
  value: string;
  onChange: (userId: string) => void;
  required?: boolean;
  disabled?: boolean;
}

// Project Lead / Mentor dropdown — NANTA's fixed short list (lib/projectLeadOptions.ts),
// or the organization's own admins and managers anywhere else (lib/orgPeople.ts);
// same idea as ProjectSourceField's fixed Source list, but the value is the
// lead's user id since the lead sees their led projects in their own Project
// Dashboard. Options come from GET /api/projects/leads so a deactivated lead
// drops out here without a code change.
export default function ProjectLeadField({ value, onChange, required, disabled }: ProjectLeadFieldProps) {
  const leads = useProjectLeads();
  return (
    <Select required={required} disabled={disabled || !leads} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{!leads ? 'Loading…' : '— Select project lead —'}</option>
      {(leads || []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
    </Select>
  );
}
