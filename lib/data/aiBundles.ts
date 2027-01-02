import type { AiPrices } from './fixedPrices';

// Types and sums only. This file reaches the browser; the amounts are in
// lib/data/builtin/fixedPrices.ts (server only).

export type AiSlabTiers = [number, number, number, number, number];

export interface AiBundle {
  name: string;
  /** Sheet code, e.g. B1-S, N3. */
  code?: string;
  variant?: string;
  description: string;
  /** Analytics in the bundle (display only). Empty means "all analytics". */
  includedFeatureNames: string[];
  /** Software installation ₹/camera (one-time); a minimum per site applies. */
  installationPerCamera?: number;
  /** Customer licence ₹/camera, ONE-TIME perpetual, at each slab: [1–25, 26–60, 61–100, 101–500, 500+]. */
  tiers: AiSlabTiers;
  /** Partner / AD Distributor licence by slab (licence only). Missing → derived from the channel discount. */
  partnerTiers?: AiSlabTiers;
  distributorTiers?: AiSlabTiers;
  /** Legacy fields kept for the Product Catalog editor. */
  aLaCarteValue: number;
  savingsPercent: number;
}

export function resolveBundleFeatureNames(bundle: AiBundle): string[] {
  return bundle.includedFeatureNames;
}

export type AiChannel = 'customer' | 'partner' | 'distributor';
export const AI_CHANNEL_LABEL: Record<AiChannel, string> = { customer: 'Customer', partner: 'Partner', distributor: 'AD Distributor' };

/** Licence ₹/camera for a bundle at a slab and channel tier. */
export function bundleLicenceRate(bundle: AiBundle, slabIndex: number, channel: AiChannel, prices: AiPrices): number {
  if (channel === 'partner') return bundle.partnerTiers?.[slabIndex] ?? Math.round((bundle.tiers[slabIndex] * (1 - prices.partnerDiscount)) / 100) * 100;
  if (channel === 'distributor') return bundle.distributorTiers?.[slabIndex] ?? Math.round((bundle.tiers[slabIndex] * (1 - prices.distributorDiscount)) / 100) * 100;
  return bundle.tiers[slabIndex];
}
