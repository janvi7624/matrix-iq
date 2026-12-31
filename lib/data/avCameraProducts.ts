export interface CameraAccessory {
  name: string;
  distributorPrice: number;
  partnerPrice: number;
  customerPrice: number;
}

export interface CameraProduct {
  modelTag: string;
  category: string;
  description: string;
  distributorPrice: number;
  partnerPrice: number;
  customerPrice: number;
  image: string;
  accessory?: CameraAccessory;
}
