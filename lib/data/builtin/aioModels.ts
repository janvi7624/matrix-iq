// Server only — reached through lib/builtinCatalog.ts, never from a client file.
import type { AioModel } from '../aioModels';

// Prices start at 0 — deliberately left for the business to fill in via the
// admin Product Catalog (same override mechanism every other product here
// uses), not guessed at.
export const aioModels: Record<string, AioModel> = {
  'AIO 108" FHD': { details: 'AIO Series 108" Full HD all-in-one LED display.', diagonalInches: 108, resolutionClass: 'FHD', price: 0 },
  'AIO 135" FHD': { details: 'AIO Series 135" Full HD all-in-one LED display.', diagonalInches: 135, resolutionClass: 'FHD', price: 0 },
  'AIO 162" 4K': { details: 'AIO Series 162" 4K all-in-one LED display.', diagonalInches: 162, resolutionClass: '4K', price: 0 },
  'AIO 216" 4K': { details: 'AIO Series 216" 4K all-in-one LED display.', diagonalInches: 216, resolutionClass: '4K', price: 0 }
};
