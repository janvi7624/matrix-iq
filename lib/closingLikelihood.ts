import type { ProjectPriority } from './types';

// One "Closing Likelihood" choice drives both stored fields: the closing
// probability % and the (3-level) project priority. Standard sales-pipeline
// weights, so a pick is never a free-typed guess.
export type ClosingLikelihood = 'very_low' | 'low' | 'medium' | 'high' | 'very_high';

export const CLOSING_LIKELIHOODS: { value: ClosingLikelihood; label: string; percent: number; priority: ProjectPriority }[] = [
  { value: 'very_low', label: 'Very Low', percent: 10, priority: 'low' },
  { value: 'low', label: 'Low', percent: 25, priority: 'low' },
  { value: 'medium', label: 'Medium', percent: 50, priority: 'medium' },
  { value: 'high', label: 'High', percent: 75, priority: 'high' },
  { value: 'very_high', label: 'Very High', percent: 90, priority: 'high' }
];

export function likelihoodOf(value: string): (typeof CLOSING_LIKELIHOODS)[number] {
  return CLOSING_LIKELIHOODS.find((l) => l.value === value) ?? CLOSING_LIKELIHOODS[2];
}
