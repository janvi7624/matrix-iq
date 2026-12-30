export interface StandeeModel {
  category: string;
  details: string;
  partnerPrice: number;
  endUserPrice: number;
  fabricationPerUnit: number;
  installationPerUnit: number;
  scaffoldingPerUnit: number;
  size: string;
}

export const STANDEE_CATEGORIES = ['Wall Mount', 'Imported Display - A-Type', 'Touch', 'Totem'] as const;

export const STANDEE_PREVIEW_BY_CATEGORY: Record<string, string> = {
  'Wall Mount': '/WALLmOUNT.jpg',
  'Imported Display - A-Type': '/ATYPE.jpg',
  Touch: '/TOUCH.jpg',
  Totem: '/TOTEM.jpg'
};
