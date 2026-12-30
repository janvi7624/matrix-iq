export interface CableSeriesInfo {
  name: string;
  image: string;
}

export interface CableProduct {
  series: string;
  length: string;
  lengthMeters: number;
  description: string;
  distributorPrice: number;
  partnerPrice: number;
  customerPrice: number;
}

// AV Cables (InfiniteLink series). Distributor < Partner < Customer price.
export const CABLE_SERIES: Record<string, CableSeriesInfo> = {
  HAA4K: { name: 'InfiniteLink HDMI 2.0 AOC (Type-A to Type-A, 4K)', image: '/av-assets/cable-hdmi-aoc-aa.webp' },
  HAD4K: { name: 'InfiniteLink HDMI 2.0 AOC (Type-A to Type-D Detachable, 4K)', image: '/av-assets/cable-hdmi-aoc-ad.webp' },
  HAA8K: { name: 'InfiniteLink HDMI 2.1 AOC (Type-A to Type-A, 8K)', image: '/av-assets/cable-hdmi21-aoc-aa.webp' },
  HCA4K: { name: 'InfiniteLink HDMI 2.0 Copper (Type-A to Type-A, 4K)', image: '/av-assets/cable-hdmi-copper-4k.webp' },
  HCA8K: { name: 'InfiniteLink HDMI 2.1 Copper (Type-A to Type-A, 8K)', image: '/av-assets/cable-hdmi-copper-8k.webp' },
  UAF31: { name: 'InfiniteLink USB 3.1 AOC (Type-A Male to Type-A Female)', image: '/av-assets/cable-usb31-af.webp' },
  UAC31: { name: 'InfiniteLink USB 3.1 AOC (Type-A Male to Type-C)', image: '/av-assets/cable-usb31-ac.webp' },
  UCC31: { name: 'InfiniteLink USB 3.1 AOC (Type-C to Type-C)', image: '/av-assets/cable-usb31-cc.webp' }
};
