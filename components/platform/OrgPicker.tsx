'use client';

import { useRouter } from 'next/navigation';
import Dropdown from '@/components/ui/Dropdown';

// Searchable organization picker that opens a page for the chosen org
// (e.g. /platform/support?org=<id>). Same Dropdown as the main panel.
export default function OrgPicker({
  orgs,
  value,
  basePath,
  placeholder = 'Choose an organization'
}: {
  orgs: { id: string; name: string; slug?: string }[];
  value: string;
  /** Page to open; the chosen id is added as ?org=<id>. */
  basePath: string;
  placeholder?: string;
}) {
  const router = useRouter();
  return (
    <Dropdown
      value={value}
      onChange={(id) => router.push(id ? `${basePath}?org=${encodeURIComponent(id)}` : basePath)}
      searchable
      label="Organization"
      placeholder={placeholder}
      ariaLabel="Organization"
      options={orgs.map((o) => ({ value: o.id, label: o.name, description: o.slug }))}
    />
  );
}
