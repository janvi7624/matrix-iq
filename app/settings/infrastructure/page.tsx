import { redirect } from 'next/navigation';

// Infrastructure details are no longer shown to organizations — NANTA TECH
// manages them from the Platform (/platform/organizations/[id]).
export default function InfrastructureSettingsPage() {
  redirect('/dashboard');
}
