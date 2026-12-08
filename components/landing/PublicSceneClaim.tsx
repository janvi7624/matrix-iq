'use client';

import { usePublicScene, type ScenePreset } from './publicScene';

/** For server-component pages: claims the shared 3D layer with a preset. */
export default function PublicSceneClaim({ preset }: { preset: ScenePreset }) {
  usePublicScene(preset);
  return null;
}
