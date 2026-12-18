import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  ELEVATED_DECKS,
  RING_RADII,
  SKIN_OPTIONS,
  WORLD,
  isOnMainConnectedFloor,
  type CharacterSkin,
  type FartBlastEvent,
  type MapTier,
  type PlayerNetState,
  type SplashEvent,
} from '../shared/protocol';

const _vec3 = new THREE.Vector3();
const _camTarget = new THREE.Vector3();
const _camGoal = new THREE.Vector3();

interface CharacterRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  torso: THREE.Mesh;
  headGroup: THREE.Group;
  headMesh: THREE.Mesh;
  faceMat: THREE.MeshStandardMaterial;
  cheekL: THREE.Mesh;
  cheekR: THREE.Mesh;
  legL: THREE.Group;
  legR: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  aimCone: THREE.Mesh;
  aimConeMat: THREE.MeshBasicMaterial;
  parachute: THREE.Group;
  starsGroup: THREE.Group;
  shadowDisc: THREE.Mesh;
  youRing: THREE.Mesh;
  xrayBeacon: THREE.Mesh;
  labelSprite: THREE.Sprite;
  labelCanvas: HTMLCanvasElement;
  labelCtx: CanvasRenderingContext2D;
  labelTex: THREE.CanvasTexture;
  lastLabelKey: string;
  skin: CharacterSkin;
  rx: number;
  ry: number;
  rz: number;
  ryaw: number;
  rscale: number;
  squashY: number;
  squashXZ: number;
  walkPhase: number;
  spinX: number;
  spinZ: number;
  wasGrounded: boolean;
}

interface Particle3D {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  growRate: number;
  gravity: number;
  kind: 'gas' | 'water' | 'ring';
}

interface Popup3D {
  sprite: THREE.Sprite;
  tex: THREE.CanvasTexture;
  vy: number;
  life: number;
  maxLife: number;
}

interface Boat3D {
  group: THREE.Group;
  orbitRadius: number;
  angle: number;
  angularSpeed: number;
}

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createAsphaltPBR(
  maxAnisotropy: number,
  repeatX = 2,
  repeatY = 1
): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  const rC = document.createElement('canvas');
  rC.width = 512;
  rC.height = 512;
  const rCtx = rC.getContext('2d')!;

  ctx.fillStyle = '#334155';
  ctx.fillRect(0, 0, 512, 512);
  rCtx.fillStyle = '#c8c8c8';
  rCtx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 4500; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.08)';
    ctx.fillRect(x, y, 2, 2);
    rCtx.fillStyle = i % 2 === 0 ? '#dcdcdc' : '#a8a8a8';
    rCtx.fillRect(x, y, 2, 2);
  }

  // Sidewalks & hazard border
  ctx.fillStyle = '#475569';
  ctx.fillRect(0, 0, 512, 44);
  ctx.fillRect(0, 468, 512, 44);
  for (let x = 0; x < 512; x += 32) {
    ctx.fillStyle = (x / 32) % 2 === 0 ? '#FACC15' : '#0F172A';
    ctx.fillRect(x, 0, 32, 9);
    ctx.fillRect(x, 503, 32, 9);
  }

  // Double center line + lane dashes
  ctx.fillStyle = '#FACC15';
  ctx.fillRect(0, 250, 512, 4);
  ctx.fillRect(0, 258, 512, 4);
  ctx.fillStyle = '#E2E8F0';
  for (let x = 16; x < 512; x += 64) {
    ctx.fillRect(x, 144, 34, 4);
    ctx.fillRect(x, 364, 34, 4);
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(repeatX, repeatY);
  map.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(rC);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(repeatX, repeatY);
  return { map, roughnessMap };
}

function createTimberPBR(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  const bC = document.createElement('canvas');
  bC.width = 512;
  bC.height = 512;
  const bCtx = bC.getContext('2d')!;

  ctx.fillStyle = '#B45309';
  ctx.fillRect(0, 0, 512, 512);
  bCtx.fillStyle = '#909090';
  bCtx.fillRect(0, 0, 512, 512);

  for (let y = 0; y < 512; y += 24) {
    ctx.fillStyle = (y / 24) % 2 === 0 ? '#C26B1F' : '#A94D0A';
    ctx.fillRect(0, y, 512, 22);
    ctx.fillStyle = 'rgba(15,23,42,0.28)';
    ctx.fillRect(0, y + 22, 512, 2);

    bCtx.fillStyle = '#b4b4b4';
    bCtx.fillRect(0, y, 512, 22);
    bCtx.fillStyle = '#383838';
    bCtx.fillRect(0, y + 22, 512, 2);
  }

  for (let x = 0; x < 512; x += 32) {
    ctx.fillStyle = (x / 32) % 2 === 0 ? '#FACC15' : '#0F172A';
    ctx.fillRect(x, 0, 32, 10);
    ctx.fillRect(x, 502, 32, 10);
  }

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 1);
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bC);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 1);
  return { map, bumpMap };
}

function createTravertinePBR(
  maxAnisotropy: number,
  baseColor: string,
  accentRingColor: string
): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  const rC = document.createElement('canvas');
  rC.width = 512;
  rC.height = 512;
  const rCtx = rC.getContext('2d')!;

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, 512, 512);
  rCtx.fillStyle = '#b8b8b8';
  rCtx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 2400; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(68,64,60,0.05)';
    ctx.fillRect(x, y, 3, 3);
    rCtx.fillStyle = i % 2 === 0 ? '#cecece' : '#969696';
    rCtx.fillRect(x, y, 3, 3);
  }

  ctx.strokeStyle = 'rgba(71, 85, 105, 0.24)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 512; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  ctx.strokeStyle = accentRingColor;
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(256, 256, 170, 0, Math.PI * 2);
  ctx.stroke();

  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(rC);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  return { map, roughnessMap };
}

function createSkyscraperFacadeTexture(
  maxAnisotropy: number,
  tint: string
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = tint;
  ctx.fillRect(0, 0, 256, 512);

  for (let y = 16; y < 496; y += 22) {
    for (let x = 14; x < 242; x += 26) {
      const lit = (x * 7 + y * 13) % 5 !== 0;
      ctx.fillStyle = lit ? '#BAE6FD' : '#1E293B';
      ctx.fillRect(x, y, 16, 12);
      if (lit && (x + y) % 3 === 0) {
        ctx.fillStyle = 'rgba(254, 240, 138, 0.48)';
        ctx.fillRect(x, y, 16, 12);
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createSignTexture(
  text: string,
  accent: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 176;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, 1024, 176);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, 1008, 160);

  ctx.fillStyle = accent;
  ctx.font = '700 58px "Fredoka", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 512, 88);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createAnnulusGeometry(
  innerR: number,
  outerR: number,
  depth: number,
  curveSegments = 72
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerR, 0, Math.PI * 2, false);
  const hole = new THREE.Path();
  hole.absarc(0, 0, innerR, 0, Math.PI * 2, true);
  shape.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: false,
    curveSegments,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, -depth, 0);

  const uv = geo.attributes.uv;
  if (uv) {
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * 0.06, uv.getY(i) * 0.06);
    }
    uv.needsUpdate = true;
  }

  return geo;
}

export class Sydney3DController {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;
  private frameId = 0;
  private disposed = false;

  private characters = new Map<string, CharacterRig>();
  private particles: Particle3D[] = [];
  private popups: Popup3D[] = [];
  private boats: Boat3D[] = [];
  private flags: THREE.Mesh[] = [];
  private fadeBridgeMaterials: THREE.MeshStandardMaterial[] = [];
  private fadeCityMaterials: THREE.MeshStandardMaterial[] = [];
  private emotes = new Map<string, { text: string; timer: number }>();

  private ring2Group = new THREE.Group();
  private ring3Group = new THREE.Group();
  private waterUniforms = { uTime: { value: 0 } };

  private gasGeo = new THREE.SphereGeometry(0.65, 10, 8);
  private waterGeo = new THREE.SphereGeometry(0.28, 8, 6);
  private ringGeo = new THREE.RingGeometry(0.7, 1.05, 28);
  private gasMats: THREE.MeshStandardMaterial[] = [];
  private waterParticleMat: THREE.MeshStandardMaterial;

  private camShakeTime = 0;
  private camShakeIntensity = 0;
  private hitstopTimer = 0;
  private worldTime = 0;
  private lastFrameMs = performance.now();

  private getPlayers: () => PlayerNetState[];
  private getMyId: () => string | null;
  private getIsTitle: () => boolean;
  private getMapTier: () => MapTier;
  private onTitleTick?: (dt: number) => void;

  constructor(
    container: HTMLElement,
    opts: {
      getPlayers: () => PlayerNetState[];
      getMyId: () => string | null;
      getIsTitle: () => boolean;
      getMapTier?: () => MapTier;
      onTitleTick?: (dt: number) => void;
    }
  ) {
    this.container = container;
    this.getPlayers = opts.getPlayers;
    this.getMyId = opts.getMyId;
    this.getIsTitle = opts.getIsTitle;
    this.getMapTier = opts.getMapTier ?? (() => 1);
    this.onTitleTick = opts.onTitleTick;

    this.isSoftwareGl = detectSoftwareGl();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
    this.renderer.setSize(
      container.clientWidth || window.innerWidth,
      container.clientHeight || window.innerHeight
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x7dd3fc);
    this.scene.fog = new THREE.FogExp2(0x7dd3fc, 0.0023);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(48, w / h, 1.5, 440);
    this.camera.position.set(0, 38, 66);
    this.camera.lookAt(0, 1, 8);

    const gasColors = [0x84cc16, 0xa3e635, 0xbef264, 0x65a30d];
    this.gasMats = gasColors.map(
      (c) =>
        new THREE.MeshStandardMaterial({
          color: c,
          roughness: 0.72,
          metalness: 0.0,
          transparent: true,
          opacity: 0.88,
        })
    );
    this.waterParticleMat = new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      roughness: 0.22,
      metalness: 0.06,
      transparent: true,
      opacity: 0.92,
    });

    this.setupLighting();
    this.buildCircularSydneyWorld();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    window.addEventListener('resize', this.handleResize);
    this.startLoop();
  }

  private setupLighting(): void {
    const hemi = new THREE.HemisphereLight(0xbae6fd, 0x1e3a5f, 0.92);
    hemi.position.set(0, 80, 0);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff1c9, 1.9);
    sun.position.set(55, 86, 52);
    sun.target.position.set(0, 0, 8);
    this.scene.add(sun.target);
    sun.castShadow = !this.isSoftwareGl;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 15;
    sun.shadow.camera.far = 230;
    sun.shadow.camera.left = -84;
    sun.shadow.camera.right = 84;
    sun.shadow.camera.top = 84;
    sun.shadow.camera.bottom = -84;
    sun.shadow.bias = -0.0002;
    sun.shadow.normalBias = 0.045;
    sun.shadow.radius = 2;
    this.scene.add(sun);

    const rim = new THREE.DirectionalLight(0x93c5fd, 0.52);
    rim.position.set(-55, 32, -65);
    this.scene.add(rim);
  }

  private buildCircularSydneyWorld(): void {
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    const asphaltWest = createAsphaltPBR(maxAniso, 2, 1);
    const asphaltSouth = createAsphaltPBR(maxAniso, 2, 1);
    asphaltSouth.map.center.set(0.5, 0.5);
    asphaltSouth.map.rotation = Math.PI / 2;
    asphaltSouth.roughnessMap.center.set(0.5, 0.5);
    asphaltSouth.roughnessMap.rotation = Math.PI / 2;

    const timberPBR = createTimberPBR(maxAniso);
    const hubPBR = createTravertinePBR(maxAniso, '#E2E8F0', '#0284C7');
    const operaPBR = createTravertinePBR(maxAniso, '#EFE6D5', '#B45309');
    const cityPBR = createTravertinePBR(maxAniso, '#CBD5E1', '#FACC15');

    const roadMat = new THREE.MeshStandardMaterial({
      map: asphaltWest.map,
      roughnessMap: asphaltWest.roughnessMap,
      roughness: 0.85,
      metalness: 0.05,
    });
    const southRoadMat = new THREE.MeshStandardMaterial({
      map: asphaltSouth.map,
      roughnessMap: asphaltSouth.roughnessMap,
      roughness: 0.85,
      metalness: 0.05,
    });
    const timberMat = new THREE.MeshStandardMaterial({
      map: timberPBR.map,
      bumpMap: timberPBR.bumpMap,
      bumpScale: 0.04,
      roughness: 0.78,
      metalness: 0.04,
    });
    const hubTopMat = new THREE.MeshStandardMaterial({
      map: hubPBR.map,
      roughnessMap: hubPBR.roughnessMap,
      roughness: 0.72,
      metalness: 0.05,
    });
    const operaTopMat = new THREE.MeshStandardMaterial({
      map: operaPBR.map,
      roughnessMap: operaPBR.roughnessMap,
      roughness: 0.7,
      metalness: 0.06,
    });
    const cityTopMat = new THREE.MeshStandardMaterial({
      map: cityPBR.map,
      roughnessMap: cityPBR.roughnessMap,
      roughness: 0.74,
      metalness: 0.06,
    });

    const deckSideMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.58,
      metalness: 0.45,
    });
    const underMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.45,
      metalness: 0.65,
    });
    const sandstoneMat = new THREE.MeshStandardMaterial({
      color: 0xd6c7b2,
      roughness: 0.86,
      metalness: 0.03,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      roughness: 0.4,
      metalness: 0.25,
    });

    // =========================================================================
    // RING 1 (Always active): Central Hub, Harbour Bridge, Opera House & City Gateway
    // =========================================================================
    const ring1Group = new THREE.Group();
    this.scene.add(ring1Group);

    // 1A. Central Circular Harbour Hub (r = 19)
    const hubDisc = new THREE.Mesh(
      new THREE.CylinderGeometry(RING_RADII.HUB, RING_RADII.HUB + 0.6, 2.5, 48),
      [deckSideMat, hubTopMat, underMat]
    );
    hubDisc.position.set(0, -1.25, 0);
    hubDisc.receiveShadow = true;
    ring1Group.add(hubDisc);

    // Hazard Rim around Central Hub
    const hubRim = new THREE.Mesh(
      new THREE.TorusGeometry(RING_RADII.HUB - 0.15, 0.2, 8, 48),
      trimMat
    );
    hubRim.rotation.x = Math.PI / 2;
    hubRim.position.set(0, 0.02, 0);
    ring1Group.add(hubRim);

    // 1B. West Spoke: Sydney Harbour Bridge (Layer 2: top at -0.05) + West Island (Layer 1: top at 0.00)
    const westBridge = new THREE.Mesh(
      new THREE.BoxGeometry(32, 2.4, 21),
      [deckSideMat, deckSideMat, roadMat, deckSideMat, deckSideMat, deckSideMat]
    );
    westBridge.position.set(-30, -1.25, 0);
    westBridge.receiveShadow = true;
    ring1Group.add(westBridge);

    const westIsland = new THREE.Mesh(
      new THREE.CylinderGeometry(13, 13.5, 2.5, 36),
      [deckSideMat, roadMat, underMat]
    );
    westIsland.position.set(-46, -1.25, 0);
    westIsland.receiveShadow = true;
    ring1Group.add(westIsland);

    // Twin Sydney Harbour Bridge Steel Arches & Pylons (South arch fades when player near)
    const archLeft = -44;
    const archRight = -15;
    const archMid = (archLeft + archRight) / 2;
    const archHalf = (archRight - archLeft) / 2;
    const upperArchY = (x: number) => 17.5 - 12.5 * Math.pow((x - archMid) / archHalf, 2);
    const lowerArchY = (x: number) => 13.0 - 13.0 * Math.pow((x - archMid) / archHalf, 2);

    const northArchMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.36,
      metalness: 0.74,
    });
    const southArchMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      roughness: 0.36,
      metalness: 0.74,
      transparent: false,
      opacity: 1.0,
    });
    this.fadeBridgeMaterials.push(southArchMat);

    for (const isSouth of [false, true]) {
      const archZ = isSouth ? 10.8 : -10.8;
      const mat = isSouth ? southArchMat : northArchMat;

      const upperPts: THREE.Vector3[] = [];
      const lowerPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 22; i++) {
        const x = archLeft + (i / 22) * (archRight - archLeft);
        upperPts.push(new THREE.Vector3(x, upperArchY(x), archZ));
        lowerPts.push(new THREE.Vector3(x, lowerArchY(x), archZ));
      }
      const upperTube = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(upperPts), 32, 0.38, 8, false),
        mat
      );
      const lowerTube = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(lowerPts), 32, 0.32, 8, false),
        mat
      );
      ring1Group.add(upperTube, lowerTube);

      const cableGeo = new THREE.CylinderGeometry(0.08, 0.08, 1, 6);
      const cables: Array<{ x: number; y1: number; y2: number }> = [];
      for (let x = archLeft + 2.5; x <= archRight - 2.5; x += 3.5) {
        cables.push({ x, y1: 0, y2: lowerArchY(x) });
        cables.push({ x, y1: lowerArchY(x), y2: upperArchY(x) });
      }
      const inst = new THREE.InstancedMesh(cableGeo, mat, cables.length);
      const dummy = new THREE.Object3D();
      cables.forEach((cp, idx) => {
        const len = Math.max(0.4, cp.y2 - cp.y1);
        dummy.position.set(cp.x, (cp.y1 + cp.y2) / 2, archZ);
        dummy.scale.set(1, len, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      ring1Group.add(inst);
    }

    const southSandstoneMat = new THREE.MeshStandardMaterial({
      color: 0xd6c7b2,
      roughness: 0.86,
      transparent: false,
      opacity: 1.0,
    });
    this.fadeBridgeMaterials.push(southSandstoneMat);

    const flagMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      roughness: 0.6,
      side: THREE.DoubleSide,
    });

    for (const ps of [
      { x: archLeft, z: -10.2, south: false },
      { x: archLeft, z: 10.2, south: true },
      { x: archRight, z: -10.2, south: false },
      { x: archRight, z: 10.2, south: true },
    ]) {
      const pylon = new THREE.Group();
      const base = new THREE.Mesh(
        new THREE.BoxGeometry(3.4, 14, 3.0),
        ps.south ? southSandstoneMat : sandstoneMat
      );
      base.position.set(0, 1.5, 0);
      pylon.add(base);

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 3.8, 6), underMat);
      pole.position.set(0, 10.4, 0);
      pylon.add(pole);

      const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.4, 6, 2), flagMat);
      flag.position.set(1.25, 11.4, 0);
      pylon.add(flag);
      this.flags.push(flag);

      pylon.position.set(ps.x, 0, ps.z);
      ring1Group.add(pylon);
    }

    // 1C. East Spoke: Circular Quay Promenade (Layer 2: top at -0.05) & Opera House Museum Island (Layer 1: top at 0.00)
    const eastQuay = new THREE.Mesh(
      new THREE.BoxGeometry(32, 2.2, 18),
      [deckSideMat, deckSideMat, timberMat, deckSideMat, deckSideMat, deckSideMat]
    );
    eastQuay.position.set(30, -1.15, 0);
    eastQuay.receiveShadow = true;
    ring1Group.add(eastQuay);

    const pierGeo = new THREE.CylinderGeometry(0.8, 1.0, 8, 10);
    for (const px of [23, 30, 37]) {
      for (const pz of [-7.5, 7.5]) {
        const pier = new THREE.Mesh(pierGeo, underMat);
        pier.position.set(px, -4.5, pz);
        ring1Group.add(pier);
      }
    }

    const operaIsland = new THREE.Mesh(
      new THREE.CylinderGeometry(15, 15.6, 2.6, 40),
      [sandstoneMat, operaTopMat, underMat]
    );
    operaIsland.position.set(48, -1.3, -2);
    operaIsland.receiveShadow = true;
    ring1Group.add(operaIsland);

    // Ramp up to Opera Terrace (z: -2 -> -7, y: 0 -> 1.6)
    const rampLen = Math.hypot(5, 1.6);
    const rampSlope = Math.atan2(1.6, 5);
    const rampMesh = new THREE.Mesh(new THREE.BoxGeometry(20, 0.5, rampLen), sandstoneMat);
    rampMesh.position.set(48, 0.65, -4.5);
    rampMesh.rotation.x = rampSlope;
    rampMesh.receiveShadow = true;
    ring1Group.add(rampMesh);

    // Opera House Museum Sails & Sign along NORTH edge so characters stay visible!
    const shellMat = new THREE.MeshPhysicalMaterial({
      color: 0xf8fafc,
      roughness: 0.18,
      metalness: 0.08,
      clearcoat: 0.55,
      clearcoatRoughness: 0.2,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x38bdf8,
      roughness: 0.12,
      metalness: 0.45,
      transmission: 0.2,
      transparent: true,
      opacity: 0.78,
    });

    const museumWall = new THREE.Mesh(new THREE.BoxGeometry(20, 6.2, 2.8), glassMat);
    museumWall.position.set(48, 4.7, -18.8);
    ring1Group.add(museumWall);

    const operaSign = new THREE.Mesh(
      new THREE.BoxGeometry(18, 2.5, 0.5),
      new THREE.MeshStandardMaterial({
        map: createSignTexture('SYDNEY OPERA HOUSE MUSEUM', '#FEF08A', maxAniso),
        roughness: 0.45,
      })
    );
    operaSign.position.set(48, 6.5, -17.1);
    ring1Group.add(operaSign);

    for (const sh of [
      { x: 40, z: -21, s: 7.5, rotZ: 0.2 },
      { x: 48, z: -22, s: 9.8, rotZ: 0.12 },
      { x: 56, z: -21, s: 8.0, rotZ: -0.18 },
    ]) {
      const sail = new THREE.Mesh(
        new THREE.ConeGeometry(sh.s * 0.62, sh.s * 1.45, 14, 1, false, 0, Math.PI),
        shellMat
      );
      sail.position.set(sh.x, 1.6 + sh.s * 0.6, sh.z);
      sail.rotation.z = sh.rotZ;
      sail.rotation.y = Math.PI * 0.5;
      sail.castShadow = true;
      ring1Group.add(sail);
    }

    // 1D. South Spoke: BRIDGE TO SYDNEY CITY (Layer 2: top at -0.05) + City Gateway Plaza (Layer 1: top at 0.00)
    const southBridge = new THREE.Mesh(
      new THREE.BoxGeometry(19, 2.4, 34),
      [deckSideMat, deckSideMat, southRoadMat, deckSideMat, deckSideMat, deckSideMat]
    );
    southBridge.position.set(0, -1.25, 31);
    southBridge.receiveShadow = true;
    ring1Group.add(southBridge);

    // Cable-Stayed Pylons & Stay Cables along the Bridge to Sydney City
    const cityBridgeSteelMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.32,
      metalness: 0.45,
      transparent: false,
      opacity: 1.0,
    });
    this.fadeBridgeMaterials.push(cityBridgeSteelMat);

    const cableStayMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.35,
      metalness: 0.65,
      transparent: false,
      opacity: 1.0,
    });
    this.fadeBridgeMaterials.push(cableStayMat);

    for (const px of [-9.4, 9.4]) {
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.7, 16, 10), cityBridgeSteelMat);
      tower.position.set(px, 7.5, 31);
      ring1Group.add(tower);

      for (const anchorZ of [19, 23, 27, 35, 39, 43]) {
        const start = new THREE.Vector3(px, 14.5, 31);
        const end = new THREE.Vector3(px, 0.2, anchorZ);
        const len = start.distanceTo(end);
        const cable = new THREE.Mesh(
          new THREE.CylinderGeometry(0.06, 0.06, len, 6),
          cableStayMat
        );
        cable.position.copy(start).add(end).multiplyScalar(0.5);
        cable.quaternion.setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          end.clone().sub(start).normalize()
        );
        ring1Group.add(cable);
      }
    }

    const citySign = new THREE.Mesh(
      new THREE.BoxGeometry(14, 2.1, 0.45),
      new THREE.MeshStandardMaterial({
        map: createSignTexture('BRIDGE TO SYDNEY CITY', '#38BDF8', maxAniso),
        roughness: 0.45,
      })
    );
    citySign.position.set(0, 12.6, 31);
    ring1Group.add(citySign);

    const cityGatewayPlaza = new THREE.Mesh(
      new THREE.CylinderGeometry(14, 14.6, 2.6, 40),
      [deckSideMat, cityTopMat, underMat]
    );
    cityGatewayPlaza.position.set(0, -1.3, 50);
    cityGatewayPlaza.receiveShadow = true;
    ring1Group.add(cityGatewayPlaza);

    // Tier 1 Elevated Decks
    for (const deck of ELEVATED_DECKS.filter((d) => d.tier === 1)) {
      this.addElevatedDeck(ring1Group, deck, deck.id === 'opera-terrace' ? sandstoneMat : deckSideMat, trimMat);
    }

    // =========================================================================
    // RING 2 (Unlocks at 2+ players): Middle Circular Ring + North Bridge + City CBD Towers
    // =========================================================================
    this.ring2Group.position.set(0, -12, 0);
    this.ring2Group.visible = false;
    this.scene.add(this.ring2Group);

    const ring2Geo = createAnnulusGeometry(RING_RADII.RING2_INNER, RING_RADII.RING2_OUTER, 2.3, 72);
    const ring2Mesh = new THREE.Mesh(ring2Geo, [hubTopMat, deckSideMat]);
    ring2Mesh.position.y = -0.10;
    ring2Mesh.receiveShadow = true;
    this.ring2Group.add(ring2Mesh);

    const ring2OuterTrim = new THREE.Mesh(
      new THREE.TorusGeometry(RING_RADII.RING2_OUTER - 0.2, 0.22, 8, 72),
      trimMat
    );
    ring2OuterTrim.rotation.x = Math.PI / 2;
    ring2OuterTrim.position.y = -0.06;
    this.ring2Group.add(ring2OuterTrim);

    // North Spoke Bridge (Layer 2: top at -0.05)
    const northBridge = new THREE.Mesh(
      new THREE.BoxGeometry(17, 2.3, 30),
      [deckSideMat, deckSideMat, timberMat, deckSideMat, deckSideMat, deckSideMat]
    );
    northBridge.position.set(0, -1.20, -29);
    northBridge.receiveShadow = true;
    this.ring2Group.add(northBridge);

    for (const deck of ELEVATED_DECKS.filter((d) => d.tier === 2)) {
      this.addElevatedDeck(this.ring2Group, deck, deckSideMat, trimMat);
    }

    // Expanded Opera Island Collar (r=19) & Expanded Sydney City CBD Collar (r=20) (Layer 4: top at -0.16)
    const operaCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(19, 19.6, 2.4, 44),
      [sandstoneMat, operaTopMat, underMat]
    );
    operaCollar.position.set(48, -1.36, -2);
    operaCollar.receiveShadow = true;
    this.ring2Group.add(operaCollar);

    const cityCbdCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(20, 20.6, 2.4, 44),
      [deckSideMat, cityTopMat, underMat]
    );
    cityCbdCollar.position.set(0, -1.36, 50);
    cityCbdCollar.receiveShadow = true;
    this.ring2Group.add(cityCbdCollar);

    // Realistic Glass Skyscrapers in Sydney City CBD (placed around outer perimeter + fade when player near!)
    const towerSpec = [
      { x: -17, z: 62, w: 6.5, d: 6.5, h: 24, tint: '#1E3A5F' },
      { x: 17, z: 62, w: 6.8, d: 6.8, h: 28, tint: '#0F172A' },
      { x: -24, z: 54, w: 5.5, d: 5.5, h: 19, tint: '#334155' },
      { x: 24, z: 54, w: 5.8, d: 5.8, h: 21, tint: '#1E293B' },
      { x: 0, z: 68, w: 8.5, d: 5.5, h: 32, tint: '#0F172A' },
    ];
    for (const ts of towerSpec) {
      const facade = createSkyscraperFacadeTexture(maxAniso, ts.tint);
      const tMat = new THREE.MeshStandardMaterial({
        map: facade,
        roughness: 0.22,
        metalness: 0.65,
        transparent: false,
        opacity: 1.0,
      });
      this.fadeCityMaterials.push(tMat);

      const tower = new THREE.Mesh(new THREE.BoxGeometry(ts.w, ts.h, ts.d), tMat);
      tower.position.set(ts.x, ts.h / 2 - 1.2, ts.z);
      tower.castShadow = true;
      this.ring2Group.add(tower);

      const spire = new THREE.Mesh(
        new THREE.CylinderGeometry(0.12, 0.28, 4.5, 6),
        trimMat
      );
      spire.position.set(ts.x, ts.h + 1.0, ts.z);
      this.ring2Group.add(spire);
    }

    // =========================================================================
    // RING 3 (Unlocks at 4+ players): Outer Circular Harbour Loop + 4 Spoke Bridges
    // =========================================================================
    this.ring3Group.position.set(0, -12, 0);
    this.ring3Group.visible = false;
    this.scene.add(this.ring3Group);

    const ring3Geo = createAnnulusGeometry(RING_RADII.RING3_INNER, RING_RADII.RING3_OUTER, 2.3, 84);
    const ring3Mesh = new THREE.Mesh(ring3Geo, [timberMat, deckSideMat]);
    ring3Mesh.position.y = -0.10;
    ring3Mesh.receiveShadow = true;
    this.ring3Group.add(ring3Mesh);

    const ring3Trim = new THREE.Mesh(
      new THREE.TorusGeometry(RING_RADII.RING3_OUTER - 0.2, 0.24, 8, 84),
      trimMat
    );
    ring3Trim.rotation.x = Math.PI / 2;
    ring3Trim.position.y = -0.06;
    this.ring3Group.add(ring3Trim);

    // 4 Cardinal Spoke Bridges connecting Ring 2 <-> Ring 3 (Layer 4: top at -0.15)
    for (const [sx, sz, sw, sd] of [
      [0, -55, 16, 22],
      [0, 55, 16, 22],
      [-55, 0, 22, 16],
      [55, 0, 22, 16],
    ]) {
      const spoke = new THREE.Mesh(
        new THREE.BoxGeometry(sw, 2.2, sd),
        [deckSideMat, deckSideMat, roadMat, deckSideMat, deckSideMat, deckSideMat]
      );
      spoke.position.set(sx, -1.25, sz);
      spoke.receiveShadow = true;
      this.ring3Group.add(spoke);
    }

    // =========================================================================
    // 360° ANIMATED SYDNEY HARBOUR WATER + FERRIES + DISTANT SKYLINE
    // =========================================================================
    const waterGeo = new THREE.PlaneGeometry(780, 780, 72, 72);
    waterGeo.rotateX(-Math.PI / 2);
    const oceanMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      roughness: 0.16,
      metalness: 0.28,
    });
    oceanMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.waterUniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform float uTime;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           float wave1 = sin(position.x * 0.08 + uTime * 1.65) * 0.34;
           float wave2 = cos(position.z * 0.095 + uTime * 1.35) * 0.28;
           float wave3 = sin((position.x + position.z) * 0.045 - uTime * 1.1) * 0.22;
           transformed.y += wave1 + wave2 + wave3;`
        );
    };
    const oceanMesh = new THREE.Mesh(waterGeo, oceanMat);
    oceanMesh.position.set(0, WORLD.WATER_Y, 0);
    oceanMesh.receiveShadow = false;
    this.scene.add(oceanMesh);

    // Distant Harbour Headlands & Animated Sydney Ferries circling the archipelago
    const hullGreen = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.48 });
    const cabinCream = new THREE.MeshStandardMaterial({ color: 0xfef9c3, roughness: 0.55 });
    for (const fr of [
      { radius: 88, angle: 0.4, speed: 0.085 },
      { radius: 98, angle: 2.6, speed: -0.07 },
      { radius: 108, angle: 4.5, speed: 0.06 },
    ]) {
      const boat = new THREE.Group();
      const hull = new THREE.Mesh(new THREE.BoxGeometry(10.5, 1.8, 4.0), hullGreen);
      hull.position.set(0, 0.9, 0);
      boat.add(hull);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(10.1, 0.7, 4.1), trimMat);
      stripe.position.set(0, 1.9, 0);
      boat.add(stripe);
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(6.8, 1.8, 3.1), cabinCream);
      cabin.position.set(0, 3.0, 0);
      boat.add(cabin);
      this.scene.add(boat);
      this.boats.push({
        group: boat,
        orbitRadius: fr.radius,
        angle: fr.angle,
        angularSpeed: fr.speed,
      });
    }
  }

  private addElevatedDeck(
    parent: THREE.Group,
    deck: { x1: number; x2: number; z1: number; z2: number; y: number },
    slabMat: THREE.Material,
    trimMat: THREE.Material
  ): void {
    const pw = deck.x2 - deck.x1;
    const pd = deck.z2 - deck.z1;
    const cx = (deck.x1 + deck.x2) / 2;
    const cz = (deck.z1 + deck.z2) / 2;

    const g = new THREE.Group();
    const slab = new THREE.Mesh(new THREE.BoxGeometry(pw, 0.6, pd), slabMat);
    slab.position.set(0, -0.3, 0);
    slab.castShadow = true;
    slab.receiveShadow = true;
    g.add(slab);

    const border = new THREE.Mesh(new THREE.BoxGeometry(pw + 0.16, 0.14, pd + 0.16), trimMat);
    border.position.set(0, -0.08, 0);
    g.add(border);

    g.position.set(cx, deck.y, cz);
    parent.add(g);
  }

  private createCharacterRig(p: PlayerNetState): CharacterRig {
    const skinDef = SKIN_OPTIONS.find((s) => s.id === p.skin) || SKIN_OPTIONS[0];
    const root = new THREE.Group();
    const bodyPivot = new THREE.Group();
    root.add(bodyPivot);

    const outlineDark = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.68 });
    const shirtMat = new THREE.MeshStandardMaterial({
      color: skinDef.shirtColor,
      roughness: 0.56,
      metalness: 0.1,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: skinDef.accentColor,
      roughness: 0.42,
      metalness: 0.18,
    });
    const hairMat = new THREE.MeshStandardMaterial({
      color: skinDef.hairColor,
      roughness: 0.72,
    });
    const faceMat = new THREE.MeshStandardMaterial({
      color: skinDef.skinTone,
      roughness: 0.54,
      metalness: 0.02,
    });

    const legGeo = new THREE.CapsuleGeometry(0.16, 0.36, 4, 8);
    const shoeGeo = new THREE.BoxGeometry(0.26, 0.14, 0.36);
    const legL = new THREE.Group();
    legL.position.set(-0.24, 0.62, 0);
    const legLMesh = new THREE.Mesh(legGeo, outlineDark);
    legLMesh.position.set(0, -0.3, 0);
    legLMesh.castShadow = true;
    const shoeL = new THREE.Mesh(shoeGeo, accentMat);
    shoeL.position.set(0, -0.54, 0.06);
    legL.add(legLMesh, shoeL);
    bodyPivot.add(legL);

    const legR = new THREE.Group();
    legR.position.set(0.24, 0.62, 0);
    const legRMesh = new THREE.Mesh(legGeo, outlineDark);
    legRMesh.position.set(0, -0.3, 0);
    legRMesh.castShadow = true;
    const shoeR = new THREE.Mesh(shoeGeo, accentMat);
    shoeR.position.set(0, -0.54, 0.06);
    legR.add(legRMesh, shoeR);
    bodyPivot.add(legR);

    const torso = new THREE.Mesh(new THREE.SphereGeometry(0.56, 16, 14), shirtMat);
    torso.position.set(0, 1.05, 0);
    torso.scale.set(
      p.skin === 'champ' || p.skin === 'thunder' ? 1.14 : 1.0,
      1.12,
      p.skin === 'glam' || p.skin === 'queen' ? 1.06 : 0.94
    );
    torso.castShadow = true;
    bodyPivot.add(torso);

    const armGeo = new THREE.CapsuleGeometry(0.13, 0.36, 4, 8);
    const armL = new THREE.Group();
    armL.position.set(-0.62, 1.28, 0);
    const armLMesh = new THREE.Mesh(armGeo, faceMat);
    armLMesh.position.set(0, -0.24, 0);
    armLMesh.castShadow = true;
    armL.add(armLMesh);
    bodyPivot.add(armL);

    const armR = new THREE.Group();
    armR.position.set(0.62, 1.28, 0);
    const armRMesh = new THREE.Mesh(armGeo, faceMat);
    armRMesh.position.set(0, -0.24, 0);
    armRMesh.castShadow = true;
    armR.add(armRMesh);
    bodyPivot.add(armR);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 1.88, 0);
    const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.42, 16, 14), faceMat);
    headMesh.castShadow = true;
    headGroup.add(headMesh);

    const eyeWhiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.28 });
    const eyeGeo = new THREE.SphereGeometry(0.095, 8, 8);
    const pupilGeo = new THREE.SphereGeometry(0.048, 8, 8);
    for (const ex of [-0.15, 0.15]) {
      const ew = new THREE.Mesh(eyeGeo, eyeWhiteMat);
      ew.position.set(ex, 0.06, 0.35);
      headGroup.add(ew);
      const ep = new THREE.Mesh(pupilGeo, outlineDark);
      ep.position.set(ex, 0.06, 0.42);
      headGroup.add(ep);
    }

    const cheekMat = new THREE.MeshStandardMaterial({ color: 0xfb7185, roughness: 0.5 });
    const cheekGeo = new THREE.SphereGeometry(0.12, 8, 8);
    const cheekL = new THREE.Mesh(cheekGeo, cheekMat);
    cheekL.position.set(-0.24, -0.06, 0.3);
    cheekL.visible = false;
    const cheekR = new THREE.Mesh(cheekGeo, cheekMat);
    cheekR.position.set(0.24, -0.06, 0.3);
    cheekR.visible = false;
    headGroup.add(cheekL, cheekR);

    this.applyParodyDetails(p.skin, headGroup, bodyPivot, armR, hairMat, accentMat, outlineDark);
    bodyPivot.add(headGroup);

    const coneGeo = new THREE.ConeGeometry(1.4, 4.2, 16, 1, true);
    coneGeo.rotateX(-Math.PI / 2);
    coneGeo.translate(0, 0, -2.5);
    const aimConeMat = new THREE.MeshBasicMaterial({
      color: 0xa3e635,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const aimCone = new THREE.Mesh(coneGeo, aimConeMat);
    aimCone.position.set(0, 0.85, -0.35);
    aimCone.visible = false;
    bodyPivot.add(aimCone);

    const parachute = new THREE.Group();
    const chuteMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1.3, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5),
      new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.7, side: THREE.DoubleSide })
    );
    chuteMesh.position.set(0, 3.1, 0);
    parachute.add(chuteMesh);
    parachute.visible = false;
    root.add(parachute);

    const starsGroup = new THREE.Group();
    starsGroup.position.set(0, 2.55, 0);
    const starMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
    const starGeo = new THREE.OctahedronGeometry(0.14, 0);
    for (let s = 0; s < 3; s++) {
      const a = (s * Math.PI * 2) / 3;
      const st = new THREE.Mesh(starGeo, starMat);
      st.position.set(Math.cos(a) * 0.65, 0, Math.sin(a) * 0.65);
      starsGroup.add(st);
    }
    starsGroup.visible = false;
    root.add(starsGroup);

    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.85, 16),
      new THREE.MeshBasicMaterial({
        color: 0x0f172a,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      })
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.set(0, 0.03, 0);
    this.scene.add(shadowDisc);

    const youRing = new THREE.Mesh(
      new THREE.RingGeometry(1.05, 1.32, 28),
      new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
      })
    );
    youRing.rotation.x = -Math.PI / 2;
    youRing.position.set(0, 0.06, 0);
    youRing.visible = false;
    root.add(youRing);

    const xrayBeacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.65, 12, 10),
      new THREE.MeshBasicMaterial({
        color: 0xfacc15,
        transparent: true,
        opacity: 0.34,
        depthTest: true,
        depthFunc: THREE.GreaterDepth,
        depthWrite: false,
      })
    );
    xrayBeacon.position.set(0, 1.2, 0);
    xrayBeacon.renderOrder = 950;
    xrayBeacon.visible = false;
    root.add(xrayBeacon);

    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = 340;
    labelCanvas.height = 96;
    const labelCtx = labelCanvas.getContext('2d')!;
    const labelTex = new THREE.CanvasTexture(labelCanvas);
    labelTex.colorSpace = THREE.SRGBColorSpace;
    const labelSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: labelTex,
        transparent: true,
        depthWrite: false,
        depthTest: false,
      })
    );
    labelSprite.scale.set(4.5, 1.28, 1);
    labelSprite.position.set(0, 3.15, 0);
    labelSprite.renderOrder = 999;
    root.add(labelSprite);

    this.scene.add(root);

    return {
      root,
      bodyPivot,
      torso,
      headGroup,
      headMesh,
      faceMat,
      cheekL,
      cheekR,
      legL,
      legR,
      armL,
      armR,
      aimCone,
      aimConeMat,
      parachute,
      starsGroup,
      shadowDisc,
      youRing,
      xrayBeacon,
      labelSprite,
      labelCanvas,
      labelCtx,
      labelTex,
      lastLabelKey: '',
      skin: p.skin,
      rx: p.x,
      ry: p.y,
      rz: p.z,
      ryaw: p.yaw,
      rscale: p.scale,
      squashY: 1,
      squashXZ: 1,
      walkPhase: 0,
      spinX: 0,
      spinZ: 0,
      wasGrounded: p.grounded,
    };
  }

  private applyParodyDetails(
    skin: CharacterSkin,
    headGroup: THREE.Group,
    bodyPivot: THREE.Group,
    armR: THREE.Group,
    hairMat: THREE.MeshStandardMaterial,
    accentMat: THREE.MeshStandardMaterial,
    outlineDark: THREE.MeshStandardMaterial
  ): void {
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      roughness: 0.22,
      metalness: 0.85,
    });
    const silverMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.22,
      metalness: 0.85,
    });

    if (skin === 'glam') {
      const crown = new THREE.Mesh(
        new THREE.SphereGeometry(0.44, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56),
        hairMat
      );
      crown.position.set(0, 0.04, 0);
      headGroup.add(crown);
      const backHair = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.05, 0.26), hairMat);
      backHair.position.set(0, -0.35, -0.26);
      headGroup.add(backHair);
      const shades = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.17, 0.15), outlineDark);
      shades.position.set(0, 0.06, 0.39);
      headGroup.add(shades);
      const bag = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.14), outlineDark);
      bag.position.set(0, -0.5, 0.05);
      armR.add(bag);
    } else if (skin === 'thunder') {
      const hair = new THREE.Mesh(
        new THREE.SphereGeometry(0.45, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.6),
        hairMat
      );
      hair.position.set(0, 0.04, -0.02);
      headGroup.add(hair);
      const backLocks = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.45, 0.25), hairMat);
      backLocks.position.set(0, -0.15, -0.28);
      headGroup.add(backLocks);
      const beard = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.2, 0.16), hairMat);
      beard.position.set(0, -0.2, 0.34);
      headGroup.add(beard);
      const cape = new THREE.Mesh(
        new THREE.BoxGeometry(0.88, 1.15, 0.08),
        new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.65 })
      );
      cape.position.set(0, 0.95, -0.58);
      cape.rotation.x = 0.14;
      bodyPivot.add(cape);
      const hammerHead = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.22, 0.22), silverMat);
      hammerHead.position.set(0, -0.52, 0.18);
      armR.add(hammerHead);
    } else if (skin === 'princess') {
      const hair = new THREE.Mesh(
        new THREE.SphereGeometry(0.45, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.65),
        hairMat
      );
      hair.position.set(0, 0.04, -0.03);
      headGroup.add(hair);
      const bangs = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.14, 0.18), hairMat);
      bangs.position.set(0, 0.24, 0.32);
      headGroup.add(bangs);
      const lips = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.07, 0.08),
        new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35 })
      );
      lips.position.set(0, -0.14, 0.38);
      headGroup.add(lips);
      const mic = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.04, 0.34, 8), silverMat);
      mic.position.set(0, -0.5, 0.15);
      mic.rotation.x = Math.PI / 3;
      armR.add(mic);
    } else if (skin === 'champ') {
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.05, 0.08), outlineDark);
      brow.position.set(0.15, 0.2, 0.38);
      brow.rotation.z = 0.25;
      headGroup.add(brow);
      const chain = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.055, 8, 16), goldMat);
      chain.rotation.x = Math.PI / 2 + 0.35;
      chain.position.set(0, 1.44, 0.15);
      bodyPivot.add(chain);
      const fanny = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.2, 0.24), outlineDark);
      fanny.position.set(0, 0.65, 0.46);
      bodyPivot.add(fanny);
    } else if (skin === 'rocket') {
      const hair = new THREE.Mesh(
        new THREE.SphereGeometry(0.44, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.52),
        hairMat
      );
      hair.position.set(0, 0.07, -0.02);
      headGroup.add(hair);
      const badge = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.38, 8), accentMat);
      badge.position.set(0, 1.15, 0.54);
      bodyPivot.add(badge);
    } else if (skin === 'queen') {
      for (const cx of [-0.26, 0.26, 0]) {
        const curl = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), hairMat);
        curl.position.set(cx, 0.06, -0.22);
        headGroup.add(curl);
      }
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.2, 0.22, 6), goldMat);
      crown.position.set(0, 0.48, 0);
      headGroup.add(crown);
    } else if (skin === 'striker') {
      const hair = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.46), hairMat);
      hair.position.set(0, 0.38, 0.02);
      headGroup.add(hair);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.65, 0.1), accentMat);
      stripe.position.set(0, 1.05, 0.52);
      bodyPivot.add(stripe);
    } else if (skin === 'chill') {
      for (const px of [-0.38, 0.38]) {
        const braid = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.55, 4, 8), hairMat);
        braid.position.set(px, -0.15, -0.08);
        headGroup.add(braid);
      }
      const shades = new THREE.Mesh(
        new THREE.BoxGeometry(0.58, 0.15, 0.14),
        new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.2, metalness: 0.4 })
      );
      shades.position.set(0, 0.06, 0.39);
      headGroup.add(shades);
      const medallion = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.06, 12), goldMat);
      medallion.rotation.x = Math.PI / 2;
      medallion.position.set(0, 1.15, 0.55);
      bodyPivot.add(medallion);
    } else if (skin === 'chef') {
      const hair = new THREE.Mesh(new THREE.DodecahedronGeometry(0.36, 0), hairMat);
      hair.position.set(0, 0.34, 0);
      hair.scale.set(1.15, 0.72, 1.05);
      headGroup.add(hair);
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.1), outlineDark);
      brow.position.set(0, 0.18, 0.39);
      headGroup.add(brow);
      const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.07, 8, 14), accentMat);
      scarf.rotation.x = Math.PI / 2;
      scarf.position.set(0, 1.48, 0);
      bodyPivot.add(scarf);
    } else if (skin === 'diva') {
      const bowL = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), hairMat);
      bowL.position.set(-0.18, 0.46, 0);
      const bowR = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), hairMat);
      bowR.position.set(0.18, 0.46, 0);
      headGroup.add(bowL, bowR);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.18, 0.16), accentMat);
      visor.position.set(0, 0.07, 0.39);
      visor.rotation.z = -0.12;
      headGroup.add(visor);
    }
  }

  private updateLabelSprite(rig: CharacterRig, p: PlayerNetState, isMe: boolean): void {
    const emote = this.emotes.get(p.id);
    const key = `${p.name}|${p.scale.toFixed(1)}|${p.charging ? p.pressure : -1}|${isMe}|${emote?.text || ''}`;
    if (key === rig.lastLabelKey) return;
    rig.lastLabelKey = key;

    const ctx = rig.labelCtx;
    const w = rig.labelCanvas.width;
    const h = rig.labelCanvas.height;
    ctx.clearRect(0, 0, w, h);

    if (emote) {
      ctx.font = '700 22px "Fredoka", sans-serif';
      const tw = ctx.measureText(emote.text).width + 24;
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(w / 2 - tw / 2, 4, tw, 32, 12);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#0F172A';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(emote.text, w / 2, 20);
    }

    const sizeTag = p.scale >= 1.08 ? ` · ${p.scale.toFixed(1)}x` : '';
    const text = isMe ? `${p.name} (YOU)${sizeTag}` : `${p.name}${sizeTag}`;

    ctx.font = p.isNpc
      ? '600 20px "Plus Jakarta Sans", sans-serif'
      : '700 22px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tw = Math.min(w - 16, ctx.measureText(text).width + 24);

    if (!p.isNpc) {
      ctx.fillStyle = isMe ? '#0F172A' : 'rgba(15, 23, 42, 0.84)';
      ctx.beginPath();
      ctx.roundRect(w / 2 - tw / 2, 40, tw, 32, 12);
      ctx.fill();
      ctx.fillStyle = isMe ? '#FACC15' : '#FFFFFF';
      ctx.fillText(text, w / 2, 56);
    } else {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.fillText(text, w / 2, 56);
    }

    if (p.charging && p.pressure > 3) {
      const bw = 136;
      const bx = w / 2 - bw / 2;
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.roundRect(bx - 3, 77, bw + 6, 14, 7);
      ctx.fill();
      ctx.fillStyle =
        p.pressure >= 90 ? '#EF4444' : p.pressure >= 50 ? '#FACC15' : '#84CC16';
      ctx.beginPath();
      ctx.roundRect(bx, 80, (bw * p.pressure) / 100, 8, 4);
      ctx.fill();
    }

    rig.labelTex.needsUpdate = true;
  }

  public addEmote(playerId: string, text: string): void {
    this.emotes.set(playerId, { text, timer: 2.3 });
  }

  public spawnBlast(event: FartBlastEvent): void {
    const p = event.power;
    this.camShakeTime = 0.16 + p * 0.28;
    this.camShakeIntensity = 0.25 + p * 0.95;
    if (p >= 0.78) {
      this.hitstopTimer = 0.045;
    }

    const ringMat = new THREE.MeshBasicMaterial({
      color: event.overcharged ? 0xfacc15 : 0xa3e635,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(event.x, Math.max(0.08, event.y - 0.5), event.z);
    const ringScale = 0.8 * event.casterScale;
    ring.scale.set(ringScale, ringScale, ringScale);
    this.scene.add(ring);
    this.particles.push({
      mesh: ring,
      vx: 0,
      vy: 0,
      vz: 0,
      life: 0.38,
      maxLife: 0.38,
      growRate: 16 * event.casterScale * (0.6 + p * 0.7),
      gravity: 0,
      kind: 'ring',
    });

    const count = Math.round(14 + p * 22);
    const baseAngle = Math.atan2(event.dirX, event.dirZ);
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this.gasGeo, this.gasMats[i % this.gasMats.length]);
      const spread = (Math.random() - 0.5) * 1.15;
      const angle = baseAngle + spread;
      const spd =
        (8 + Math.random() * 18) *
        (0.55 + p * 0.75) *
        (0.85 + event.casterScale * 0.3);
      m.position.set(
        event.x + (Math.random() - 0.5) * 0.6,
        event.y + (Math.random() - 0.5) * 0.5,
        event.z + (Math.random() - 0.5) * 0.6
      );
      const s = (0.5 + Math.random() * 0.75) * event.casterScale;
      m.scale.set(s, s, s);
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        vx: Math.sin(angle) * spd,
        vy: 1.5 + Math.random() * 4.5,
        vz: Math.cos(angle) * spd,
        life: 0.5 + Math.random() * 0.55,
        maxLife: 1.05,
        growRate: 1.8 * event.casterScale,
        gravity: -2.2,
        kind: 'gas',
      });
    }

    this.spawnComicPopup(
      event.x + event.dirX * 1.5,
      event.y + 1.8 * event.casterScale,
      event.z + event.dirZ * 1.5,
      event.comicWord,
      p >= 0.75 ? '#FACC15' : '#BEF264'
    );
  }

  public spawnSplash(event: SplashEvent): void {
    this.camShakeTime = Math.max(this.camShakeTime, 0.22);
    this.camShakeIntensity = Math.max(this.camShakeIntensity, 0.55);

    for (let i = 0; i < 22; i++) {
      const m = new THREE.Mesh(this.waterGeo, this.waterParticleMat);
      const a = Math.random() * Math.PI * 2;
      const horiz = 2 + Math.random() * 6.5;
      m.position.set(event.x, WORLD.WATER_Y + 0.3, event.z);
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        vx: Math.cos(a) * horiz,
        vy: 7 + Math.random() * 9,
        vz: Math.sin(a) * horiz,
        life: 0.75 + Math.random() * 0.4,
        maxLife: 1.15,
        growRate: 0,
        gravity: 24,
        kind: 'water',
      });
    }

    const txt = event.attackerName
      ? `SPLASH! (${event.attackerName} +${event.victimIsNpc ? 60 : 150})`
      : 'SPLASH!';
    this.spawnComicPopup(event.x, WORLD.WATER_Y + 3.5, event.z, txt, '#38BDF8');
  }

  private spawnComicPopup(x: number, y: number, z: number, text: string, color: string): void {
    const c = document.createElement('canvas');
    c.width = 480;
    c.height = 110;
    const ctx = c.getContext('2d')!;
    ctx.font = '700 40px "Fredoka", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 10;
    ctx.lineJoin = 'round';
    ctx.strokeText(text, 240, 55);
    ctx.fillStyle = color;
    ctx.fillText(text, 240, 55);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        depthTest: false,
      })
    );
    sprite.position.set(x, y, z);
    sprite.scale.set(7.6, 1.75, 1);
    sprite.renderOrder = 998;
    this.scene.add(sprite);
    this.popups.push({ sprite, tex, vy: 4.5, life: 1.1, maxLife: 1.1 });
  }

  private handleResize = (): void => {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
    );
  };

  private startLoop(): void {
    const tick = () => {
      if (this.disposed) return;

      const now = performance.now();
      const rawDt = (now - this.lastFrameMs) / 1000;
      this.lastFrameMs = now;
      const dt = Math.min(rawDt, 0.05);

      this.step(dt);
      this.renderer.render(this.scene, this.camera);

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = window.requestAnimationFrame(tick);
      }
    };

    this.frameId = window.requestAnimationFrame(tick);
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private step(dt: number): void {
    this.worldTime += dt;
    this.waterUniforms.uTime.value = this.worldTime;

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
    }
    if (this.camShakeTime > 0) {
      this.camShakeTime = Math.max(0, this.camShakeTime - dt);
    }

    const isTitle = this.getIsTitle();
    if (isTitle && this.onTitleTick) {
      this.onTitleTick(dt);
    }

    // Smoothly raise/lower outer circular rings according to active player tier
    const mapTier: MapTier = isTitle ? 2 : this.getMapTier();
    const targetR2Y = mapTier >= 2 ? 0 : -12;
    const targetR3Y = mapTier >= 3 ? 0 : -12;
    const ringDamp = 1 - Math.exp(-5.5 * dt);
    this.ring2Group.position.y += (targetR2Y - this.ring2Group.position.y) * ringDamp;
    this.ring3Group.position.y += (targetR3Y - this.ring3Group.position.y) * ringDamp;
    this.ring2Group.visible = this.ring2Group.position.y > -11.4;
    this.ring3Group.visible = this.ring3Group.position.y > -11.4;

    // Orbiting Sydney Harbour Ferries around the circular map
    for (const b of this.boats) {
      b.angle += b.angularSpeed * dt;
      const x = Math.cos(b.angle) * b.orbitRadius;
      const z = Math.sin(b.angle) * b.orbitRadius;
      b.group.position.set(
        x,
        WORLD.WATER_Y - 0.15 + Math.sin(this.worldTime * 2.1 + b.angle * 3) * 0.18,
        z
      );
      b.group.rotation.y = -b.angle + (b.angularSpeed >= 0 ? Math.PI / 2 : -Math.PI / 2);
    }

    for (const fl of this.flags) {
      fl.rotation.y = Math.sin(this.worldTime * 6 + fl.position.x) * 0.18;
    }

    for (const [id, em] of this.emotes.entries()) {
      em.timer -= dt;
      if (em.timer <= 0) this.emotes.delete(id);
    }

    const players = this.getPlayers();
    const myId = this.getMyId();
    const seenIds = new Set<string>();

    for (const p of players) {
      seenIds.add(p.id);
      let rig = this.characters.get(p.id);
      if (!rig || rig.skin !== p.skin) {
        if (rig) this.removeCharacterRig(rig);
        rig = this.createCharacterRig(p);
        this.characters.set(p.id, rig);
      }

      if (!p.alive) {
        rig.root.visible = false;
        rig.shadowDisc.visible = false;
        continue;
      }
      rig.root.visible = true;

      const follow = 1 - Math.exp(-20 * dt);
      rig.rx += (p.x - rig.rx) * follow;
      rig.ry += (p.y - rig.ry) * follow;
      rig.rz += (p.z - rig.rz) * follow;

      let yawDiff = p.yaw - rig.ryaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      rig.ryaw += yawDiff * Math.min(1, 16 * dt);

      rig.rscale += (p.scale - rig.rscale) * (1 - Math.exp(-8 * dt));

      if (!rig.wasGrounded && p.grounded) {
        rig.squashY = 0.72;
        rig.squashXZ = 1.24;
      } else if (rig.wasGrounded && !p.grounded && p.vy > 3) {
        rig.squashY = 1.24;
        rig.squashXZ = 0.84;
      }
      rig.wasGrounded = p.grounded;
      rig.squashY += (1 - rig.squashY) * (1 - Math.exp(-12 * dt));
      rig.squashXZ += (1 - rig.squashXZ) * (1 - Math.exp(-12 * dt));

      const chargeRatio = p.charging ? p.pressure / 100 : 0;
      const jitterX = p.charging && p.pressure > 55 ? (Math.random() - 0.5) * chargeRatio * 0.18 : 0;
      const jitterZ = p.charging && p.pressure > 55 ? (Math.random() - 0.5) * chargeRatio * 0.18 : 0;

      rig.root.position.set(rig.rx + jitterX, rig.ry, rig.rz + jitterZ);
      rig.root.scale.setScalar(rig.rscale);

      rig.bodyPivot.rotation.y = rig.ryaw;
      rig.bodyPivot.scale.set(
        rig.squashXZ * (1 + chargeRatio * 0.34),
        rig.squashY * (1 - chargeRatio * 0.12),
        rig.squashXZ * (1 + chargeRatio * 0.34)
      );

      if (p.stunTimer > 0 && !p.grounded) {
        rig.spinX += dt * 11;
        rig.spinZ += dt * 7;
      } else {
        rig.spinX *= Math.exp(-14 * dt);
        rig.spinZ *= Math.exp(-14 * dt);
      }
      rig.bodyPivot.rotation.x = rig.spinX + (p.charging ? 0.25 * chargeRatio : 0);
      rig.bodyPivot.rotation.z = rig.spinZ;

      const horizSpeed = Math.hypot(p.vx, p.vz);
      if (p.grounded && horizSpeed > 0.8) {
        rig.walkPhase += horizSpeed * dt * 1.45;
      }
      const swing = p.stunTimer > 0
        ? Math.sin(this.worldTime * 26) * 1.1
        : p.grounded && horizSpeed > 0.8
          ? Math.sin(rig.walkPhase) * 0.72
          : 0;
      rig.legL.rotation.x = swing;
      rig.legR.rotation.x = -swing;

      if (p.noseHoldTimer > 0) {
        rig.armR.rotation.x = -2.2;
        rig.armR.rotation.z = 0.45;
        rig.armL.rotation.x = Math.sin(this.worldTime * 14) * 0.6;
      } else if (p.charging) {
        rig.armL.rotation.x = 0.7;
        rig.armR.rotation.x = 0.7;
        rig.armL.rotation.z = -0.25;
        rig.armR.rotation.z = 0.25;
      } else {
        rig.armL.rotation.x = -swing * 0.8;
        rig.armR.rotation.x = swing * 0.8;
        rig.armL.rotation.z = 0;
        rig.armR.rotation.z = 0;
      }

      const skinDef = SKIN_OPTIONS.find((s) => s.id === p.skin) || SKIN_OPTIONS[0];
      if (p.charging && p.pressure > 15) {
        if (p.pressure > 85) rig.faceMat.color.setHex(0xe879f9);
        else if (p.pressure > 50) rig.faceMat.color.setHex(0xf87171);
        else rig.faceMat.color.setHex(0xfb923c);
        rig.cheekL.visible = true;
        rig.cheekR.visible = true;
        const cs = 0.7 + chargeRatio * 1.1;
        rig.cheekL.scale.setScalar(cs);
        rig.cheekR.scale.setScalar(cs);
      } else {
        rig.faceMat.color.set(skinDef.skinTone);
        rig.cheekL.visible = false;
        rig.cheekR.visible = false;
      }

      if (p.charging && p.pressure > 4) {
        rig.aimCone.visible = true;
        const coneScale = 0.65 + chargeRatio * 1.45;
        rig.aimCone.scale.set(coneScale, coneScale, coneScale);
        rig.aimConeMat.color.setHex(p.pressure >= 88 ? 0xfacc15 : 0xa3e635);
        rig.aimConeMat.opacity = 0.25 + chargeRatio * 0.35;
      } else {
        rig.aimCone.visible = false;
      }

      rig.parachute.visible = !p.grounded && p.y > 2.6 && p.vy < -1.5 && p.stunTimer <= 0;
      rig.starsGroup.visible = p.stunTimer > 0;
      if (rig.starsGroup.visible) {
        rig.starsGroup.rotation.y += dt * 7;
      }

      const isMe = p.id === myId;
      rig.youRing.visible = isMe;
      rig.xrayBeacon.visible = isMe;

      const overFloor = isOnMainConnectedFloor(rig.rx, rig.rz, mapTier);
      rig.shadowDisc.visible = overFloor && rig.ry >= -0.2;
      if (rig.shadowDisc.visible) {
        const sScale = rig.rscale * Math.max(0.35, 1 - rig.ry * 0.08);
        rig.shadowDisc.position.set(rig.rx, 0.04, rig.rz);
        rig.shadowDisc.scale.setScalar(sScale);
      }

      this.updateLabelSprite(rig, p, isMe);
    }

    for (const [id, rig] of this.characters.entries()) {
      if (!seenIds.has(id)) {
        this.removeCharacterRig(rig);
        this.characters.delete(id);
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.scene.remove(pt.mesh);
        if (pt.kind === 'ring') {
          (pt.mesh.material as THREE.Material).dispose();
        }
        this.particles.splice(i, 1);
        continue;
      }
      if (pt.kind === 'ring') {
        const cur = pt.mesh.scale.x + pt.growRate * dt;
        pt.mesh.scale.set(cur, cur, cur);
        (pt.mesh.material as THREE.MeshBasicMaterial).opacity =
          0.85 * (pt.life / pt.maxLife);
      } else {
        pt.vy -= pt.gravity * dt;
        pt.mesh.position.x += pt.vx * dt;
        pt.mesh.position.y += pt.vy * dt;
        pt.mesh.position.z += pt.vz * dt;
        if (pt.kind === 'gas') {
          pt.vx *= Math.exp(-2.8 * dt);
          pt.vz *= Math.exp(-2.8 * dt);
          const s = pt.mesh.scale.x + pt.growRate * dt;
          pt.mesh.scale.setScalar(s);
        }
      }
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      pop.life -= dt;
      if (pop.life <= 0) {
        this.scene.remove(pop.sprite);
        pop.tex.dispose();
        (pop.sprite.material as THREE.Material).dispose();
        this.popups.splice(i, 1);
        continue;
      }
      pop.sprite.position.y += pop.vy * dt;
      pop.vy *= Math.exp(-3 * dt);
      (pop.sprite.material as THREE.SpriteMaterial).opacity = Math.min(1, pop.life / 0.3);
    }

    // Camera framing + Auto-fade foreground bridge arches & city skyscrapers so characters are NEVER hidden
    if (isTitle) {
      const orbitA = this.worldTime * 0.16;
      _camGoal.set(Math.sin(orbitA) * 62, 34 + Math.cos(orbitA * 1.2) * 4, 62 * Math.cos(orbitA));
      _camTarget.set(0, 2, 8);
      for (const sm of this.fadeBridgeMaterials) {
        sm.opacity = 1.0;
        if (sm.transparent) {
          sm.transparent = false;
          sm.depthWrite = true;
          sm.needsUpdate = true;
        }
      }
      for (const cm of this.fadeCityMaterials) {
        cm.opacity = 1.0;
        if (cm.transparent) {
          cm.transparent = false;
          cm.depthWrite = true;
          cm.needsUpdate = true;
        }
      }
    } else {
      const me = players.find((pl) => pl.id === myId);
      const rig = myId ? this.characters.get(myId) : undefined;
      const px = rig ? rig.rx : me ? me.x : 0;
      const py = rig ? rig.ry : me ? me.y : 0;
      const pz = rig ? rig.rz : me ? me.z : 0;
      const pScale = rig ? rig.rscale : 1;

      const zoom = 1 + (pScale - 1) * 0.42;
      _camGoal.set(px * 0.94, 21.5 * zoom + Math.max(0, py * 0.35), pz + 23.5 * zoom);
      _camTarget.set(px * 0.97, Math.max(0, py * 0.45) + 1.8 * pScale, pz - 2.0);

      const nearBridgeStructure = (px < -10 && pz > -2) || (Math.abs(px) < 15 && pz > 12 && pz < 46);
      const targetBridgeOp = nearBridgeStructure ? 0.24 : 1.0;
      for (const sm of this.fadeBridgeMaterials) {
        sm.opacity += (targetBridgeOp - sm.opacity) * Math.min(1, 10 * dt);
        if (targetBridgeOp === 1.0 && sm.opacity > 0.985) sm.opacity = 1.0;
        const shouldBeTrans = sm.opacity < 0.99;
        if (sm.transparent !== shouldBeTrans) {
          sm.transparent = shouldBeTrans;
          sm.depthWrite = !shouldBeTrans;
          sm.needsUpdate = true;
        }
      }

      const nearCityTowers = pz > 42 && Math.abs(px) < 28;
      const targetCityOp = nearCityTowers ? 0.28 : 1.0;
      for (const cm of this.fadeCityMaterials) {
        cm.opacity += (targetCityOp - cm.opacity) * Math.min(1, 10 * dt);
        if (targetCityOp === 1.0 && cm.opacity > 0.985) cm.opacity = 1.0;
        const shouldBeTrans = cm.opacity < 0.99;
        if (cm.transparent !== shouldBeTrans) {
          cm.transparent = shouldBeTrans;
          cm.depthWrite = !shouldBeTrans;
          cm.needsUpdate = true;
        }
      }
    }

    const camDamp = 1 - Math.exp(-7 * dt);
    this.camera.position.lerp(_camGoal, camDamp);

    if (this.camShakeTime > 0) {
      const m = this.camShakeIntensity * (this.camShakeTime / 0.35);
      _vec3.set(
        (Math.random() - 0.5) * m,
        (Math.random() - 0.5) * m,
        (Math.random() - 0.5) * m
      );
      this.camera.position.add(_vec3);
    }

    this.camera.lookAt(_camTarget);
  }

  private removeCharacterRig(rig: CharacterRig): void {
    this.scene.remove(rig.root);
    this.scene.remove(rig.shadowDisc);
    rig.labelTex.dispose();
    rig.labelSprite.material.dispose();
    rig.aimCone.geometry.dispose();
    rig.aimConeMat.dispose();
    rig.faceMat.dispose();
  }

  public dispose(): void {
    this.disposed = true;
    window.cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    window.removeEventListener('resize', this.handleResize);

    for (const rig of this.characters.values()) {
      this.removeCharacterRig(rig);
    }
    this.characters.clear();

    for (const pop of this.popups) {
      pop.tex.dispose();
      pop.sprite.material.dispose();
    }
    this.popups = [];

    this.gasGeo.dispose();
    this.waterGeo.dispose();
    this.ringGeo.dispose();
    this.gasMats.forEach((m) => m.dispose());
    this.waterParticleMat.dispose();

    this.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((m) => m.dispose());
        } else {
          mesh.material?.dispose();
        }
      }
    });

    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
