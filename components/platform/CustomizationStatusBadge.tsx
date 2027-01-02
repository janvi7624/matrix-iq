import { StatusPill } from '@/components/customization/parts';
import type { CustomizationStatus } from '@/lib/platform/customizationRules';
import { PLATFORM_GUIDE } from '@/lib/platform/customizationGuide';

/** Amber = our turn, blue = waiting for the client, green = finished, grey = stopped. */
export function CustomizationStatusBadge({ status }: { status: CustomizationStatus }) {
  return <StatusPill tone={PLATFORM_GUIDE[status].tone}>{PLATFORM_GUIDE[status].label}</StatusPill>;
}
