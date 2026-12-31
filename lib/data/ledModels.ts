export interface LedModel {
  details: string;
  category: 'indoor' | 'outdoor' | 'cob' | 'smd';
  pitch: string;
  b2bPricePerSqFt: number;
  b2cPricePerSqFt: number;
  installationPerSqFt: number;
  fabricationPerSqFt: number;
  scaffoldingFixed: number;
}

export const LED_INSTALLATION_RATE_PER_SQFT = 400;

export const LED_ASPECT_PRESETS: Record<string, number> = {
  '16:9': 16 / 9,
  '4:3': 4 / 3,
  '21:9': 21 / 9,
  '1:1': 1,
  '3:2': 3 / 2
};
