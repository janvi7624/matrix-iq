export interface AiAnalyticsFeature {
  category: string;
  name: string;
  tiers: [number, number, number, number, number];
  desc: string;
  /** Brochure use case with no list price yet (placeholder ₹3,000/cam). */
  placeholder?: boolean;
}

export const AI_SLAB_LABELS = ['1–25 Cameras', '26–60 Cameras', '61–100 Cameras', '101–500 Cameras', '500+ Cameras'];

export function getAiSlabIndex(cameraCount: number): number {
  if (cameraCount <= 25) return 0;
  if (cameraCount <= 60) return 1;
  if (cameraCount <= 100) return 2;
  if (cameraCount <= 500) return 3;
  return 4;
}
