import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

// Everything in public/ can be downloaded by anyone, signed in or not.

/** Pictures need no approval. */
const PICTURE = /\.(png|jpe?g|webp|svg|gif|ico)$/i;

/** Every other file in public/ has to be listed here: only add one that is meant for the whole world. */
const APPROVED = new Set([
  'llms.txt', // for AI agents and search engines
  'samples/interior-2bhk-sample.dxf' // sample floor plan, made by scripts/make-sample-dxf.js
]);

export const needsApproval = (file: string) => !PICTURE.test(file) && !APPROVED.has(file);

/** Every file under `dir`, as paths with forward slashes. */
export const filesIn = (dir: string) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
