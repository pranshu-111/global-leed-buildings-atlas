import type { DemoSnapshot, TierFilter } from '../types/leed';

export const DEMO_DURATION_S = 20.0;

export function easeInOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeOutCubic(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - x, 3);
}

export function easeOutBackSubtle(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  const c1 = 1.08;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function segment(t: number, start: number, end: number): number {
  return Math.max(0, Math.min(1, (t - start) / (end - start)));
}

export interface DemoCameraTarget {
  sphericalLonDeg: number; // Relative to MERC_LON_CENTER_DEG
  sphericalLatDeg: number;
  distance: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  fov: number;
}

export function sampleDemoState(elapsed: number): DemoSnapshot & { camera: DemoCameraTarget } {
  const t = Math.max(0, Math.min(DEMO_DURATION_S, elapsed));
  const progress = t / DEMO_DURATION_S;

  // 1) Bar rise animation: starts slightly raised so frame 0 hits immediately, rises fully by 2.4s
  const barRise = t < 2.6 ? 0.14 + 0.86 * easeOutBackSubtle(segment(t, 0.0, 2.35)) : 1.0;

  // 2) Globe -> Flat Mercator morph & tilt
  const morph = easeInOutCubic(segment(t, 8.1, 12.15));
  const tilt = easeInOutCubic(segment(t, 8.95, 12.75));

  // 3) Tier filter sequence (13s-17s)
  let suggestedTier: TierFilter = 'all';
  if (t >= 13.0 && t < 15.05) {
    suggestedTier = 'platinum';
  } else if (t >= 15.05 && t < 17.0) {
    suggestedTier = 'gold';
  } else {
    suggestedTier = 'all';
  }

  // 4) Phase, caption & Asia spotlight ring intensity
  let phase: DemoSnapshot['phase'] = 'hook';
  let caption = "Where are the world's LEED green buildings?";
  let subCaption = 'USGBC 2025 Global Certified Space · 31 Markets';
  let showCallouts = false;
  let activeCalloutOpacity = 0;
  let spotStrength = 0;

  if (t < 3.0) {
    phase = 'hook';
    caption = "Where are the world's LEED green buildings?";
    subCaption = 'USGBC 2025 Global Certified Space · 31 Markets';
    spotStrength = easeInOutCubic(segment(t, 2.2, 3.0)) * 0.4;
  } else if (t < 8.0) {
    phase = 'asia';
    caption = 'Asia drives global scale outside the U.S.';
    subCaption = 'Mainland China #1 · India surges to #2 with 16.1M+ GSM';
    showCallouts = true;
    const fadeIn = easeOutCubic(segment(t, 3.55, 4.2));
    const fadeOut = 1 - easeInOutCubic(segment(t, 7.25, 7.85));
    activeCalloutOpacity = Math.min(fadeIn, fadeOut);
    spotStrength = Math.min(
      easeOutCubic(segment(t, 2.9, 3.8)),
      1 - easeInOutCubic(segment(t, 7.45, 8.2))
    );
  } else if (t < 13.0) {
    phase = 'morph';
    caption = 'Globe → Flat Mercator Projection';
    subCaption = 'True side-by-side 2.5D architectural comparison';
    spotStrength = Math.max(0, 1 - easeInOutCubic(segment(t, 7.6, 8.6)));
  } else if (t < 17.0) {
    phase = 'tiers';
    if (suggestedTier === 'platinum') {
      caption = 'Platinum (80+ pts) · India overtakes China';
      subCaption = 'High LEED O+M Platinum adoption reshapes the Top 5';
    } else {
      caption = 'Gold (60–79 pts) · China leads warehouse & office scale';
      subCaption = 'Live leaderboard dynamically re-ranks by tier';
    }
  } else {
    phase = 'outro';
    caption = 'Built by Pranshu Patel · Civil Engineering';
    subCaption = 'Global LEED Buildings Atlas · USGBC 2025 Edition';
  }

  // 5) Camera choreography (continuous, zero sudden jumps)
  let lon = 0;
  let lat = 24;
  let distance = 3.05;
  let targetX = 0;
  let targetY = -0.02;
  let targetZ = 0;
  const fov = 36;

  if (t < 3.0) {
    // 0-3s: Already mid-orbit sweeping Atlantic/EMEA into East-South Asia horizon (generous museum framing)
    const p = easeInOutCubic(segment(t, 0.0, 3.0));
    lon = -18 + 62 * p;
    lat = 26 - 2 * p;
    distance = 3.95 - 0.25 * p;
    targetY = -0.05;
  } else if (t < 8.0) {
    // 3-8s: Smoothly glide into South & East Asia — BOTH China & India full bars + caps comfortably inside frame!
    const p = easeInOutCubic(segment(t, 3.0, 5.1));
    const drift = easeInOutCubic(segment(t, 5.1, 8.0));
    lon = 44 + 40 * p + 4 * drift; // absolute ~94°E..98°E centered cleanly between India (79°E) & China (105°E)
    lat = 24 - 1.5 * p + 1.0 * drift;
    distance = 3.70 - 0.80 * p - 0.06 * drift; // settles at ~2.84 (zero top-cap clipping!)
    targetX = 0.02 * p;
    targetY = 0.14 * p;
  } else if (t < 13.0) {
    // 8-13s: Pull back gracefully as globe unrolls into full 2.5D Flat Mercator architectural table
    const p = easeInOutCubic(segment(t, 8.0, 12.6));
    lon = 88 * (1 - p);
    lat = 23.5 + 29.5 * p; // rises cleanly to 53° architectural elevation
    distance = 2.84 + 3.56 * p; // settles at 6.40 — full Americas..Asia..Australia + US tower framed cleanly!
    targetX = 0.02 * (1 - p);
    targetY = 0.14 * (1 - p) - 0.02 * p;
    targetZ = 0.12 * p;
  } else if (t < 17.0) {
    // 13-17s: Subtle cinema slider drift across full Mercator during Platinum -> Gold cycle
    const p = easeInOutCubic(segment(t, 13.0, 17.0));
    lon = -3 + 6 * p;
    lat = 52 + 1.5 * Math.sin(p * Math.PI);
    distance = 6.28 - 0.14 * Math.sin(p * Math.PI);
    targetX = -0.08 + 0.16 * p;
    targetY = -0.02;
    targetZ = 0.12;
  } else {
    // 17-20s: Smooth settle & locked 3-second outro frame (map cleanly floats above outro caption & dock!)
    const p = easeInOutCubic(segment(t, 17.0, 18.0));
    lon = 3 * (1 - p);
    lat = 52 + 2.0 * p;
    distance = 6.28 + 0.34 * p;
    targetX = 0.08 * (1 - p);
    targetY = -0.04;
    targetZ = 0.34; // pushes map gently upward so the outro caption sits cleanly in the dark void below!
  }

  return {
    active: true,
    completed: t >= DEMO_DURATION_S,
    elapsed: t,
    progress,
    phase,
    caption,
    subCaption,
    showCallouts,
    activeCalloutOpacity,
    suggestedTier,
    morph,
    tilt,
    barRise,
    spotStrength,
    camera: {
      sphericalLonDeg: lon,
      sphericalLatDeg: lat,
      distance,
      targetX,
      targetY,
      targetZ,
      fov,
    },
  };
}
