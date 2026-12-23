export type LeedTierId = 'platinum' | 'gold' | 'silver' | 'certified';
export type TierFilter = 'all' | LeedTierId;
export type MetricMode = 'gsm' | 'projects';
export type ViewMode = 'globe' | 'mercator';

export interface TierMeta {
  id: LeedTierId;
  label: string;
  shortLabel: string;
  points: string;
  color: string;
  glowColor: string;
  emissiveBoost: number;
}

export interface TierBreakdown {
  platinum: number;
  gold: number;
  silver: number;
  certified: number;
}

export interface CountryLeedRecord {
  id: string;
  isoCode: string; // 2-letter display code (US, CN, IN, ...)
  worldAtlasId: string; // 3-digit ISO numeric string matching world-atlas
  name: string;
  shortName: string;
  region: string;
  lat: number;
  lon: number;
  footprintScale?: number; // Slightly slimmer tower footprint for dense hubs (HK, SG, etc.)
  rankOutsideUS?: number;
  isUSBaseline?: boolean;
  isUSGBCTop10?: boolean;
  highlightNote?: string;
  totalGsmM: number; // Millions of gross square meters
  totalProjects: number;
  gsmByTier: TierBreakdown;
  projectsByTier: TierBreakdown;
}

export interface ProjectedCallout {
  id: string;
  x: number;
  y: number;
  visible: boolean;
  anchorX: number;
  anchorY: number;
}

export interface DemoSnapshot {
  active: boolean;
  completed: boolean;
  elapsed: number; // 0..20
  progress: number; // 0..1
  phase: 'hook' | 'asia' | 'morph' | 'tiers' | 'outro' | 'idle';
  caption: string;
  subCaption: string;
  showCallouts: boolean;
  activeCalloutOpacity: number;
  suggestedTier: TierFilter;
  morph: number;
  tilt: number;
  barRise: number;
  spotStrength: number; // 0..1 emphasis on China + India
}

export interface HoverPayload {
  record: CountryLeedRecord;
  screenX: number;
  screenY: number;
}
