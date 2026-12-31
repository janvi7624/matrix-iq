// AIO (All-In-One) LED series — fixed-size integrated units, sold as a
// single product rather than built from cabinets. See
// components/estimators/LedEstimator.tsx's "AIO Series" mode.
export interface AioModel {
  details: string;
  diagonalInches: number;
  resolutionClass: 'FHD' | '4K';
  price: number;
}
