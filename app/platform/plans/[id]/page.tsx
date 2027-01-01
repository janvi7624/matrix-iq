import { redirect } from 'next/navigation';

// The fixed plans, add-ons and their rules were replaced by module-based
// pricing. Old links open the pricing dashboard.
export default function OldPlanPage() {
  redirect('/platform/plans');
}
