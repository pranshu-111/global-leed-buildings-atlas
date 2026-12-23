import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import {
  buildEarthSurfaceGeometry,
  buildWorldVectorAssets,
  createGlowSpriteTexture,
  type WorldVectorAssets,
} from './geoVectors';
import {
  computeBarHeight,
  getMercatorFrameBounds,
  GLOBE_RADIUS,
  MERC_LON_CENTER_DEG,
  MERC_MAX_LAT_DEG,
  MERC_MIN_LAT_DEG,
  PROJECT_GEO_GLSL,
  projectGeoToBasis,
} from '../utils/geoMath';
import {
  getRecordValue,
  LEED_TIERS,
  STACK_ORDER,
} from '../data/leedData';
import type {
  CountryLeedRecord,
  HoverPayload,
  MetricMode,
  ProjectedCallout,
  TierFilter,
  ViewMode,
} from '../types/leed';
import { DEMO_DURATION_S, sampleDemoState } from '../utils/demoDirector';

const DEG2RAD = Math.PI / 180;
const BASE_TOWER_WIDTH = 0.044;
const BASE_TOWER_CHAMFER = 0.011;
const MAX_BAR_HEIGHT_GLOBE = 0.50;
const MAX_BAR_HEIGHT_MERC = 0.58;

interface BarNode {
  record: CountryLeedRecord;
  group: THREE.Group;
  shaftMesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  capMesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  collarMesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  glowSprite: THREE.Sprite;
  glowMat: THREE.SpriteMaterial;
  ringMesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  hitMesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  currentHeight: number;
  targetHeight: number;
  currentSingleMix: number;
  currentActiveColor: THREE.Color;
  targetActiveColor: THREE.Color;
  currentCapColor: THREE.Color;
  targetCapColor: THREE.Color;
  phaseOffset: number;
}

export interface EngineCallbacks {
  onHoverChange?: (payload: HoverPayload | null) => void;
  onSelectCountry?: (record: CountryLeedRecord) => void;
  onDemoTick?: (snapshot: ReturnType<typeof sampleDemoState>) => void;
  onDemoTierTrigger?: (tier: TierFilter) => void;
  onDemoComplete?: () => void;
  onCalloutsProject?: (callouts: Record<string, ProjectedCallout>) => void;
}

/**
 * Builds a crisp chamfered-octagon architectural column with flat faceted normals
 * so studio specular light catches the 45-degree beveled corners sharply.
 * Base rests at y = 0, top sits at y = 1.
 */
function createChamferedPrismGeometry(halfWidth: number, chamfer: number, height = 1.0): THREE.BufferGeometry {
  const w = halfWidth;
  const c = Math.min(chamfer, w * 0.45);
  const ring: [number, number][] = [
    [-w + c, w],
    [w - c, w],
    [w, w - c],
    [w, -w + c],
    [w - c, -w],
    [-w + c, -w],
    [-w, -w + c],
    [-w, w - c],
  ];

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const n = ring.length;
  // Side faces (flat normals for crisp architectural chamfer sheen)
  for (let i = 0; i < n; i++) {
    const [x0, z0] = ring[i];
    const [x1, z1] = ring[(i + 1) % n];

    const dx = x1 - x0;
    const dz = z1 - z0;
    const nx = -dz;
    const nz = dx;
    const len = Math.hypot(nx, nz) || 1;
    const unx = nx / len;
    const unz = nz / len;

    // Counter-clockwise outward winding
    const v0: [number, number, number] = [x0, 0, z0];
    const v1: [number, number, number] = [x1, 0, z1];
    const v2: [number, number, number] = [x1, height, z1];
    const v3: [number, number, number] = [x0, height, z0];

    positions.push(...v0, ...v1, ...v2, ...v0, ...v2, ...v3);
    for (let k = 0; k < 6; k++) normals.push(unx, 0, unz);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
  }

  // Top cap (+Y outward winding)
  for (let i = 1; i < n - 1; i++) {
    const [x0, z0] = ring[0];
    const [x1, z1] = ring[i];
    const [x2, z2] = ring[i + 1];
    positions.push(x0, height, z0, x1, height, z1, x2, height, z2);
    normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    uvs.push(0.5, 0.5, 0.5, 0.5, 0.5, 0.5);
  }

  // Bottom cap (-Y outward winding)
  for (let i = 1; i < n - 1; i++) {
    const [x0, z0] = ring[0];
    const [x1, z1] = ring[i];
    const [x2, z2] = ring[i + 1];
    positions.push(x0, 0, z0, x2, 0, z2, x1, 0, z1);
    normals.push(0, -1, 0, 0, -1, 0, 0, -1, 0);
    uvs.push(0.5, 0.5, 0.5, 0.5, 0.5, 0.5);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

/**
 * Slightly bevels the glowing top crown cap for unmistakable crisp specular edges.
 */
function createTopCapGeometry(halfWidth: number, chamfer: number, capHeight: number): THREE.BufferGeometry {
  const base = createChamferedPrismGeometry(halfWidth * 1.03, chamfer * 1.05, capHeight);
  return base;
}

function buildMercatorFrameGroup(): { group: THREE.Group; lineMats: THREE.LineBasicMaterial[]; slabMat: THREE.MeshBasicMaterial } {
  const { halfW, minZ, maxZ } = getMercatorFrameBounds();
  const pad = 0.085;
  const x0 = -halfW - pad;
  const x1 = halfW + pad;
  const z0 = minZ - pad;
  const z1 = maxZ + pad;

  const group = new THREE.Group();

  // Whisper-dark floating glass architectural plinth beneath flat map
  const slabGeo = new THREE.PlaneGeometry(x1 - x0 + 0.06, z1 - z0 + 0.06);
  slabGeo.rotateX(-Math.PI / 2);
  const slabMat = new THREE.MeshBasicMaterial({
    color: 0x050b16,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });
  const slab = new THREE.Mesh(slabGeo, slabMat);
  slab.position.set(0, -0.022, (z0 + z1) / 2);
  group.add(slab);

  // Outer hairline architectural border
  const borderPts = [
    new THREE.Vector3(x0, -0.008, z0),
    new THREE.Vector3(x1, -0.008, z0),
    new THREE.Vector3(x1, -0.008, z1),
    new THREE.Vector3(x0, -0.008, z1),
  ];
  const borderGeo = new THREE.BufferGeometry().setFromPoints(borderPts);
  const borderMat = new THREE.LineBasicMaterial({
    color: 0x3894c8,
    transparent: true,
    opacity: 0,
  });
  const borderLoop = new THREE.LineLoop(borderGeo, borderMat);
  group.add(borderLoop);

  // Crisp corner registration L-brackets
  const tickLen = 0.16;
  const cornerPts: THREE.Vector3[] = [];
  const corners: [number, number, number, number][] = [
    [x0, z0, 1, 1],
    [x1, z0, -1, 1],
    [x1, z1, -1, -1],
    [x0, z1, 1, -1],
  ];
  const inset = 0.04;
  for (const [cx, cz, sx, sz] of corners) {
    const px = cx - sx * inset;
    const pz = cz - sz * inset;
    cornerPts.push(
      new THREE.Vector3(px, -0.004, pz),
      new THREE.Vector3(px + sx * tickLen, -0.004, pz),
      new THREE.Vector3(px, -0.004, pz),
      new THREE.Vector3(px, -0.004, pz + sz * tickLen)
    );
  }
  const cornerGeo = new THREE.BufferGeometry().setFromPoints(cornerPts);
  const cornerMat = new THREE.LineBasicMaterial({
    color: 0x7ce8ff,
    transparent: true,
    opacity: 0,
  });
  group.add(new THREE.LineSegments(cornerGeo, cornerMat));

  return { group, lineMats: [borderMat, cornerMat], slabMat };
}

export class LeedAtlasEngine {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;

  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private backdropScene: THREE.Scene;
  private backdropCamera: THREE.OrthographicCamera;
  private backdropUniforms: {
    uTime: { value: number };
    uMorph: { value: number };
    uAspect: { value: number };
  };

  private worldAssets!: WorldVectorAssets;
  private glowTexture: THREE.CanvasTexture;
  private earthUniforms: {
    uLandTex: { value: THREE.Texture };
    uMorph: { value: number };
    uTilt: { value: number };
    uLightDir: { value: THREE.Vector3 };
    uFillDir: { value: THREE.Vector3 };
  };
  private coastMat!: THREE.ShaderMaterial;
  private borderMat!: THREE.ShaderMaterial;
  private gratMat!: THREE.ShaderMaterial;
  private atmoMat!: THREE.ShaderMaterial;
  private mercFrame: { group: THREE.Group; lineMats: THREE.LineBasicMaterial[]; slabMat: THREE.MeshBasicMaterial };

  private barsGroup = new THREE.Group();
  private sharedShaftGeo: THREE.BufferGeometry;
  private sharedCapGeo: THREE.BufferGeometry;
  private sharedCollarGeo: THREE.BufferGeometry;
  private sharedRingGeo: THREE.PlaneGeometry;
  private sharedHitGeo: THREE.CylinderGeometry;
  private bars: BarNode[] = [];
  private hitMeshes: THREE.Mesh[] = [];

  // Data / filter state
  private records: CountryLeedRecord[] = [];
  private metric: MetricMode = 'gsm';
  private tier: TierFilter = 'all';
  private viewMode: ViewMode = 'globe';
  private hoveredId: string | null = null;
  private selectedId: string | null = null;

  // Morph & animation state
  private morph = 0;
  private targetMorph = 0;
  private tilt = 0;
  private targetTilt = 0;
  private barRise = 0.08;
  private targetBarRise = 1.0;
  private spotStrength = 0;

  // Camera orbit state (spherical around target)
  private camLonDeg = -6; // relative to MERC_LON_CENTER_DEG (+10°E -> starts centered on EMEA/Atlantic/India edge!)
  private camLatDeg = 24;
  private camDist = 3.92;
  private camTarget = new THREE.Vector3(0, -0.05, 0);

  private targetCamLonDeg = -6;
  private targetCamLatDeg = 24;
  private targetCamDist = 3.92;
  private targetCamTarget = new THREE.Vector3(0, -0.05, 0);

  // Pointer & drag interaction
  private isDragging = false;
  private pointerDownPos = { x: 0, y: 0 };
  private lastPointerPos = { x: 0, y: 0 };
  private pointerNDC = new THREE.Vector2(-10, -10);
  private pointerClient = { x: 0, y: 0 };
  private pointerInside = false;
  private raycaster = new THREE.Raycaster();

  // Demo director state
  private demoActive = false;
  private demoStartTime = 0;
  private demoElapsed = 0;
  private demoLastTier: TierFilter = 'all';
  private demoLastNotify = 0;
  private userIdleDrift = true;

  // Scratch vectors to prevent GC spikes in 60fps loop
  private _pos = new THREE.Vector3();
  private _right = new THREE.Vector3();
  private _north = new THREE.Vector3();
  private _up = new THREE.Vector3();
  private _back = new THREE.Vector3();
  private _basisMat = new THREE.Matrix4();
  private _projVec = new THREE.Vector3();
  private _worldTopVec = new THREE.Vector3();

  private rafId = 0;
  private clockStart = performance.now();
  private lastFrameTime = performance.now();
  private resizeObserver: ResizeObserver;
  private disposed = false;

  constructor(container: HTMLElement, initialRecords: CountryLeedRecord[], callbacks: EngineCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.records = initialRecords;

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    // WebGLRenderer with crisp ACES Filmic tone mapping
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x050811, 1);
    this.renderer.autoClear = false;
    container.appendChild(this.renderer.domElement);

    // Scene + camera
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, width / height, 0.08, 40);
    this.camDist = 3.92 * this.getAspectDistanceScale();
    this.targetCamDist = this.camDist;
    this.updateCameraTransform();

    // Subtle studio lighting for metallic base collars
    const hemi = new THREE.HemisphereLight(0x6ecbff, 0x091326, 0.7);
    this.scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xdff6ff, 1.4);
    keyLight.position.set(3, 5, 4);
    this.scene.add(keyLight);

    // Backdrop studio glow scene (eliminates alpha issues with bloom + adds zero-banding dither!)
    this.backdropScene = new THREE.Scene();
    this.backdropCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.backdropUniforms = {
      uTime: { value: 0 },
      uMorph: { value: 0 },
      uAspect: { value: width / height },
    };
    const bgGeo = new THREE.PlaneGeometry(2, 2);
    const bgMat = new THREE.ShaderMaterial({
      uniforms: this.backdropUniforms,
      depthTest: false,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.9999, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uMorph;
        uniform float uAspect;
        varying vec2 vUv;

        float hash12(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        void main() {
          vec2 p = vUv - vec2(0.5, 0.52);
          p.x *= uAspect;

          // Subtle elliptical expansion when morphing from sphere to wide Mercator map
          vec2 scale = mix(vec2(1.0, 1.0), vec2(0.62, 1.18), uMorph);
          float d = length(p * scale);

          // True LINEAR obsidian-navy studio colors (OutputPass applies linear->sRGB gamma!)
          vec3 baseNavy = vec3(0.0015, 0.0024, 0.0056); // #050811 in sRGB
          vec3 studioMid = vec3(0.0045, 0.0115, 0.0245); // subtle deep navy-sapphire halo
          vec3 cyanWhisper = vec3(0.0085, 0.0290, 0.0480); // whisper cyan studio rim

          float glow1 = smoothstep(1.05, 0.0, d);
          float glow2 = exp(-d * d * 4.8);

          vec3 col = mix(baseNavy, studioMid, glow1 * 0.78);
          col += cyanWhisper * glow2 * 0.55;

          // Subtle edge vignette keeps corners pure cinema obsidian
          float vig = smoothstep(0.65, 1.35, length(p * 0.95));
          col = mix(col, baseNavy, vig * 0.65);

          // Extremely faint horizontal light bed in Mercator mode
          float horizon = exp(-pow((vUv.y - 0.52) * 3.6, 2.0)) * uMorph;
          col += vec3(0.004, 0.011, 0.019) * horizon * 0.55;

          // Subtle triangular dither prevents 8-bit radial banding on 1080p video
          float dither = (hash12(gl_FragCoord.xy + fract(uTime) * 17.0) - 0.5) / 255.0;
          col += dither;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.backdropScene.add(new THREE.Mesh(bgGeo, bgMat));

    // Shared bar geometries
    this.sharedShaftGeo = createChamferedPrismGeometry(BASE_TOWER_WIDTH * 0.5, BASE_TOWER_CHAMFER * 0.5, 1.0);
    this.sharedCapGeo = createTopCapGeometry(BASE_TOWER_WIDTH * 0.5, BASE_TOWER_CHAMFER * 0.5, 0.011);
    this.sharedCollarGeo = createChamferedPrismGeometry(BASE_TOWER_WIDTH * 0.72, BASE_TOWER_CHAMFER * 0.72, 0.011);
    this.sharedRingGeo = new THREE.PlaneGeometry(0.32, 0.32);
    this.sharedRingGeo.rotateX(-Math.PI / 2);
    this.sharedHitGeo = new THREE.CylinderGeometry(BASE_TOWER_WIDTH * 1.1, BASE_TOWER_WIDTH * 1.1, 1.0, 10);
    this.sharedHitGeo.translate(0, 0.5, 0);
    this.glowTexture = createGlowSpriteTexture();

    // Shared Earth uniforms
    this.earthUniforms = {
      uLandTex: { value: new THREE.Texture() },
      uMorph: { value: 0 },
      uTilt: { value: 0 },
      uLightDir: { value: new THREE.Vector3(0.48, 0.66, 0.58).normalize() },
      uFillDir: { value: new THREE.Vector3(-0.72, 0.28, 0.45).normalize() },
    };

    // Build Earth + Vector borders + Atmospheric halo
    this.initGlobeLayers();

    // Build flat Mercator architectural frame
    this.mercFrame = buildMercatorFrameGroup();
    this.scene.add(this.mercFrame.group);

    // Build country bar meshes (world vector assets were built once above)
    this.scene.add(this.barsGroup);
    this.rebuildBars(initialRecords, false);

    // Post-processing: crisp MSAA HalfFloat render target + selective top-cap bloom
    const isWebGL2 = this.renderer.capabilities.isWebGL2;
    const rt = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      samples: isWebGL2 ? 4 : 0,
    });
    this.composer = new EffectComposer(this.renderer, rt);

    const bgPass = new RenderPass(this.backdropScene, this.backdropCamera);
    bgPass.clear = true;
    this.composer.addPass(bgPass);

    const scenePass = new RenderPass(this.scene, this.camera);
    scenePass.clear = false;
    scenePass.clearDepth = true;
    this.composer.addPass(scenePass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.22, // refined optical glow strength — zero white-hot washout on Silver/Platinum seams!
      0.24, // crisp tight halo radius
      0.96 // high threshold -> ONLY glowing caps bloom softly
    );
    this.composer.addPass(this.bloomPass);

    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);

    // Events
    this.bindEvents();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    // Start loop
    this.lastFrameTime = performance.now();
    this.loop();
  }

  private initGlobeLayers(): void {
    const activeIds = new Set(this.records.map((r) => r.worldAtlasId).filter(Boolean));
    const top10Ids = new Set(
      this.records.filter((r) => r.isUSGBCTop10 || r.isUSBaseline).map((r) => r.worldAtlasId).filter(Boolean)
    );

    this.worldAssets = buildWorldVectorAssets(activeIds, top10Ids);
    this.earthUniforms.uLandTex.value = this.worldAssets.landTexture;

    // 1. Matte textured Earth surface mesh (unrolls seamlessly in vertex shader)
    const surfaceGeo = buildEarthSurfaceGeometry(168, 96);
    const surfaceMat = new THREE.ShaderMaterial({
      uniforms: this.earthUniforms,
      transparent: true,
      depthWrite: true,
      side: THREE.FrontSide,
      vertexShader: /* glsl */ `
        attribute vec3 aGeo;
        uniform float uMorph;
        uniform float uTilt;
        varying vec2 vUv;
        varying vec3 vNormW;
        varying vec3 vWorldPos;
        varying float vLatDeg;

        ${PROJECT_GEO_GLSL}

        void main() {
          vUv = uv;
          vLatDeg = aGeo.x * 57.2957795;

          vec3 p, n;
          projectGeoVertex(aGeo.x, aGeo.y, uMorph, uTilt, p, n);
          p += n * aGeo.z;

          vec4 worldPos = modelMatrix * vec4(p, 1.0);
          vWorldPos = worldPos.xyz;
          vNormW = normalize(mat3(modelMatrix) * n);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uLandTex;
        uniform float uMorph;
        uniform vec3 uLightDir;
        uniform vec3 uFillDir;
        varying vec2 vUv;
        varying vec3 vNormW;
        varying vec3 vWorldPos;
        varying float vLatDeg;

        void main() {
          float edgeClip = 1.0;
          if (uMorph > 0.05) {
            float mFade = smoothstep(0.05, 0.5, uMorph);
            float north = 1.0 - smoothstep(${(MERC_MAX_LAT_DEG - 0.8).toFixed(1)}, ${(MERC_MAX_LAT_DEG + 0.5).toFixed(1)}, vLatDeg);
            float south = smoothstep(${(MERC_MIN_LAT_DEG - 0.5).toFixed(1)}, ${(MERC_MIN_LAT_DEG + 0.8).toFixed(1)}, vLatDeg);
            edgeClip = mix(1.0, north * south, mFade);
            if (edgeClip < 0.03) discard;
          }

          vec3 baseCol = texture2D(uLandTex, vUv).rgb;
          vec3 N = normalize(vNormW);
          vec3 V = normalize(cameraPosition - vWorldPos);

          float diffKey = max(dot(N, uLightDir), 0.0);
          float diffFill = max(dot(N, uFillDir), 0.0);
          float light = 0.64 + diffKey * 0.54 + diffFill * 0.22;

          vec3 col = baseCol * mix(light, 1.18, uMorph * 0.6);

          // Soft cyan-teal atmospheric limb Fresnel scatter on globe
          float fres = pow(1.0 - max(dot(N, V), 0.0), 3.1);
          float atmoInner = fres * (1.0 - smoothstep(0.0, 0.62, uMorph));
          col += vec3(0.10, 0.52, 0.72) * atmoInner * 0.58;

          // Subtle cool specular catch on flat Mercator continents
          vec3 H = normalize(uLightDir + V);
          float spec = pow(max(dot(N, H), 0.0), 36.0) * 0.05;
          col += vec3(0.24, 0.56, 0.78) * spec;

          gl_FragColor = vec4(col, edgeClip);
        }
      `,
    });
    const earthMesh = new THREE.Mesh(surfaceGeo, surfaceMat);
    earthMesh.frustumCulled = false;
    this.scene.add(earthMesh);

    // Helper for morphed vector lines (coastlines, country borders, graticule)
    const makeLineMat = (colorHex: number, opacity: number) =>
      new THREE.ShaderMaterial({
        uniforms: {
          uMorph: this.earthUniforms.uMorph,
          uTilt: this.earthUniforms.uTilt,
          uColor: { value: new THREE.Color(colorHex) },
          uOpacity: { value: opacity },
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */ `
          attribute vec3 aGeo;
          uniform float uMorph;
          uniform float uTilt;
          varying float vLatDeg;

          ${PROJECT_GEO_GLSL}

          void main() {
            vLatDeg = aGeo.x * 57.2957795;
            vec3 p, n;
            projectGeoVertex(aGeo.x, aGeo.y, uMorph, uTilt, p, n);
            p += n * aGeo.z;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          uniform float uOpacity;
          uniform float uMorph;
          varying float vLatDeg;

          void main() {
            float clip = 1.0;
            if (uMorph > 0.05) {
              float mFade = smoothstep(0.05, 0.5, uMorph);
              float north = 1.0 - smoothstep(${(MERC_MAX_LAT_DEG - 0.5).toFixed(1)}, ${(MERC_MAX_LAT_DEG + 0.3).toFixed(1)}, vLatDeg);
              float south = smoothstep(${(MERC_MIN_LAT_DEG - 0.3).toFixed(1)}, ${(MERC_MIN_LAT_DEG + 0.5).toFixed(1)}, vLatDeg);
              clip = mix(1.0, north * south, mFade);
              if (clip < 0.05) discard;
            }
            gl_FragColor = vec4(uColor, uOpacity * clip);
          }
        `,
      });

    // 2. Graticule (whisper-subtle drafting lines)
    this.gratMat = makeLineMat(0x28567c, 0.16);
    const gratLines = new THREE.LineSegments(this.worldAssets.graticuleGeometry, this.gratMat);
    gratLines.frustumCulled = false;
    this.scene.add(gratLines);

    // 3. Internal country borders
    this.borderMat = makeLineMat(0x3a84bd, 0.34);
    const borderLines = new THREE.LineSegments(this.worldAssets.borderGeometry, this.borderMat);
    borderLines.frustumCulled = false;
    this.scene.add(borderLines);

    // 4. Crisp glowing coastlines
    this.coastMat = makeLineMat(0x5bc3f5, 0.62);
    const coastLines = new THREE.LineSegments(this.worldAssets.coastGeometry, this.coastMat);
    coastLines.frustumCulled = false;
    this.scene.add(coastLines);

    // 5. Outer Atmospheric Cyan-Teal Rim Halo (back-side Fresnel sphere)
    const atmoGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.135, 96, 64);
    this.atmoMat = new THREE.ShaderMaterial({
      uniforms: {
        uMorph: this.earthUniforms.uMorph,
        uGlowColor: { value: new THREE.Color(0x34c8ea) },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uMorph;
        uniform vec3 uGlowColor;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;

        void main() {
          float fade = 1.0 - smoothstep(0.0, 0.42, uMorph);
          if (fade < 0.005) discard;

          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vWorldPos);
          // BackSide sphere: N points outward, V points toward camera -> rim peaks near dot = -0.35..0
          float intensity = pow(clamp(0.68 - dot(-N, V), 0.0, 1.0), 3.6);
          gl_FragColor = vec4(uGlowColor, intensity * fade * 0.85);
        }
      `,
    });
    const atmoMesh = new THREE.Mesh(atmoGeo, this.atmoMat);
    this.scene.add(atmoMesh);
  }

  private createShaftMaterial(stackBounds: THREE.Vector3): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: {
        uStackBounds: { value: stackBounds.clone() },
        uColCert: { value: new THREE.Color(LEED_TIERS.certified.color) },
        uColSilv: { value: new THREE.Color(LEED_TIERS.silver.color) },
        uColGold: { value: new THREE.Color(LEED_TIERS.gold.color) },
        uColPlat: { value: new THREE.Color(LEED_TIERS.platinum.color) },
        uSingleTierMix: { value: 0.0 },
        uActiveTierCol: { value: new THREE.Color(LEED_TIERS.platinum.color) },
        uHighlight: { value: 0.0 },
        uDim: { value: 0.0 },
        uBarHeight: { value: 0.2 },
        uLightDir: { value: new THREE.Vector3(0.45, 0.72, 0.55).normalize() },
      },
      vertexShader: /* glsl */ `
        varying vec3 vLocalPos;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;
        void main() {
          vLocalPos = position;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalW = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uStackBounds; // (certEnd, silverEnd, goldEnd) in [0, 1]
        uniform vec3 uColCert;
        uniform vec3 uColSilv;
        uniform vec3 uColGold;
        uniform vec3 uColPlat;
        uniform float uSingleTierMix;
        uniform vec3 uActiveTierCol;
        uniform float uHighlight;
        uniform float uDim;
        uniform float uBarHeight;
        uniform vec3 uLightDir;
        varying vec3 vLocalPos;
        varying vec3 vNormalW;
        varying vec3 vWorldPos;

        void main() {
          float h = clamp(vLocalPos.y, 0.0, 1.0);

          // Stacked official LEED tier bands (bottom -> top: Certified, Silver, Gold, Platinum)
          vec3 stackCol = uColCert;
          if (h > uStackBounds.x) stackCol = uColSilv;
          if (h > uStackBounds.y) stackCol = uColGold;
          if (h > uStackBounds.z) stackCol = uColPlat;

          // Ultra-crisp architectural dark-glass separator seams between stacked bands
          float aa = max(0.010, 0.0075 / max(uBarHeight, 0.05));
          float seam1 = smoothstep(0.0, aa, abs(h - uStackBounds.x));
          float seam2 = smoothstep(0.0, aa, abs(h - uStackBounds.y));
          float seam3 = smoothstep(0.0, aa, abs(h - uStackBounds.z));
          float seamFactor = mix(0.14, 1.0, min(seam1, min(seam2, seam3)));

          // Blend seamlessly to single filtered tier color when Platinum/Gold/Silver/Certified selected
          vec3 baseCol = mix(stackCol * seamFactor, uActiveTierCol, uSingleTierMix);

          // Architectural lighting: sharp facets on chamfered 45° corners
          vec3 N = normalize(vNormalW);
          vec3 V = normalize(cameraPosition - vWorldPos);
          vec3 H = normalize(uLightDir + V);
          float diff = max(dot(N, uLightDir), 0.0);
          float rim = pow(1.0 - max(dot(N, V), 0.0), 2.5);
          float spec = pow(max(dot(N, H), 0.0), 28.0);

          // Vertical luminous core gradient: grounded base -> crisp colored crown (no washout)
          float vGrad = 0.56 + 0.44 * pow(h, 1.15);
          float shade = 0.72 + 0.36 * diff;

          vec3 col = baseCol * vGrad * shade;
          col += baseCol * rim * 0.34;
          col += vec3(0.85, 0.96, 1.0) * spec * 0.18;

          // Subtle crown highlight right below the beveled top cap
          float crownGlow = smoothstep(0.88, 1.0, h);
          col += baseCol * crownGlow * 0.22;

          // Hover / Spotlight emphasis vs subtle background dim during Asia Focus
          col *= mix(1.0, 0.58, uDim);
          col *= (1.0 + uHighlight * 0.32);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
  }

  private createRingMaterial(phaseOffset: number): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPhase: { value: phaseOffset },
        uColor: { value: new THREE.Color(0x7ce8ff) },
        uIntensity: { value: 0.14 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uPhase;
        uniform vec3 uColor;
        uniform float uIntensity;
        varying vec2 vUv;

        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;

          // Crisp stationary anchor ring
          float inner = exp(-pow((r - 0.24) * 22.0, 2.0)) * 0.72;

          // Smooth expanding radar pulse waves (two staggered)
          float t1 = fract(uTime * 0.55 + uPhase);
          float w1 = exp(-pow((r - (0.20 + t1 * 0.78)) * 18.0, 2.0)) * (1.0 - t1);

          float t2 = fract(uTime * 0.55 + uPhase + 0.5);
          float w2 = exp(-pow((r - (0.20 + t2 * 0.78)) * 18.0, 2.0)) * (1.0 - t2);

          // Soft core disc wash
          float wash = exp(-r * r * 14.0) * 0.28;

          float alpha = (inner + (w1 + w2) * 0.95 + wash) * uIntensity;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
    });
  }

  private computeStackBounds(record: CountryLeedRecord): THREE.Vector3 {
    const breakdown = this.metric === 'gsm' ? record.gsmByTier : record.projectsByTier;
    const total = Math.max(
      0.0001,
      breakdown.certified + breakdown.silver + breakdown.gold + breakdown.platinum
    );
    let acc = 0;
    const vals: number[] = [];
    for (const tid of STACK_ORDER) {
      acc += breakdown[tid] / total;
      vals.push(acc);
    }
    return new THREE.Vector3(vals[0], vals[1], vals[2]);
  }

  public rebuildBars(records: CountryLeedRecord[], refreshWorldTexture = true): void {
    this.records = records;
    // Dispose existing bars
    for (const bar of this.bars) {
      bar.shaftMesh.material.dispose();
      bar.capMesh.material.dispose();
      bar.collarMesh.material.dispose();
      bar.glowMat.dispose();
      bar.ringMesh.material.dispose();
      bar.hitMesh.material.dispose();
      this.barsGroup.remove(bar.group);
    }
    this.bars = [];
    this.hitMeshes = [];

    if (refreshWorldTexture) {
      const activeIds = new Set(records.map((r) => r.worldAtlasId).filter(Boolean));
      const top10Ids = new Set(
        records.filter((r) => r.isUSGBCTop10 || r.isUSBaseline).map((r) => r.worldAtlasId).filter(Boolean)
      );
      this.worldAssets.updateActiveSets(activeIds, top10Ids);
    }

    records.forEach((record, idx) => {
      const group = new THREE.Group();
      const foot = record.footprintScale ?? 0.85;
      const stackBounds = this.computeStackBounds(record);

      // Base metallic collar seated flush at map surface
      const collarMat = new THREE.MeshStandardMaterial({
        color: 0x1a2c44,
        metalness: 0.72,
        roughness: 0.34,
        emissive: 0x0b2238,
        emissiveIntensity: 0.45,
      });
      const collarMesh = new THREE.Mesh(this.sharedCollarGeo, collarMat);
      collarMesh.scale.set(foot, 1, foot);
      group.add(collarMesh);

      // Pulsing spotlight base ring
      const phaseOffset = (idx * 0.17) % 1;
      const ringMat = this.createRingMaterial(phaseOffset);
      const ringMesh = new THREE.Mesh(this.sharedRingGeo, ringMat);
      ringMesh.position.y = 0.008;
      ringMesh.scale.set(foot * 1.1, 1, foot * 1.1);
      group.add(ringMesh);

      // Beveled tower shaft
      const shaftMat = this.createShaftMaterial(stackBounds);
      const shaftMesh = new THREE.Mesh(this.sharedShaftGeo, shaftMat);
      shaftMesh.scale.set(foot, 0.02, foot);
      group.add(shaftMesh);

      // Beveled emissive top cap (triggers subtle selective UnrealBloomPass!)
      const capColor = new THREE.Color(LEED_TIERS.platinum.glowColor).multiplyScalar(1.55);
      const capMat = new THREE.MeshBasicMaterial({
        color: capColor,
        toneMapped: false,
      });
      const capMesh = new THREE.Mesh(this.sharedCapGeo, capMat);
      capMesh.scale.set(foot, 1, foot);
      capMesh.position.y = 0.02;
      group.add(capMesh);

      // Soft optical top-cap halo sprite
      const glowMat = new THREE.SpriteMaterial({
        map: this.glowTexture,
        color: new THREE.Color(LEED_TIERS.platinum.glowColor),
        transparent: true,
        opacity: 0.46,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      const glowSprite = new THREE.Sprite(glowMat);
      glowSprite.scale.set(0.14 * foot, 0.14 * foot, 1);
      glowSprite.position.y = 0.03;
      group.add(glowSprite);

      // Generous invisible raycast cylinder
      const hitMat = new THREE.MeshBasicMaterial({ visible: false });
      const hitMesh = new THREE.Mesh(this.sharedHitGeo, hitMat);
      hitMesh.scale.set(foot * 1.35, 0.15, foot * 1.35);
      hitMesh.userData = { recordId: record.id };
      group.add(hitMesh);

      this.barsGroup.add(group);
      this.hitMeshes.push(hitMesh);

      this.bars.push({
        record,
        group,
        shaftMesh,
        capMesh,
        collarMesh,
        glowSprite,
        glowMat,
        ringMesh,
        hitMesh,
        currentHeight: 0.02,
        targetHeight: 0.1,
        currentSingleMix: 0,
        currentActiveColor: new THREE.Color(LEED_TIERS.platinum.color),
        targetActiveColor: new THREE.Color(LEED_TIERS.platinum.color),
        currentCapColor: new THREE.Color(LEED_TIERS.platinum.glowColor),
        targetCapColor: new THREE.Color(LEED_TIERS.platinum.glowColor),
        phaseOffset,
      });
    });

    this.recomputeBarTargets(true);
  }

  public setMetric(metric: MetricMode): void {
    this.metric = metric;
    for (const bar of this.bars) {
      bar.shaftMesh.material.uniforms.uStackBounds.value.copy(this.computeStackBounds(bar.record));
    }
    this.recomputeBarTargets(false);
  }

  public setTier(tier: TierFilter): void {
    this.tier = tier;
    this.recomputeBarTargets(false);
  }

  public setViewMode(mode: ViewMode): void {
    if (this.demoActive) return;
    this.viewMode = mode;
    this.userIdleDrift = false;
    const aspectScale = this.getAspectDistanceScale();
    if (mode === 'mercator') {
      this.targetMorph = 1;
      this.targetTilt = 1;
      this.targetCamLonDeg = 0;
      this.targetCamLatDeg = 53;
      this.targetCamDist = 6.35 * aspectScale;
      this.targetCamTarget.set(0, -0.02, 0.08);
    } else {
      this.targetMorph = 0;
      this.targetTilt = 0;
      this.targetCamLatDeg = 24;
      this.targetCamDist = 3.92 * aspectScale;
      this.targetCamTarget.set(0, -0.05, 0);
    }
    this.recomputeBarTargets(false);
  }

  private getAspectDistanceScale(): number {
    const aspect = Math.max(0.75, this.camera.aspect || 16 / 9);
    return Math.max(1.0, Math.min(1.55, (16 / 9) / aspect));
  }

  public flyToCountry(countryId: string): void {
    const rec = this.records.find((r) => r.id === countryId);
    if (!rec) return;
    if (this.demoActive) return;
    this.selectedId = countryId;
    this.userIdleDrift = false;
    this.worldAssets.redrawLandTexture(rec.worldAtlasId || null);

    if (this.viewMode === 'globe') {
      this.targetCamLonDeg = this.shortestLonTarget(this.camLonDeg, rec.lon - MERC_LON_CENTER_DEG);
      this.targetCamLatDeg = Math.max(-45, Math.min(68, rec.lat + 2));
      this.targetCamDist = 2.08;
      this.targetCamTarget.set(0, 0.04, 0);
    } else {
      // Flat Mercator: smoothly pan target toward country's X, Z coordinates
      projectGeoToBasis(rec.lat, rec.lon, 1, 1, this._pos, this._right, this._north, this._up);
      this.targetCamTarget.set(this._pos.x * 0.85, 0.05, this._pos.z * 0.85);
      this.targetCamLonDeg = 0;
      this.targetCamLatDeg = 46;
      this.targetCamDist = 2.85;
    }
  }

  public startDemo(): void {
    this.demoActive = true;
    this.demoStartTime = performance.now();
    this.demoElapsed = 0;
    this.demoLastTier = 'all';
    this.demoLastNotify = 0;
    this.hoveredId = null;
    this.selectedId = null;
    this.callbacks.onHoverChange?.(null);
    this.callbacks.onDemoTierTrigger?.('all');
    this.tier = 'all';
    this.viewMode = 'globe';
    this.worldAssets.redrawLandTexture(null);

    // Prime exact frame 0 immediately so screen recording starts mid-orbit cleanly!
    const snap = sampleDemoState(0);
    this.morph = snap.morph;
    this.targetMorph = snap.morph;
    this.tilt = snap.tilt;
    this.targetTilt = snap.tilt;
    this.barRise = snap.barRise;
    this.targetBarRise = snap.barRise;
    this.spotStrength = snap.spotStrength;
    this.camLonDeg = snap.camera.sphericalLonDeg;
    this.camLatDeg = snap.camera.sphericalLatDeg;
    this.camDist = snap.camera.distance;
    this.camTarget.set(snap.camera.targetX, snap.camera.targetY, snap.camera.targetZ);
    this.recomputeBarTargets(true);
    this.callbacks.onDemoTick?.(snap);
  }

  public stopDemo(restoreInteractive = true): void {
    this.demoActive = false;
    this.spotStrength = 0;
    if (restoreInteractive) {
      this.viewMode = this.morph > 0.5 ? 'mercator' : 'globe';
      this.targetMorph = this.morph > 0.5 ? 1 : 0;
      this.targetTilt = this.tilt > 0.5 ? 1 : 0;
      this.targetBarRise = 1.0;
      this.targetCamLonDeg = this.camLonDeg;
      this.targetCamLatDeg = this.camLatDeg;
      this.targetCamDist = this.camDist;
      this.targetCamTarget.copy(this.camTarget);
    }
  }

  private shortestLonTarget(current: number, desired: number): number {
    let diff = desired - current;
    while (diff > 180) diff -= 360;
    while (diff < -180) diff += 360;
    return current + diff;
  }

  private recomputeBarTargets(snapImmediate: boolean): void {
    // Use global max reference across all active records for current metric + tier
    let maxVal = 0.01;
    for (const r of this.records) {
      const v = getRecordValue(r, this.metric, this.tier);
      if (v > maxVal) maxVal = v;
    }

    const maxH = this.targetMorph > 0.5 ? MAX_BAR_HEIGHT_MERC : MAX_BAR_HEIGHT_GLOBE;
    const isFiltered = this.tier !== 'all';

    for (const bar of this.bars) {
      const val = getRecordValue(bar.record, this.metric, this.tier);
      bar.targetHeight = computeBarHeight(val, maxVal, maxH, isFiltered);

      if (isFiltered) {
        const meta = LEED_TIERS[this.tier as Exclude<TierFilter, 'all'>];
        bar.targetActiveColor.set(meta.color);
        bar.targetCapColor.set(meta.color).multiplyScalar(1.26);
      } else {
        // All Tiers mode: crisp cyan-tinted Platinum bevel crown without washing out Silver band
        const b = this.metric === 'gsm' ? bar.record.gsmByTier : bar.record.projectsByTier;
        const capMeta =
          b.platinum > 0
            ? LEED_TIERS.platinum
            : b.gold > 0
            ? LEED_TIERS.gold
            : b.silver > 0
            ? LEED_TIERS.silver
            : LEED_TIERS.certified;
        bar.targetActiveColor.set(capMeta.color);
        bar.targetCapColor.set(capMeta.color).multiplyScalar(1.22);
      }

      if (snapImmediate) {
        bar.currentHeight = bar.targetHeight * this.barRise;
        bar.currentSingleMix = isFiltered ? 1 : 0;
        bar.currentActiveColor.copy(bar.targetActiveColor);
        bar.currentCapColor.copy(bar.targetCapColor);
      }
    }
  }

  private updateCameraTransform(): void {
    const lonR = (this.camLonDeg + MERC_LON_CENTER_DEG) * DEG2RAD;
    const relLonR = this.camLonDeg * DEG2RAD;
    const latR = Math.max(-75, Math.min(82, this.camLatDeg)) * DEG2RAD;

    void lonR;
    const x = this.camTarget.x + this.camDist * Math.cos(latR) * Math.sin(relLonR);
    const y = this.camTarget.y + this.camDist * Math.sin(latR);
    const z = this.camTarget.z + this.camDist * Math.cos(latR) * Math.cos(relLonR);

    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.camTarget);
  }

  private handlePointerDown = (e: PointerEvent) => {
    if (this.demoActive) return;
    this.isDragging = true;
    this.userIdleDrift = false;
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.lastPointerPos = { x: e.clientX, y: e.clientY };
    this.renderer.domElement.style.cursor = 'grabbing';
  };

  private handlePointerMove = (e: PointerEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.pointerClient = { x: e.clientX, y: e.clientY };
    this.pointerInside = true;

    if (!this.isDragging || this.demoActive) return;

    const dx = e.clientX - this.lastPointerPos.x;
    const dy = e.clientY - this.lastPointerPos.y;
    this.lastPointerPos = { x: e.clientX, y: e.clientY };

    if (this.viewMode === 'mercator') {
      // Intuitive pan in Mercator mode + right-drag or gentle tilt
      if (e.buttons === 2 || e.shiftKey) {
        this.targetCamLonDeg = Math.max(-55, Math.min(55, this.targetCamLonDeg - dx * 0.22));
        this.targetCamLatDeg = Math.max(22, Math.min(80, this.targetCamLatDeg + dy * 0.22));
      } else {
        const panScale = 0.0014 * this.camDist;
        this.targetCamTarget.x = Math.max(-2.4, Math.min(2.4, this.targetCamTarget.x - dx * panScale));
        this.targetCamTarget.z = Math.max(-1.6, Math.min(1.6, this.targetCamTarget.z - dy * panScale));
      }
    } else {
      const rotScale = 0.22 * (this.camDist / 2.95);
      this.targetCamLonDeg -= dx * rotScale;
      this.targetCamLatDeg = Math.max(-58, Math.min(72, this.targetCamLatDeg + dy * rotScale));
    }
  };

  private handlePointerUp = (e: PointerEvent) => {
    if (!this.isDragging) return;
    this.isDragging = false;
    this.renderer.domElement.style.cursor = this.hoveredId ? 'pointer' : 'grab';

    const moved = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
    if (moved < 5 && !this.demoActive) {
      // Treat as click on bar
      this.raycaster.setFromCamera(this.pointerNDC, this.camera);
      const hits = this.raycaster.intersectObjects(this.hitMeshes, false);
      if (hits.length > 0) {
        const id = hits[0].object.userData.recordId as string;
        const rec = this.records.find((r) => r.id === id);
        if (rec) {
          this.flyToCountry(rec.id);
          this.callbacks.onSelectCountry?.(rec);
        }
      } else if (this.selectedId) {
        this.selectedId = null;
        this.worldAssets.redrawLandTexture(null);
      }
    }
  };

  private handlePointerLeave = () => {
    this.pointerInside = false;
    this.isDragging = false;
    if (this.hoveredId) {
      this.hoveredId = null;
      this.callbacks.onHoverChange?.(null);
      if (!this.selectedId) this.worldAssets.redrawLandTexture(null);
    }
  };

  private handleWheel = (e: WheelEvent) => {
    if (this.demoActive) return;
    e.preventDefault();
    this.userIdleDrift = false;
    const minD = this.viewMode === 'mercator' ? 2.1 : 1.7;
    const maxD = this.viewMode === 'mercator' ? 8.8 : 5.4;
    const delta = Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) * 0.0022 * this.camDist;
    this.targetCamDist = Math.max(minD, Math.min(maxD, this.targetCamDist + delta));
  };

  private handleContextMenu = (e: MouseEvent) => {
    if (this.viewMode === 'mercator') e.preventDefault();
  };

  private bindEvents(): void {
    const el = this.renderer.domElement;
    el.style.cursor = 'grab';
    el.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    el.addEventListener('pointerleave', this.handlePointerLeave);
    el.addEventListener('wheel', this.handleWheel, { passive: false });
    el.addEventListener('contextmenu', this.handleContextMenu);
  }

  private handleResize(): void {
    if (this.disposed) return;
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
    this.backdropUniforms.uAspect.value = w / h;
  }

  private updateHoverRaycast(): void {
    if (this.demoActive || !this.pointerInside || this.isDragging) return;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const hits = this.raycaster.intersectObjects(this.hitMeshes, false);

    if (hits.length > 0) {
      const id = hits[0].object.userData.recordId as string;
      const rec = this.records.find((r) => r.id === id);
      if (rec) {
        if (this.hoveredId !== id) {
          this.hoveredId = id;
          this.renderer.domElement.style.cursor = 'pointer';
          this.worldAssets.redrawLandTexture(rec.worldAtlasId || null);
        }
        this.callbacks.onHoverChange?.({
          record: rec,
          screenX: this.pointerClient.x,
          screenY: this.pointerClient.y,
        });
        return;
      }
    }

    if (this.hoveredId) {
      this.hoveredId = null;
      this.renderer.domElement.style.cursor = 'grab';
      this.callbacks.onHoverChange?.(null);
      if (!this.selectedId) {
        this.worldAssets.redrawLandTexture(null);
      }
    }
  }

  private projectCalloutPoints(): void {
    if (!this.callbacks.onCalloutsProject) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const out: Record<string, ProjectedCallout> = {};

    for (const targetId of ['chn', 'ind']) {
      const bar = this.bars.find((b) => b.record.id === targetId);
      if (!bar) continue;

      // Exact top of bar in world space (zero allocation)
      this._worldTopVec.set(0, bar.currentHeight + 0.025, 0).applyMatrix4(bar.group.matrixWorld);
      this._projVec.copy(this._worldTopVec).project(this.camera);

      // Check front hemisphere visibility
      const visible = this._projVec.z >= -1 && this._projVec.z <= 1;
      const sx = (this._projVec.x * 0.5 + 0.5) * w;
      const sy = (-this._projVec.y * 0.5 + 0.5) * h;

      // Clean non-overlapping callout offsets with clear dashed leader-line breathing room
      const offsetX = targetId === 'ind' ? -305 : 108;
      const offsetY = targetId === 'ind' ? -34 : -22;

      out[targetId] = {
        id: targetId,
        anchorX: sx,
        anchorY: sy,
        x: Math.max(24, Math.min(w - 270, sx + offsetX)),
        y: Math.max(108, Math.min(h - 230, sy + offsetY)),
        visible,
      };
    }

    this.callbacks.onCalloutsProject(out);
  }

  private loop = () => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    const timeSec = (now - this.clockStart) / 1000;
    this.lastFrameTime = now;

    // 1) Advance Demo Auto-Director OR smooth manual orbit damping
    if (this.demoActive) {
      this.demoElapsed = Math.min(DEMO_DURATION_S, (now - this.demoStartTime) / 1000);
      const snap = sampleDemoState(this.demoElapsed);

      this.morph = snap.morph;
      this.targetMorph = snap.morph;
      this.tilt = snap.tilt;
      this.targetTilt = snap.tilt;
      this.barRise = snap.barRise;
      this.targetBarRise = snap.barRise;
      this.spotStrength = snap.spotStrength;

      this.camLonDeg = snap.camera.sphericalLonDeg;
      this.camLatDeg = snap.camera.sphericalLatDeg;
      this.camDist = snap.camera.distance * this.getAspectDistanceScale();
      this.camTarget.set(snap.camera.targetX, snap.camera.targetY, snap.camera.targetZ);

      if (snap.suggestedTier !== this.demoLastTier) {
        this.demoLastTier = snap.suggestedTier;
        this.tier = snap.suggestedTier;
        this.recomputeBarTargets(false);
        this.callbacks.onDemoTierTrigger?.(snap.suggestedTier);
      }

      if (now - this.demoLastNotify > 32 || snap.completed) {
        this.demoLastNotify = now;
        this.callbacks.onDemoTick?.(snap);
      }

      if (snap.completed) {
        this.demoActive = false;
        this.callbacks.onDemoComplete?.();
      }
    } else {
      // Subtle ambient orbit on idle globe (stops immediately on user drag/click)
      if (this.userIdleDrift && this.viewMode === 'globe') {
        this.targetCamLonDeg += dt * 4.2;
      }

      const damp = 1 - Math.exp(-5.4 * dt);
      const morphDamp = 1 - Math.exp(-3.8 * dt);
      this.morph += (this.targetMorph - this.morph) * morphDamp;
      this.tilt += (this.targetTilt - this.tilt) * morphDamp;
      this.barRise += (this.targetBarRise - this.barRise) * (1 - Math.exp(-3.2 * dt));
      this.spotStrength += (0 - this.spotStrength) * damp;

      this.camLonDeg += (this.targetCamLonDeg - this.camLonDeg) * damp;
      this.camLatDeg += (this.targetCamLatDeg - this.camLatDeg) * damp;
      this.camDist += (this.targetCamDist - this.camDist) * damp;
      this.camTarget.lerp(this.targetCamTarget, damp);
    }

    // 2) Update uniforms & camera
    this.earthUniforms.uMorph.value = this.morph;
    this.earthUniforms.uTilt.value = this.tilt;
    this.backdropUniforms.uTime.value = timeSec;
    this.backdropUniforms.uMorph.value = this.morph;
    this.gratMat.uniforms.uOpacity.value = 0.14 + 0.12 * this.morph;
    this.coastMat.uniforms.uOpacity.value = 0.60 + 0.08 * this.morph;

    // Fade in architectural Mercator frame & plinth (kept subtle so it blends cleanly into obsidian studio)
    const frameAlpha = Math.max(0, Math.min(1, (this.tilt - 0.35) / 0.65));
    this.mercFrame.lineMats[0].opacity = frameAlpha * 0.34;
    this.mercFrame.lineMats[1].opacity = frameAlpha * 0.72;
    this.mercFrame.slabMat.opacity = frameAlpha * 0.20;

    this.updateCameraTransform();

    // 3) Update every bar's projection basis, damped height, tier color & pulsing ring
    const barDamp = 1 - Math.exp(-6.8 * dt);
    const colDamp = 1 - Math.exp(-7.5 * dt);
    const isSingle = this.tier !== 'all' ? 1.0 : 0.0;

    for (const bar of this.bars) {
      const { record } = bar;
      const desiredH = bar.targetHeight * this.barRise;
      bar.currentHeight += (desiredH - bar.currentHeight) * barDamp;
      bar.currentSingleMix += (isSingle - bar.currentSingleMix) * colDamp;
      bar.currentActiveColor.lerp(bar.targetActiveColor, colDamp);
      bar.currentCapColor.lerp(bar.targetCapColor, colDamp);

      // Recompute exact tangent basis on current morphed surface
      projectGeoToBasis(
        record.lat,
        record.lon,
        this.morph,
        this.tilt,
        this._pos,
        this._right,
        this._north,
        this._up
      );
      this._back.copy(this._north).negate();
      this._basisMat.makeBasis(this._right, this._up, this._back);
      bar.group.position.copy(this._pos);
      bar.group.quaternion.setFromRotationMatrix(this._basisMat);
      bar.group.updateMatrixWorld();

      const foot = record.footprintScale ?? 0.85;
      const h = Math.max(0.008, bar.currentHeight);

      bar.shaftMesh.scale.set(foot, h, foot);
      bar.capMesh.position.y = h;
      bar.hitMesh.scale.set(foot * 1.45, Math.max(0.14, h + 0.04), foot * 1.45);

      const isFocusTarget = record.id === 'chn' || record.id === 'ind';
      const isHovered = this.hoveredId === record.id;
      const isSelected = this.selectedId === record.id;
      const spotlight = isFocusTarget ? this.spotStrength : 0;
      const dim = !isFocusTarget && this.spotStrength > 0.01 ? this.spotStrength * 0.72 : 0;
      const highlight = Math.max(spotlight, isHovered ? 1.0 : isSelected ? 0.78 : 0);

      const su = bar.shaftMesh.material.uniforms;
      su.uSingleTierMix.value = bar.currentSingleMix;
      su.uActiveTierCol.value.copy(bar.currentActiveColor);
      su.uHighlight.value = highlight;
      su.uDim.value = dim;
      su.uBarHeight.value = h;

      // Emissive top cap bloom modulation (refined crisp highlight, zero washout)
      const capDim = 1 - dim * 0.38;
      bar.capMesh.material.color.copy(bar.currentCapColor).multiplyScalar(capDim * (1 + highlight * 0.22));

      // Top-cap soft radial glow sprite
      bar.glowSprite.position.y = h + 0.012;
      const pulse = 0.94 + 0.06 * Math.sin(timeSec * 3.0 + bar.phaseOffset * 6.283);
      const sScale = (0.105 + highlight * 0.065) * foot * pulse;
      bar.glowSprite.scale.set(sScale, sScale, 1);
      bar.glowMat.color.copy(bar.currentActiveColor);
      bar.glowMat.opacity = (0.24 + highlight * 0.32) * capDim;

      // Pulsing base ground ring
      const ru = bar.ringMesh.material.uniforms;
      ru.uTime.value = timeSec;
      const baseRingIntensity = record.isUSGBCTop10 || record.isUSBaseline ? 0.22 : 0.12;
      ru.uIntensity.value = baseRingIntensity + highlight * 0.95;
      ru.uColor.value.copy(
        isFocusTarget && this.spotStrength > 0.1
          ? new THREE.Color(record.id === 'ind' ? 0x7ce8ff : 0xf5b942)
          : bar.currentActiveColor
      );
      const ringScale = foot * (1.05 + highlight * 0.85);
      bar.ringMesh.scale.set(ringScale, 1, ringScale);
    }

    // 4) Hover raycast + projected 3D callouts
    this.updateHoverRaycast();
    this.projectCalloutPoints();

    // 5) Render cinema composer frame
    this.composer.render();
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    const el = this.renderer.domElement;
    el.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    el.removeEventListener('pointerleave', this.handlePointerLeave);
    el.removeEventListener('wheel', this.handleWheel);
    el.removeEventListener('contextmenu', this.handleContextMenu);
    this.composer.dispose();
    this.renderer.dispose();
    if (el.parentElement) el.parentElement.removeChild(el);
  }
}
