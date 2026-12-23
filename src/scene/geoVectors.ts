import * as THREE from 'three';
import { feature, mesh } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { FeatureCollection, Geometry, MultiLineString, Position } from 'geojson';
import countries50m from 'world-atlas/countries-50m.json';
import { MERC_LON_CENTER_DEG, wrapLonDeg } from '../utils/geoMath';

const DEG2RAD = Math.PI / 180;
const SUBDIVIDE_MAX_DEG = 2.0;

interface WorldAtlasTopology extends Topology {
  objects: {
    countries: GeometryCollection<{ name?: string }>;
    land: GeometryCollection;
  };
}

function createLatLonLineGeometry(
  multiLine: MultiLineString,
  radiusBias: number,
  maxStepDeg = SUBDIVIDE_MAX_DEG
): THREE.BufferGeometry {
  const positions: number[] = [];
  const geoAttrs: number[] = []; // (latRad, lamRad, radiusBias)

  for (const line of multiLine.coordinates) {
    for (let i = 0; i < line.length - 1; i++) {
      const p1 = line[i] as Position;
      const p2 = line[i + 1] as Position;

      const lon1 = wrapLonDeg(p1[0], MERC_LON_CENTER_DEG);
      const lon2 = wrapLonDeg(p2[0], MERC_LON_CENTER_DEG);
      const lat1 = Math.max(-85, Math.min(85, p1[1]));
      const lat2 = Math.max(-85, Math.min(85, p2[1]));

      // Skip segments crossing the Mercator antimeridian cut (+/- 180 deg) to prevent horizontal streaks
      if (Math.abs(lon2 - lon1) > 170) continue;

      const dLon = lon2 - lon1;
      const dLat = lat2 - lat1;
      const distDeg = Math.hypot(dLon, dLat);
      const steps = Math.max(1, Math.ceil(distDeg / maxStepDeg));

      for (let s = 0; s < steps; s++) {
        const t0 = s / steps;
        const t1 = (s + 1) / steps;

        const sLat0 = (lat1 + dLat * t0) * DEG2RAD;
        const sLon0 = (lon1 + dLon * t0) * DEG2RAD;
        const sLat1 = (lat1 + dLat * t1) * DEG2RAD;
        const sLon1 = (lon1 + dLon * t1) * DEG2RAD;

        // Placeholder position (vertex shader computes exact morphed position)
        positions.push(0, 0, 0, 0, 0, 0);
        geoAttrs.push(sLat0, sLon0, radiusBias, sLat1, sLon1, radiusBias);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aGeo', new THREE.Float32BufferAttribute(geoAttrs, 3));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 6.0);
  return geometry;
}

export function buildGraticuleGeometry(radiusBias = 0.0022): THREE.BufferGeometry {
  const positions: number[] = [];
  const geoAttrs: number[] = [];

  // Parallels every 30 degrees (skipping extreme poles)
  for (let lat = -60; lat <= 75; lat += 30) {
    if (lat === 75) continue;
    const latR = lat * DEG2RAD;
    const steps = 144;
    for (let i = 0; i < steps; i++) {
      const lon0 = -179.9 + (359.8 * i) / steps;
      const lon1 = -179.9 + (359.8 * (i + 1)) / steps;
      positions.push(0, 0, 0, 0, 0, 0);
      geoAttrs.push(latR, lon0 * DEG2RAD, radiusBias, latR, lon1 * DEG2RAD, radiusBias);
    }
  }

  // Meridians every 30 degrees (relative to map center)
  for (let relLon = -180; relLon <= 180; relLon += 30) {
    const lon = Math.max(-179.9, Math.min(179.9, relLon));
    const lonR = lon * DEG2RAD;
    const latSteps = 72;
    for (let j = 0; j < latSteps; j++) {
      const lat0 = -58 + (132 * j) / latSteps;
      const lat1 = -58 + (132 * (j + 1)) / latSteps;
      positions.push(0, 0, 0, 0, 0, 0);
      geoAttrs.push(lat0 * DEG2RAD, lonR, radiusBias, lat1 * DEG2RAD, lonR, radiusBias);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aGeo', new THREE.Float32BufferAttribute(geoAttrs, 3));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 6.0);
  return geometry;
}

/**
 * Generates an equirectangular vector surface texture aligned with (lon = MERC_LON_CENTER_DEG +/- 180°).
 * Zero noisy satellite imagery: crisp matte ocean/continent hierarchy with subtle LEED market tint.
 */
function paintLandTexture(
  fc: FeatureCollection<Geometry, { name?: string }>,
  activeAtlasIds: Set<string>,
  top10AtlasIds: Set<string>,
  highlightAtlasId: string | null
): HTMLCanvasElement {
  const width = 2048;
  const height = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // Deep matte obsidian ocean
  ctx.fillStyle = '#060c18';
  ctx.fillRect(0, 0, width, height);

  // Subtle architectural latitude band gradient (deepest at poles, whisper brighter near tropics)
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, height);
  oceanGrad.addColorStop(0.0, '#040811');
  oceanGrad.addColorStop(0.45, '#071122');
  oceanGrad.addColorStop(0.55, '#071122');
  oceanGrad.addColorStop(1.0, '#040811');
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, width, height);

  const projectX = (lonDeg: number) => {
    const rel = wrapLonDeg(lonDeg, MERC_LON_CENTER_DEG);
    return ((rel + 180) / 360) * width;
  };
  const projectY = (latDeg: number) => {
    return ((90 - latDeg) / 180) * height;
  };

  const traceRing = (ring: Position[]) => {
    if (ring.length < 2) return;
    let prevLon = wrapLonDeg(ring[0][0], MERC_LON_CENTER_DEG);
    ctx.moveTo(projectX(ring[0][0]), projectY(ring[0][1]));
    for (let i = 1; i < ring.length; i++) {
      const curLon = wrapLonDeg(ring[i][0], MERC_LON_CENTER_DEG);
      if (Math.abs(curLon - prevLon) > 170) {
        ctx.moveTo(projectX(ring[i][0]), projectY(ring[i][1]));
      } else {
        ctx.lineTo(projectX(ring[i][0]), projectY(ring[i][1]));
      }
      prevLon = curLon;
    }
    ctx.closePath();
  };

  const drawFeature = (geom: Geometry, fill: string, stroke?: string, lineWidth = 0.6) => {
    ctx.beginPath();
    if (geom.type === 'Polygon') {
      for (const ring of geom.coordinates) {
        traceRing(ring);
      }
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates) {
        for (const ring of poly) {
          traceRing(ring);
        }
      }
    }
    ctx.fillStyle = fill;
    ctx.fill('evenodd');
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  };

  for (const feat of fc.features) {
    const id = feat.id != null ? String(feat.id).padStart(3, '0') : '';
    // Keep Antarctica extremely muted so it doesn't pull focus on the bottom of the globe
    if (id === '010') {
      drawFeature(feat.geometry, '#08101c');
      continue;
    }

    let fill = '#0d182b'; // Base inactive landmass
    let stroke: string | undefined = 'rgba(72, 134, 184, 0.16)';
    if (id === highlightAtlasId) {
      fill = '#234a73';
      stroke = 'rgba(124, 232, 255, 0.55)';
    } else if (top10AtlasIds.has(id)) {
      fill = '#162947';
      stroke = 'rgba(110, 195, 240, 0.25)';
    } else if (activeAtlasIds.has(id)) {
      fill = '#12223b';
      stroke = 'rgba(84, 152, 204, 0.2)';
    }
    drawFeature(feat.geometry, fill, stroke, id === highlightAtlasId ? 1.2 : 0.65);
  }

  return canvas;
}

/**
 * Generates an indexed subdivided sphere/Mercator surface mesh storing (latRad, lamRad) in `aGeo`
 * so the vertex shader can unroll the entire textured Earth smoothly with zero pole artifacts.
 */
export function buildEarthSurfaceGeometry(lonSegs = 160, latSegs = 96): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const geoAttrs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= latSegs; iy++) {
    // Span -84° to +84° cleanly (Mercator shader clamps smoothly to [-58°, +74°])
    const v = iy / latSegs;
    const latDeg = 84 - v * 168;
    const latR = latDeg * DEG2RAD;
    const texV = (latDeg + 90) / 180; // Canvas top (lat +90) corresponds to flipY=true v=1

    for (let ix = 0; ix <= lonSegs; ix++) {
      const u = ix / lonSegs;
      const relLonDeg = -179.96 + u * 359.92;
      const lamR = relLonDeg * DEG2RAD;

      positions.push(0, 0, 0);
      uvs.push(u, texV);
      geoAttrs.push(latR, lamR, 0);
    }
  }

  const stride = lonSegs + 1;
  for (let iy = 0; iy < latSegs; iy++) {
    for (let ix = 0; ix < lonSegs; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setAttribute('aGeo', new THREE.Float32BufferAttribute(geoAttrs, 3));
  geom.setIndex(indices);
  geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 6.0);
  return geom;
}

export interface WorldVectorAssets {
  landTexture: THREE.CanvasTexture;
  coastGeometry: THREE.BufferGeometry;
  borderGeometry: THREE.BufferGeometry;
  graticuleGeometry: THREE.BufferGeometry;
  redrawLandTexture: (highlightAtlasId: string | null) => void;
  updateActiveSets: (activeAtlasIds: Set<string>, top10AtlasIds: Set<string>) => void;
}

export function buildWorldVectorAssets(
  initialActiveAtlasIds: Set<string>,
  initialTop10AtlasIds: Set<string>
): WorldVectorAssets {
  const topology = countries50m as unknown as WorldAtlasTopology;
  const fc = feature(topology, topology.objects.countries) as FeatureCollection<
    Geometry,
    { name?: string }
  >;

  let activeIds = new Set(initialActiveAtlasIds);
  let top10Ids = new Set(initialTop10AtlasIds);

  // Filter Antarctica out of bright vector border mesh so flat Mercator bottom edge stays architectural
  const coastlineMesh = mesh(
    topology,
    topology.objects.countries,
    (a, b) => a === b && String(a.id).padStart(3, '0') !== '010'
  );
  const borderMesh = mesh(
    topology,
    topology.objects.countries,
    (a, b) => a !== b && String(a.id).padStart(3, '0') !== '010' && String(b.id).padStart(3, '0') !== '010'
  );

  const canvas = paintLandTexture(fc, activeIds, top10Ids, null);
  const landTexture = new THREE.CanvasTexture(canvas);
  landTexture.colorSpace = THREE.SRGBColorSpace;
  landTexture.anisotropy = 8;
  landTexture.minFilter = THREE.LinearMipmapLinearFilter;
  landTexture.magFilter = THREE.LinearFilter;
  landTexture.generateMipmaps = true;
  landTexture.needsUpdate = true;

  const redrawLandTexture = (highlightAtlasId: string | null) => {
    const updated = paintLandTexture(fc, activeIds, top10Ids, highlightAtlasId);
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(updated, 0, 0);
      landTexture.needsUpdate = true;
    }
  };

  const updateActiveSets = (nextActive: Set<string>, nextTop10: Set<string>) => {
    activeIds = new Set(nextActive);
    top10Ids = new Set(nextTop10);
    redrawLandTexture(null);
  };

  return {
    landTexture,
    coastGeometry: createLatLonLineGeometry(coastlineMesh, 0.0042, 1.8),
    borderGeometry: createLatLonLineGeometry(borderMesh, 0.0038, 2.0),
    graticuleGeometry: buildGraticuleGeometry(0.002),
    redrawLandTexture,
    updateActiveSets,
  };
}

/**
 * Generates a silky procedural radial glow texture for subtle top-cap bloom halos.
 */
export function createGlowSpriteTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.22, 'rgba(255,255,255,0.52)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.12)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
