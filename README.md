# Global LEED Buildings Atlas

An interactive 3D web visualization mapping global LEED-certified green building space across 31 markets, designed for 16:9 presentation and screen recording.

**Live Demo:** https://global-leed-buildings-atlas.vercel.app

## Features

- **3D Globe ↔ Flat Mercator Morph:** Continuous singularity-free shader projection transitioning from a matte obsidian-navy 3D Earth into a 2.5D architectural flat map table with crisp vector country borders (`world-atlas` / TopoJSON).
- **Official LEED Certification Tiers Only:**
  - **Platinum** (80+ pts) — `#7CE8FF`
  - **Gold** (60–79 pts) — `#F5B942`
  - **Silver** (50–59 pts) — `#C2CDD9`
  - **Certified** (40–49 pts) — `#2AD68B`
- **20-Second Auto-Director (`Play 20s Demo`):** Automated camera choreography featuring an initial globe reveal, Asia focus spotlighting Mainland China (#1 outside US) and India (#2 outside US), Globe-to-Mercator unroll, live Platinum/Gold tier filtering with dynamic Top 5 re-ranking, and a clean 3-second outro hold.
- **Interactive Controls:** Orbit/pan/zoom, hover tooltips with 4-tier breakdown, click-to-fly Top 5 leaderboard dock, `M GSM ↔ Projects` metric toggle, and **Upload USGBC CSV** modal with sample template download and reset.

## Data Notes

- Anchor totals are grounded in **USGBC 2025 Top 10 Countries and Regions for LEED** rankings (published February 2026) alongside an estimated U.S. domestic baseline and major secondary markets.
- Per-tier splits are illustrative and can be replaced directly via the built-in CSV uploader.

## Tech Stack

- React 19 + TypeScript + Vite 6
- Three.js (custom GLSL shaders, `EffectComposer`, selective `UnrealBloomPass`)
- Tailwind CSS v4
- `topojson-client` + `world-atlas` (`countries-50m.json`)
- `@fontsource/inter` + `@fontsource/jetbrains-mono`

## Local Development

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
npm run preview
```

---

Built by **Pranshu Patel** · Civil Engineering
