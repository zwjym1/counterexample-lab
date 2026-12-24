import * as THREE from 'three';
import type {
  Assignment,
  CounterexampleEvalResult,
  DomainValue,
  LabVerdict,
  PresetPayload,
} from '../types/counterexample';
import {
  createBoardSurfaceTexture,
  createFaceTexture,
  createNamePlateTexture,
  createWoodTexture,
  paintNamePlate,
  paintTokenFace,
  paintValuePlate,
  type FaceMood,
} from './BoardTextures';
import type { LogicThemeController, ThemeFrame } from './LogicThemeController';
import {
  BOARD,
  buildScenarioLayout,
  listScheduleMembers,
  memberColorMap,
  type ScenarioLayout,
  type SceneKind,
  type MemberVisual,
} from './scenarioConfig';

export interface BoardCallbacks {
  onChipLand?: () => void;
  onCardSlam?: () => void;
}

interface Owned {
  dispose: () => void;
}

interface PawnEntity {
  group: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  headMat: THREE.MeshStandardMaterial;
  faceMat: THREE.MeshBasicMaterial;
  faceMesh: THREE.Mesh;
  ringMat: THREE.MeshStandardMaterial;
  baseColor: THREE.Color;
  sweat: THREE.Mesh[];
  name: string;
  nameTexture: THREE.CanvasTexture;
  nameCanvas: HTMLCanvasElement;
  nameAccent: string;
  basePos: THREE.Vector3;
  mood: FaceMood;
  phase: number;
  blueprintMood: boolean;
  impactAt: number;
}

interface ChipEntity {
  group: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  labelMat: THREE.MeshBasicMaterial;
  labelMesh: THREE.Mesh;
  mode: 'hidden' | 'flying' | 'spring' | 'fade';
  pos: THREE.Vector3;
  hit: THREE.Vector3;
  recipient?: PawnEntity;
  start: THREE.Vector3;
  target: THREE.Vector3;
  delay: number;
  elapsed: number;
  duration: number;
  spin: number;
  spinSpeed: number;
  currentScale: number;
  landed: boolean;
  shape: 'disc' | 'block';
}

interface PlaqueEntity {
  group: THREE.Group;
  mat: THREE.MeshBasicMaterial;
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  label: string;
  value: string;
  tone: 'normal' | 'danger' | 'good' | 'gold';
  blueprint: boolean;
}

interface ChipSpec {
  recipient?: PawnEntity;
  colorHex: number;
  colorCss: string;
  ringCss: string;
  target: { x: number; y: number; z: number };
  tokenTexture: THREE.CanvasTexture;
}

interface Rig {
  signature: string;
  kind: SceneKind;
  layout: ScenarioLayout;
  group: THREE.Group;
  pawns: PawnEntity[];
  chips: ChipEntity[];
  plaques: PlaqueEntity[];
  owned: Owned[];
  tabletopTexture: THREE.CanvasTexture;
  blueprintTexture: THREE.CanvasTexture;
  brandnewRuleCount: number;
}

function disposeObject3D(root: THREE.Object3D): void {
  const resources = new Set<Owned>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) resources.add(mesh.geometry);
    const material = mesh.material;
    if (Array.isArray(material)) material.forEach((mat) => resources.add(mat));
    else if (material) resources.add(material);
  });
  for (const resource of resources) resource.dispose();
}

function makeRoundedBoardGeometry(width: number, depth: number, height: number, radius: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  const w = width / 2;
  const d = depth / 2;
  shape.moveTo(-w + radius, -d);
  shape.lineTo(w - radius, -d);
  shape.quadraticCurveTo(w, -d, w, -d + radius);
  shape.lineTo(w, d - radius);
  shape.quadraticCurveTo(w, d, w - radius, d);
  shape.lineTo(-w + radius, d);
  shape.quadraticCurveTo(-w, d, -w, d - radius);
  shape.lineTo(-w, -d + radius);
  shape.quadraticCurveTo(-w, -d, -w + radius, -d);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: height - 0.08,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.04,
    bevelSegments: 3,
    curveSegments: 12,
  });
  geometry.rotateX(-Math.PI / 2);
  geometry.computeBoundingBox();
  if (geometry.boundingBox) {
    geometry.translate(0, -geometry.boundingBox.min.y, 0);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function makeGradientTexture(
  from: string,
  to: string,
  horizontal = false,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = horizontal
    ? ctx.createLinearGradient(0, 0, 128, 0)
    : ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, from);
  grad.addColorStop(0.5, to);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 256);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class TribunalBoard3D {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  private readonly container: HTMLElement;
  private readonly theme: LogicThemeController;
  private readonly callbacks: BoardCallbacks;

  private lastFrameTime = typeof performance !== 'undefined' ? performance.now() : 0;
  private rafId = 0;
  private elapsed = 0;
  private readonly updatables = new Set<(dt: number, elapsed: number) => void>();
  private themeFrame: ThemeFrame = { mode: 'tabletop', blend: 0, scanProgress: -1 };
  private lastBlueprintFlag = false;

  private readonly boardGroup = new THREE.Group();
  private boardTopLocal = 0.46;
  private readonly surfaceMat: THREE.MeshBasicMaterial;
  private readonly blueprintOverlayMat: THREE.MeshBasicMaterial;
  private readonly rimMat: THREE.MeshStandardMaterial;
  private readonly tableMat: THREE.MeshStandardMaterial;
  private readonly shared: Owned[] = [];
  private readonly woodTexture: THREE.CanvasTexture;
  private readonly faceTextures: Record<FaceMood, THREE.CanvasTexture>;

  private readonly hemi: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly warmLight: THREE.PointLight;
  private readonly coolLight: THREE.PointLight;
  private readonly conflictLight: THREE.PointLight;

  private readonly gridHelper: THREE.GridHelper;
  private readonly blueprintOutline: THREE.LineSegments;
  private readonly holoRingA: THREE.Mesh;
  private readonly holoRingB: THREE.Mesh;
  private readonly scanPlane: THREE.Mesh;
  private readonly scanRing: THREE.Mesh;
  private readonly scanTexture: THREE.CanvasTexture;

  private rig: Rig | null = null;
  private currentPreset: PresetPayload | null = null;
  private currentKind: SceneKind | null = null;

  private conflictActive = false;
  private dealStarted = 0;
  private readonly bubble = document.createElement('div');
  private readonly speech = document.createElement('span');
  private readonly anchor = new THREE.Vector3();
  private speaker?: PawnEntity;
  private speakAt = 0;
  private shakeTime = 0;
  private shakeDuration = 0.5;
  private shakeMagnitude = 0.16;
  private readonly baseCameraPos = new THREE.Vector3();
  private readonly cameraTarget = new THREE.Vector3(0.38, 1.18, -0.12);
  private readonly camOffset = new THREE.Vector3(0.12, 8.1, 11.4);
  private resizeObserver: ResizeObserver | null = null;

  constructor(container: HTMLElement, theme: LogicThemeController, callbacks: BoardCallbacks = {}) {
    this.container = container;
    this.theme = theme;
    this.callbacks = callbacks;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.classList.add('tribunal-canvas');
    this.renderer.domElement.setAttribute('aria-label', '3D 桌游审判沙盘');
    container.appendChild(this.renderer.domElement);
    this.bubble.className = 'pawn-bubble';
    this.bubble.hidden = true;
    this.bubble.style.cssText = `position:absolute;left:0;top:0;z-index:1;pointer-events:none;
      width:max-content;padding:6px 12px;border:2px solid currentColor;border-radius:16px;
      background:#fff7df;box-shadow:0 4px 10px #30180740;font-size:clamp(12px,1.15vw,16px);
      line-height:20px;font-weight:800;white-space:nowrap`;
    const tail = document.createElement('i');
    tail.style.cssText = `position:absolute;bottom:-7px;left:50%;width:12px;height:12px;
      background:inherit;border:solid currentColor;border-width:0 2px 2px 0;transform:translateX(-50%) rotate(45deg)`;
    this.bubble.append(this.speech, tail);
    container.appendChild(this.bubble);

    this.scene.background = new THREE.Color(0x1b100a);
    this.scene.fog = new THREE.Fog(0x1b100a, 22, 42);

    this.camera = new THREE.PerspectiveCamera(33, 16 / 9, 0.1, 120);
    this.camera.position.copy(this.cameraTarget).add(this.camOffset);
    this.camera.lookAt(this.cameraTarget);

    const maxAnisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.woodTexture = createWoodTexture(maxAnisotropy);
    this.faceTextures = {
      calm: createFaceTexture('calm'),
      sweat: createFaceTexture('sweat'),
      smile: createFaceTexture('smile'),
    };
    // 先上传三种表情，避免首次切换表情改变常驻贴图数。
    for (const texture of Object.values(this.faceTextures)) this.renderer.initTexture(texture);
    this.shared.push(
      { dispose: () => this.woodTexture.dispose() },
      { dispose: () => this.faceTextures.calm.dispose() },
      { dispose: () => this.faceTextures.sweat.dispose() },
      { dispose: () => this.faceTextures.smile.dispose() },
    );

    // 胡桃木工作台
    const tableGeo = new THREE.PlaneGeometry(80, 80);
    this.tableMat = new THREE.MeshStandardMaterial({
      map: this.woodTexture,
      color: 0xffffff,
      roughness: 0.62,
      metalness: 0.04,
    });
    const table = new THREE.Mesh(tableGeo, this.tableMat);
    table.rotation.x = -Math.PI / 2;
    table.position.y = 0;
    table.receiveShadow = true;
    this.scene.add(table);
    this.shared.push({ dispose: () => tableGeo.dispose() }, { dispose: () => this.tableMat.dispose() });

    // 灯光
    this.hemi = new THREE.HemisphereLight(0xffe9cc, 0x321c10, 0.72);
    this.scene.add(this.hemi);
    this.keyLight = new THREE.DirectionalLight(0xffd9ad, 2.35);
    this.keyLight.position.set(-5.5, 10.5, 7.5);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 30;
    this.keyLight.shadow.camera.left = -8;
    this.keyLight.shadow.camera.right = 8;
    this.keyLight.shadow.camera.top = 8;
    this.keyLight.shadow.camera.bottom = -8;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.02;
    this.scene.add(this.keyLight);
    this.warmLight = new THREE.PointLight(0xffb36b, 28, 20, 2);
    this.warmLight.position.set(-5.2, 3.4, 4.8);
    this.scene.add(this.warmLight);
    this.coolLight = new THREE.PointLight(0x86bcff, 16, 18, 2);
    this.coolLight.position.set(5.6, 4.2, 3.4);
    this.scene.add(this.coolLight);
    this.conflictLight = new THREE.PointLight(0xff3d2f, 0, 18, 2);
    this.conflictLight.position.set(0.4, 4.2, 3.2);
    this.scene.add(this.conflictLight);

    // 立体棋盘
    this.boardGroup.position.set(BOARD.centerX, 0, BOARD.centerZ);
    this.scene.add(this.boardGroup);
    const boardGeo = makeRoundedBoardGeometry(BOARD.width + 0.2, BOARD.depth + 0.2, BOARD.thickness, 0.32);
    boardGeo.computeBoundingBox();
    this.boardTopLocal = boardGeo.boundingBox ? boardGeo.boundingBox.max.y : BOARD.topY;
    this.rimMat = new THREE.MeshStandardMaterial({
      map: this.woodTexture,
      color: 0xd9b489,
      roughness: 0.52,
      metalness: 0.12,
      emissive: new THREE.Color(0x000000),
    });
    const boardMesh = new THREE.Mesh(boardGeo, this.rimMat);
    boardMesh.castShadow = true;
    boardMesh.receiveShadow = true;
    this.boardGroup.add(boardMesh);
    this.shared.push({ dispose: () => boardGeo.dispose() }, { dispose: () => this.rimMat.dispose() });

    // 近景木框压条：增强物理厚度感
    const trimGeo = makeRoundedBoardGeometry(BOARD.width + 0.44, BOARD.depth + 0.44, 0.17, 0.4);
    const trimMat = new THREE.MeshStandardMaterial({
      map: this.woodTexture,
      color: 0x7d5634,
      roughness: 0.58,
      metalness: 0.08,
    });
    const trim = new THREE.Mesh(trimGeo, trimMat);
    trim.position.y = -0.02;
    trim.castShadow = true;
    trim.receiveShadow = true;
    this.boardGroup.add(trim);
    this.shared.push({ dispose: () => trimGeo.dispose() }, { dispose: () => trimMat.dispose() });

    const surfaceGeo = new THREE.PlaneGeometry(BOARD.width, BOARD.depth);
    this.surfaceMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const surface = new THREE.Mesh(surfaceGeo, this.surfaceMat);
    surface.rotation.x = -Math.PI / 2;
    surface.position.y = this.boardTopLocal + 0.006;
    this.boardGroup.add(surface);
    this.shared.push({ dispose: () => surfaceGeo.dispose() }, { dispose: () => this.surfaceMat.dispose() });

    this.blueprintOverlayMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const overlayGeo = new THREE.PlaneGeometry(BOARD.width, BOARD.depth);
    const overlay = new THREE.Mesh(overlayGeo, this.blueprintOverlayMat);
    overlay.rotation.x = -Math.PI / 2;
    overlay.position.y = this.boardTopLocal + 0.012;
    overlay.renderOrder = 3;
    this.boardGroup.add(overlay);
    this.shared.push({ dispose: () => overlayGeo.dispose() }, { dispose: () => this.blueprintOverlayMat.dispose() });

    // 蓝图：网格、轮廓线、光环、扫描波
    this.gridHelper = new THREE.GridHelper(36, 36, 0xffb347, 0x3c6f96);
    this.gridHelper.position.y = 0.035;
    const gridMat = this.gridHelper.material as THREE.LineBasicMaterial;
    gridMat.transparent = true;
    gridMat.opacity = 0;
    gridMat.depthWrite = false;
    this.gridHelper.visible = false;
    this.scene.add(this.gridHelper);
    this.shared.push(this.gridHelper, this.keyLight.shadow);

    const edges = new THREE.EdgesGeometry(boardGeo, 28);
    const edgeMat = new THREE.LineBasicMaterial({
      color: 0xffc46b,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.blueprintOutline = new THREE.LineSegments(edges, edgeMat);
    this.blueprintOutline.position.y = 0.02;
    this.blueprintOutline.visible = false;
    this.boardGroup.add(this.blueprintOutline);
    this.shared.push({ dispose: () => edges.dispose() }, { dispose: () => edgeMat.dispose() });

    const ringGeo = new THREE.TorusGeometry(5.4, 0.035, 8, 120);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffb347,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.holoRingA = new THREE.Mesh(ringGeo, ringMat);
    this.holoRingA.rotation.x = -Math.PI / 2;
    this.holoRingA.position.set(BOARD.centerX, 0.09, BOARD.centerZ);
    this.holoRingA.visible = false;
    this.scene.add(this.holoRingA);

    const ringGeoB = new THREE.TorusGeometry(6.3, 0.02, 6, 120);
    const ringMatB = new THREE.MeshBasicMaterial({
      color: 0x6fc8ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.holoRingB = new THREE.Mesh(ringGeoB, ringMatB);
    this.holoRingB.rotation.x = -Math.PI / 2;
    this.holoRingB.position.set(BOARD.centerX, 0.07, BOARD.centerZ);
    this.holoRingB.visible = false;
    this.scene.add(this.holoRingB);
    this.shared.push(
      { dispose: () => ringGeo.dispose() },
      { dispose: () => ringMat.dispose() },
      { dispose: () => ringGeoB.dispose() },
      { dispose: () => ringMatB.dispose() },
    );

    this.scanTexture = makeGradientTexture('rgba(255,205,120,0)', 'rgba(255,196,107,0.95)');
    const scanGeo = new THREE.PlaneGeometry(5.4, 9.5);
    const scanMat = new THREE.MeshBasicMaterial({
      map: this.scanTexture,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.scanPlane = new THREE.Mesh(scanGeo, scanMat);
    this.scanPlane.rotation.y = Math.PI / 2;
    this.scanPlane.rotation.z = 0.12;
    this.scanPlane.position.set(0, 2.6, 0.4);
    this.scanPlane.visible = false;
    this.scanPlane.renderOrder = 20;
    this.scene.add(this.scanPlane);

    const scanRingGeo = new THREE.PlaneGeometry(2.4, 2.4);
    const scanRingMat = new THREE.MeshBasicMaterial({
      map: this.scanTexture,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.scanRing = new THREE.Mesh(scanRingGeo, scanRingMat);
    this.scanRing.rotation.x = -Math.PI / 2;
    this.scanRing.position.y = this.boardTopLocal + 0.05;
    this.scanRing.visible = false;
    this.scene.add(this.scanRing);
    this.shared.push(
      { dispose: () => this.scanTexture.dispose() },
      { dispose: () => scanGeo.dispose() },
      { dispose: () => scanMat.dispose() },
      { dispose: () => scanRingGeo.dispose() },
      { dispose: () => scanRingMat.dispose() },
    );

    // 桌上的小道具：法槌与印章（实体感）
    this.addTableProps();

    this.handleResize();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.loop = this.loop.bind(this);
    this.rafId = requestAnimationFrame(this.loop);
  }

  private addTableProps(): void {
    const gavelGroup = new THREE.Group();
    const gavelMat = new THREE.MeshStandardMaterial({ color: 0x5d3a22, roughness: 0.45, metalness: 0.08 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xc59a4c, roughness: 0.32, metalness: 0.72 });
    const headGeo = new THREE.CylinderGeometry(0.3, 0.3, 1.1, 24);
    const head = new THREE.Mesh(headGeo, gavelMat);
    head.rotation.z = Math.PI / 2;
    head.position.y = 0.3;
    head.castShadow = true;
    const handleGeo = new THREE.CylinderGeometry(0.085, 0.11, 1.55, 16);
    const handle = new THREE.Mesh(handleGeo, gavelMat);
    handle.rotation.z = Math.PI / 2.2;
    handle.position.set(0.9, 0.22, -0.15);
    handle.castShadow = true;
    const bandGeo = new THREE.TorusGeometry(0.31, 0.045, 8, 28);
    const bandA = new THREE.Mesh(bandGeo, brassMat);
    bandA.rotation.y = Math.PI / 2;
    bandA.position.set(-0.36, 0.3, 0);
    const bandB = bandA.clone();
    bandB.position.x = 0.36;
    gavelGroup.add(head, handle, bandA, bandB);
    gavelGroup.position.set(-7.1, 0, 2.55);
    gavelGroup.rotation.y = 0.55;
    this.scene.add(gavelGroup);

    const sealGroup = new THREE.Group();
    const sealBase = new THREE.Mesh(
      new THREE.CylinderGeometry(0.46, 0.5, 0.16, 28),
      new THREE.MeshStandardMaterial({ color: 0x3f2a19, roughness: 0.55, metalness: 0.1 }),
    );
    sealBase.position.y = 0.08;
    sealBase.castShadow = true;
    const wax = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.38, 0.14, 28),
      new THREE.MeshStandardMaterial({ color: 0xa72e25, roughness: 0.4, metalness: 0.15, emissive: 0x2a0604 }),
    );
    wax.position.y = 0.2;
    wax.castShadow = true;
    const sealKnob = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 20, 16),
      brassMat,
    );
    sealKnob.position.y = 0.42;
    sealKnob.castShadow = true;
    sealGroup.add(sealBase, wax, sealKnob);
    sealGroup.position.set(3.9, 0, 3.55);
    this.scene.add(sealGroup);

    this.shared.push(
      { dispose: () => headGeo.dispose() },
      { dispose: () => handleGeo.dispose() },
      { dispose: () => bandGeo.dispose() },
      { dispose: () => gavelMat.dispose() },
      { dispose: () => brassMat.dispose() },
      { dispose: () => sealBase.geometry.dispose() },
      { dispose: () => (sealBase.material as THREE.Material).dispose() },
      { dispose: () => wax.geometry.dispose() },
      { dispose: () => (wax.material as THREE.Material).dispose() },
      { dispose: () => sealKnob.geometry.dispose() },
    );
  }

  registerUpdatable(fn: (dt: number, elapsed: number) => void): void {
    this.updatables.add(fn);
  }

  getCanvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  getBubbleAnchor(): { x: number; y: number; name: string } | null {
    const pawn = this.rig?.pawns.find((item) => item.mood === 'sweat');
    if (!pawn) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.camera.updateMatrixWorld();
    const point = pawn.group.localToWorld(this.anchor.set(0, 1.35, 0)).project(this.camera);
    return {
      x: rect.left + (point.x + 1) * rect.width / 2,
      y: rect.top + (1 - point.y) * rect.height / 2,
      name: pawn.name,
    };
  }

  getCamera(): THREE.PerspectiveCamera {
    return this.camera;
  }

  getRendererStats(): { geometries: number; textures: number; programs: number } {
    const memory = this.renderer.info.memory;
    const programs = this.renderer.info.programs?.length ?? 0;
    return { geometries: memory.geometries, textures: memory.textures, programs };
  }

  getChipDebug(): Array<{
    mode: string;
    visible: boolean;
    pos: [number, number, number];
    target: [number, number, number];
    elapsed: number;
    endTime: number;
    scale: number;
  }> {
    if (!this.rig) return [];
    return this.rig.chips.map((chip) => ({
      mode: chip.mode,
      visible: chip.group.visible,
      pos: [chip.pos.x, chip.pos.y, chip.pos.z],
      target: [chip.target.x, chip.target.y, chip.target.z],
      elapsed: chip.elapsed,
      endTime: chip.delay + chip.duration,
      scale: chip.currentScale,
    }));
  }

  getRigDebug() {
    return {
      wireframe: this.rimMat.wireframe, blend: this.theme.currentBlend,
      rigKind: this.rig?.kind ?? null,
      pawns: this.rig?.pawns.length ?? 0,
      chips: this.rig?.chips.length ?? 0,
      elapsed: this.elapsed,
    };
  }

  setPresetScene(preset: PresetPayload, kind: SceneKind): void {
    const layout = buildScenarioLayout(preset, kind);
    const members = listScheduleMembers(preset);
    const signature = JSON.stringify({
      kind,
      layout,
      members,
      vars: preset.variables.map((v) => v.varId),
    });
    if (this.rig && this.rig.signature === signature) {
      this.currentPreset = preset;
      this.currentKind = kind;
      return;
    }
    this.disposeRig();
    this.currentPreset = preset;
    this.currentKind = kind;
    this.rig = this.buildRig(preset, kind, layout, signature);
    this.setWireframe(this.theme.isBlueprint);
    this.applyTheme(this.themeFrame);
  }

  private disposeRig(): void {
    this.bubble.hidden = true;
    this.speaker = undefined;
    if (!this.rig) return;
    for (const pawn of this.rig.pawns) {
      try {
        pawn.nameTexture.dispose();
      } catch {
        // 忽略
      }
    }
    this.boardGroup.remove(this.rig.group);
    // 棋子的网格资源由遍历回收，其他网格由 rig.owned 统一回收。
    for (const pawn of this.rig.pawns) disposeObject3D(pawn.group);
    this.surfaceMat.map = null;
    this.blueprintOverlayMat.map = null;
    for (const item of this.rig.owned) {
      try {
        item.dispose();
      } catch {
        // 忽略重复释放
      }
    }
    try {
      this.rig.tabletopTexture.dispose();
      this.rig.blueprintTexture.dispose();
    } catch {
      // 忽略
    }
    this.rig = null;
  }

  private buildRig(
    preset: PresetPayload,
    kind: SceneKind,
    layout: ScenarioLayout,
    signature: string,
  ): Rig {
    const owned: Owned[] = [];
    const group = new THREE.Group();
    group.position.y = this.boardTopLocal;
    this.boardGroup.add(group);
    const anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const tabletopTexture = createBoardSurfaceTexture(layout, preset.variables, false, anisotropy);
    const blueprintTexture = createBoardSurfaceTexture(layout, preset.variables, true, anisotropy);
    this.surfaceMat.map = tabletopTexture;
    this.surfaceMat.needsUpdate = true;
    this.blueprintOverlayMat.map = blueprintTexture;
    this.blueprintOverlayMat.needsUpdate = true;

    const rig: Rig = {
      signature,
      kind,
      layout,
      group,
      pawns: [],
      chips: [],
      plaques: [],
      owned,
      tabletopTexture,
      blueprintTexture,
      brandnewRuleCount: 0,
    };

    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xc49a4f,
      roughness: 0.34,
      metalness: 0.72,
    });
    owned.push({ dispose: () => brassMat.dispose() });
    const pedestalMat = new THREE.MeshStandardMaterial({
      color: 0x4a2f1c,
      roughness: 0.55,
      metalness: 0.08,
    });
    owned.push({ dispose: () => pedestalMat.dispose() });
    const creamMat = new THREE.MeshStandardMaterial({
      color: 0xe8d6b4,
      roughness: 0.72,
      metalness: 0.04,
    });
    owned.push({ dispose: () => creamMat.dispose() });

    const memberMap = memberColorMap(preset);
    const members = listScheduleMembers(preset);
    const blueprint = this.theme.isBlueprint;

    if (layout.kind === 'schedule') {
      const count = Math.min(members.length, layout.pawnSpots.length);
      for (let i = 0; i < count; i += 1) {
        const spot = layout.pawnSpots[i];
        const visual = memberMap.get(members[i]) ?? { name: members[i], color: '#c96b3a', colorHex: 0xc96b3a };
        const pedestalGeo = new THREE.CylinderGeometry(0.5, 0.56, 0.1, 32);
        const pedestal = new THREE.Mesh(pedestalGeo, pedestalMat);
        pedestal.position.set(spot.x, 0.05, spot.z);
        pedestal.castShadow = true;
        pedestal.receiveShadow = true;
        group.add(pedestal);
        const rimGeo = new THREE.TorusGeometry(0.5, 0.035, 8, 36);
        const rim = new THREE.Mesh(rimGeo, brassMat);
        rim.rotation.x = Math.PI / 2;
        rim.position.set(spot.x, 0.105, spot.z);
        group.add(rim);
        owned.push({ dispose: () => pedestalGeo.dispose() }, { dispose: () => rimGeo.dispose() });
        const pawn = this.createPawn(visual, new THREE.Vector3(spot.x, 0.1, spot.z), blueprint);
        group.add(pawn.group);
        rig.pawns.push(pawn);
      }
    } else if (layout.kind === 'scholarship') {
      const stepGeoCache = new Map<string, THREE.BoxGeometry>();
      const twoNames = ['优等生', '追赶者', '黑马'];
      layout.podium.forEach((step, index) => {
        const w = 1.95 - index * 0.22;
        const d = 1.85 - index * 0.22;
        const geo = new THREE.BoxGeometry(w, step.height, d);
        stepGeoCache.set(`${index}`, geo);
        const mat = index === 0 ? creamMat : pedestalMat;
        const stepMesh = new THREE.Mesh(geo, mat);
        stepMesh.position.set(step.x, step.height / 2, step.z);
        stepMesh.castShadow = true;
        stepMesh.receiveShadow = true;
        group.add(stepMesh);
        owned.push({ dispose: () => geo.dispose() });
        if (index === 0) {
          const trimGeo = new THREE.BoxGeometry(w + 0.06, 0.055, d + 0.06);
          const trimMesh = new THREE.Mesh(trimGeo, brassMat);
          trimMesh.position.set(step.x, step.height, step.z);
          trimMesh.castShadow = true;
          group.add(trimMesh);
          owned.push({ dispose: () => trimGeo.dispose() });
        }
        const visual =
          index === 0
            ? { name: twoNames[0], color: '#c49a4f', colorHex: 0xc49a4f }
            : index === 1
              ? { name: twoNames[1], color: '#3f7ea8', colorHex: 0x3f7ea8 }
              : { name: twoNames[2], color: '#8a63a8', colorHex: 0x8a63a8 };
        const pawn = this.createPawn(
          visual,
          new THREE.Vector3(step.x, step.height, step.z),
          blueprint,
          index === 0,
        );
        pawn.group.scale.setScalar(index === 0 ? 1.08 : 0.9);
        group.add(pawn.group);
        rig.pawns.push(pawn);
      });

      // 领奖台大金牌
      const medalGroup = new THREE.Group();
      medalGroup.position.set(1.02, layout.podium[0].height + 1.25, layout.podium[0].z - 0.15);
      const medalGeo = new THREE.CylinderGeometry(0.44, 0.44, 0.08, 40);
      const medalMat = new THREE.MeshStandardMaterial({
        color: 0xe7b74d,
        roughness: 0.25,
        metalness: 0.85,
        emissive: 0x3d2505,
        emissiveIntensity: 0.6,
      });
      const medal = new THREE.Mesh(medalGeo, medalMat);
      medal.rotation.x = Math.PI / 2;
      medal.castShadow = true;
      const medalCanvas = document.createElement('canvas');
      medalCanvas.width = 256;
      medalCanvas.height = 256;
      const medalCtx = medalCanvas.getContext('2d')!;
      const mg = medalCtx.createRadialGradient(108, 96, 16, 128, 128, 128);
      mg.addColorStop(0, '#ffe9a8');
      mg.addColorStop(0.6, '#e6b245');
      mg.addColorStop(1, '#a8731f');
      medalCtx.fillStyle = mg;
      medalCtx.beginPath();
      medalCtx.arc(128, 128, 122, 0, Math.PI * 2);
      medalCtx.fill();
      medalCtx.strokeStyle = '#7b5114';
      medalCtx.lineWidth = 12;
      medalCtx.stroke();
      medalCtx.fillStyle = '#6f470f';
      medalCtx.font = '700 150px "STKaiti", "KaiTi", serif';
      medalCtx.textAlign = 'center';
      medalCtx.textBaseline = 'middle';
      medalCtx.fillText('1', 128, 140);
      const medalTex = new THREE.CanvasTexture(medalCanvas);
      medalTex.colorSpace = THREE.SRGBColorSpace;
      const medalFace = new THREE.Mesh(
        new THREE.PlaneGeometry(0.78, 0.78),
        new THREE.MeshBasicMaterial({ map: medalTex, transparent: true, toneMapped: false }),
      );
      medalFace.position.z = 0.05;
      const ribbonMat = new THREE.MeshStandardMaterial({ color: 0xa72e25, roughness: 0.6 });
      const ribbonGeo = new THREE.BoxGeometry(0.18, 0.72, 0.04);
      const ribbonL = new THREE.Mesh(ribbonGeo, ribbonMat);
      ribbonL.position.set(-0.14, 0.55, 0);
      ribbonL.rotation.z = 0.22;
      const ribbonR = new THREE.Mesh(ribbonGeo, ribbonMat);
      ribbonR.position.set(0.14, 0.55, 0);
      ribbonR.rotation.z = -0.22;
      medalGroup.add(medal, medalFace, ribbonL, ribbonR);
      group.add(medalGroup);
      owned.push(
        { dispose: () => medalGeo.dispose() },
        { dispose: () => medalMat.dispose() },
        { dispose: () => medalTex.dispose() },
        { dispose: () => (medalFace.material as THREE.Material).dispose() },
        { dispose: () => medalFace.geometry.dispose() },
        { dispose: () => ribbonMat.dispose() },
        { dispose: () => ribbonGeo.dispose() },
      );

      // 属性数值牌
      const varIds = preset.variables.map((v) => v.varId);
      layout.statPedestals.forEach((pedestal, index) => {
        const plaque = this.createPlaque(
          pedestal.x,
          pedestal.z,
          this.labelForVar(varIds[index] ?? `变量${index + 1}`),
          '—',
          'normal',
          blueprint,
          owned,
        );
        group.add(plaque.group);
        rig.plaques.push(plaque);
      });
    } else {
      // 毕业学分：学生棋子 + 总学分牌
      const spot = layout.pawnSpot;
      const pedestalGeo = new THREE.CylinderGeometry(0.48, 0.54, 0.1, 32);
      const pedestal = new THREE.Mesh(pedestalGeo, pedestalMat);
      pedestal.position.set(spot.x, 0.05, spot.z);
      pedestal.castShadow = true;
      pedestal.receiveShadow = true;
      group.add(pedestal);
      const rimGeo = new THREE.TorusGeometry(0.48, 0.035, 8, 36);
      const rim = new THREE.Mesh(rimGeo, brassMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(spot.x, 0.105, spot.z);
      group.add(rim);
      owned.push({ dispose: () => pedestalGeo.dispose() }, { dispose: () => rimGeo.dispose() });
      const pawn = this.createPawn(
        { name: '毕业生', color: '#3f7ea8', colorHex: 0x3f7ea8 },
        new THREE.Vector3(spot.x, 0.1, spot.z),
        blueprint,
      );
      group.add(pawn.group);
      rig.pawns.push(pawn);

      const plaque = this.createPlaque(
        layout.totalPlate.x,
        layout.totalPlate.z,
        '总学分',
        '—',
        'normal',
        blueprint,
        owned,
      );
      group.add(plaque.group);
      rig.plaques.push(plaque);
    }

    // 筹码 / 金币 / 学分积木池
    this.buildChipPool(rig, kind, preset, owned);

    return rig;
  }

  private labelForVar(varId: string): string {
    const id = varId.toLowerCase();
    if (/gpa/.test(id)) return '绩点';
    if (/paper/.test(id)) return '科研论文';
    if (/vol/.test(id)) return '志愿时长';
    if (/penalt/.test(id)) return '处分记录';
    return varId;
  }

  private createPlaque(
    x: number,
    z: number,
    label: string,
    value: string,
    tone: 'normal' | 'danger' | 'good' | 'gold',
    blueprint: boolean,
    owned: Owned[],
  ): PlaqueEntity {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    const standGeo = new THREE.BoxGeometry(0.9, 0.24, 0.5);
    const standMat = new THREE.MeshStandardMaterial({ color: 0x4a2f1c, roughness: 0.5, metalness: 0.1 });
    const stand = new THREE.Mesh(standGeo, standMat);
    stand.position.y = 0.12;
    stand.castShadow = true;
    stand.receiveShadow = true;
    group.add(stand);
    const canvas = document.createElement('canvas');
    canvas.width = 384;
    canvas.height = 220;
    paintValuePlate(canvas, label, value, tone, blueprint);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    const mat = new THREE.MeshBasicMaterial({ map: texture, transparent: true, toneMapped: false });
    const geo = new THREE.PlaneGeometry(1.36, 0.78);
    const plane = new THREE.Mesh(geo, mat);
    plane.position.set(0, 0.68, 0.08);
    plane.rotation.x = -0.42;
    group.add(plane);
    owned.push(
      { dispose: () => standGeo.dispose() },
      { dispose: () => standMat.dispose() },
      { dispose: () => texture.dispose() },
      { dispose: () => mat.dispose() },
      { dispose: () => geo.dispose() },
    );
    return { group, mat, canvas, texture, label, value, tone, blueprint };
  }

  private repaintPlaque(plaque: PlaqueEntity, label: string, value: string, tone: PlaqueEntity['tone'], blueprint: boolean): void {
    plaque.label = label;
    plaque.value = value;
    plaque.tone = tone;
    plaque.blueprint = blueprint;
    paintValuePlate(plaque.canvas, label, value, tone, blueprint);
    plaque.texture.needsUpdate = true;
  }

  private createPawn(
    visual: MemberVisual | { name: string; color: string; colorHex: number },
    basePos: THREE.Vector3,
    blueprint: boolean,
    showNamePlate = true,
  ): PawnEntity {
    const group = new THREE.Group();
    group.position.copy(basePos);
    const baseGeo = new THREE.CylinderGeometry(0.38, 0.46, 0.12, 28);
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x3b2415, roughness: 0.5, metalness: 0.1 });
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.y = 0.06;
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    const bodyGeo = new THREE.CapsuleGeometry(0.25, 0.3, 8, 20);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: visual.colorHex,
      roughness: 0.42,
      metalness: 0.06,
    });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = 0.52;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    const headGeo = new THREE.SphereGeometry(0.31, 28, 22);
    const headMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(visual.colorHex).lerp(new THREE.Color(0xfff0d8), 0.12),
      roughness: 0.38,
      metalness: 0.04,
    });
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.y = 1.04;
    head.castShadow = true;
    head.receiveShadow = true;
    group.add(head);

    const faceGeo = new THREE.CircleGeometry(0.235, 32);
    const faceMat = new THREE.MeshBasicMaterial({
      map: this.faceTextures.calm,
      transparent: true,
      toneMapped: false,
    });
    const faceMesh = new THREE.Mesh(faceGeo, faceMat);
    faceMesh.position.set(0, 1.04, 0.302);
    group.add(faceMesh);

    const ringGeo = new THREE.TorusGeometry(0.44, 0.035, 8, 32);
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0xc49a4f,
      roughness: 0.32,
      metalness: 0.75,
      emissive: 0x000000,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.125;
    group.add(ring);

    // 汗滴
    const sweat: THREE.Mesh[] = [];
    const dropGeo = new THREE.SphereGeometry(0.045, 12, 10);
    const dropMat = new THREE.MeshStandardMaterial({
      color: 0x6ed1ff,
      emissive: 0x1f6e9c,
      emissiveIntensity: 0.8,
      roughness: 0.2,
      metalness: 0.1,
      transparent: true,
      opacity: 0.92,
    });
    for (let i = 0; i < 4; i += 1) {
      const drop = new THREE.Mesh(dropGeo, dropMat);
      drop.position.set(0.28 + (i % 2) * 0.08, 1.0 + i * 0.09, 0.22 - i * 0.03);
      drop.visible = false;
      group.add(drop);
      sweat.push(drop);
    }
    // 黏在棋子上的名牌
    const { texture: nameTexture, canvas: nameCanvas } = createNamePlateTexture(visual.name, visual.color, blueprint);
    const plateGeo = new THREE.PlaneGeometry(1.12, 0.4);
    const plateMat = new THREE.MeshBasicMaterial({
      map: nameTexture,
      transparent: true,
      toneMapped: false,
    });
    const plate = new THREE.Mesh(plateGeo, plateMat);
    plate.position.set(0, 0.14, 0.64);
    plate.rotation.x = -1.12;
    plate.visible = showNamePlate;
    group.add(plate);

    return {
      group,
      bodyMat,
      headMat,
      faceMat,
      faceMesh,
      ringMat,
      baseColor: new THREE.Color(visual.colorHex),
      sweat,
      name: visual.name,
      nameTexture,
      nameCanvas,
      nameAccent: visual.color,
      basePos: basePos.clone(),
      mood: 'calm',
      phase: Math.random() * Math.PI * 2,
      blueprintMood: blueprint,
      impactAt: -Infinity,
    };
  }

  private createTokenTexture(text: string, bg: string, fg: string, ring: string): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    paintTokenFace(canvas, text, bg, fg, ring);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    return texture;
  }

  private buildChipPool(rig: Rig, kind: SceneKind, preset: PresetPayload, owned: Owned[]): void {
    const shape: 'disc' | 'block' = kind === 'credits' ? 'block' : 'disc';
    const bodyGeo =
      shape === 'disc'
        ? new THREE.CylinderGeometry(0.31, 0.31, 0.13, 32)
        : new THREE.BoxGeometry(0.74, 0.22, 0.55);
    owned.push({ dispose: () => bodyGeo.dispose() });
    const labelGeo =
      shape === 'disc' ? new THREE.CircleGeometry(0.25, 28) : new THREE.PlaneGeometry(0.25, 0.25);
    owned.push({ dispose: () => labelGeo.dispose() });

    const tokenCache = new Map<string, THREE.CanvasTexture>();
    const getToken = (key: string, text: string, bg: string, fg: string, ring: string): THREE.CanvasTexture => {
      let texture = tokenCache.get(key);
      if (!texture) {
        texture = this.createTokenTexture(text, bg, fg, ring);
        this.renderer.initTexture(texture);
        tokenCache.set(key, texture);
        owned.push({ dispose: () => texture?.dispose() });
      }
      return texture;
    };

    // 预生成每套场景需要的筹码面贴图（无泄漏：仅在 rig 生命周期内存在）
    const members = listScheduleMembers(preset);
    const memberMap = memberColorMap(preset);
    if (kind === 'schedule') {
      members.slice(0, 6).forEach((name, index) => {
        const visual = memberMap.get(name) ?? { name, color: '#c96b3a', colorHex: 0xc96b3a };
        const initial = name.trim().slice(0, 1).toUpperCase();
        getToken(`m:${name}`, initial, visual.color, '#fff8e8', '#2e1c10');
        void index;
      });
    } else if (kind === 'scholarship') {
      getToken('coin', '50', '#d9a23c', '#5d3708', '#7b5114');
    } else {
      const troughs = (rig.layout as Extract<ScenarioLayout, { kind: 'credits' }>).troughs;
      troughs.forEach((trough) => {
        const palette: Record<string, [string, string]> = {
          core: ['#b84435', '#fff3e0'],
          elective: ['#356f96', '#eef8ff'],
          lab: ['#4d8a56', '#f1ffe9'],
          capstone: ['#b07f2f', '#fff6dc'],
        };
        const [bg, fg] = palette[trough.key] ?? ['#7a5a3a', '#fff5e4'];
        getToken(`t:${trough.key}`, String(trough.unit), bg, fg, '#2e1c10');
      });
    }

    const poolSize = 12;
    for (let i = 0; i < poolSize; i += 1) {
      const group = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({
        color: 0xc96b3a,
        roughness: shape === 'block' ? 0.55 : 0.38,
        metalness: shape === 'block' ? 0.06 : 0.18,
        emissive: 0x000000,
      });
      const mesh = new THREE.Mesh(bodyGeo, bodyMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      const labelMat = new THREE.MeshBasicMaterial({
        transparent: true,
        toneMapped: false,
        depthWrite: false,
      });
      const labelMesh = new THREE.Mesh(labelGeo, labelMat);
      if (shape === 'disc') {
        labelMesh.rotation.x = -Math.PI / 2;
        labelMesh.position.y = 0.0675;
      } else {
        labelMesh.position.set(0, 0, 0.279);
      }
      group.add(labelMesh);
      group.visible = false;
      rig.group.add(group);
      owned.push({ dispose: () => bodyMat.dispose() }, { dispose: () => labelMat.dispose() });
      rig.chips.push({
        group,
        bodyMat,
        labelMat,
        labelMesh,
        mode: 'hidden',
        pos: new THREE.Vector3(),
        hit: new THREE.Vector3(),
        start: new THREE.Vector3(),
        target: new THREE.Vector3(),
        delay: 0,
        elapsed: 0,
        duration: 0.44,
        spin: 0,
        spinSpeed: 0,
        currentScale: 0,
        landed: false,
        shape,
      });
    }
    // 缓存 token 贴图到 rig 供 updateChips 使用
    (rig as Rig & { __tokenCache?: Map<string, THREE.CanvasTexture> }).__tokenCache = tokenCache;
  }

  private tokenTexture(rig: Rig, key: string): THREE.CanvasTexture | undefined {
    const cache = (rig as Rig & { __tokenCache?: Map<string, THREE.CanvasTexture> }).__tokenCache;
    return cache?.get(key);
  }

  private computeChipSpecs(rig: Rig, assignment: Assignment): ChipSpec[] {
    const specs: ChipSpec[] = [];
    const layout = rig.layout;
    if (layout.kind === 'schedule') {
      const presetMembers = this.currentPreset ? listScheduleMembers(this.currentPreset) : [];
      const map = new Map<string, MemberVisual>();
      presetMembers.forEach((name, index) => {
        map.set(name, {
          name,
          color: ['#c96b3a', '#3f7ea8', '#7d5aa6', '#b9853c', '#4f9a94', '#a25a80'][index % 6],
          colorHex: [0xc96b3a, 0x3f7ea8, 0x7d5aa6, 0xb9853c, 0x4f9a94, 0xa25a80][index % 6],
        });
      });
      layout.slots.forEach((slot, index) => {
        const raw = assignment[slot.varId];
        if (raw === undefined) return;
        const member = String(raw);
        const visual = map.get(member);
        const token = this.tokenTexture(rig, `m:${member}`);
        if (!visual || !token) return;
        specs.push({
          recipient: rig.pawns.find((pawn) => pawn.name === member),
          colorHex: visual.colorHex,
          colorCss: visual.color,
          ringCss: '#2e1c10',
          target: { x: slot.x, y: 0.08 + Math.min(index, 0) * 0, z: slot.z },
          tokenTexture: token,
        });
      });
    } else if (layout.kind === 'scholarship') {
      const vol = Number(assignment.vol_hrs ?? assignment.vol ?? 0);
      const count = Math.max(0, Math.min(6, Math.round(vol / 50)));
      const coin = this.tokenTexture(rig, 'coin');
      if (!coin) return specs;
      const step = layout.podium[0];
      for (let i = 0; i < count; i += 1) {
        specs.push({
          recipient: rig.pawns[0],
          colorHex: 0xd9a23c,
          colorCss: '#d9a23c',
          ringCss: '#7b5114',
          target: {
            x: step.x + 0.78 + (i % 2 === 0 ? -0.025 : 0.025),
            y: step.height + 0.075 + i * 0.145,
            z: step.z + 0.42 + (i % 2 === 0 ? 0.02 : -0.02),
          },
          tokenTexture: coin,
        });
      }
    } else {
      const troughs = layout.troughs;
      const palette: Record<string, [number, string, string]> = {
        core: [0xb84435, '#b84435', '#fff3e0'],
        elective: [0x356f96, '#356f96', '#eef8ff'],
        lab: [0x4d8a56, '#4d8a56', '#f1ffe9'],
        capstone: [0xb07f2f, '#b07f2f', '#fff6dc'],
      };
      troughs.forEach((trough) => {
        const value = Number(assignment[trough.key] ?? 0);
        const units = Math.max(0, Math.min(trough.maxBlocks, Math.round(value / trough.unit)));
        const paletteEntry = palette[trough.key] ?? [0x7a5a3a, '#7a5a3a', '#fff5e4'];
        const token = this.tokenTexture(rig, `t:${trough.key}`);
        if (!token) return;
        for (let b = 0; b < units; b += 1) {
          specs.push({
            recipient: rig.pawns[0],
            colorHex: paletteEntry[0],
            colorCss: paletteEntry[1],
            ringCss: '#2e1c10',
            target: {
              x: trough.x + (b % 2 === 0 ? -0.018 : 0.018),
              y: 0.12 + b * 0.235,
              z: trough.z + 0.05,
            },
            tokenTexture: token,
          });
        }
      });
    }
    return specs;
  }

  private activateChip(chip: ChipEntity, spec: ChipSpec, index: number, count: number, slam: boolean): void {
    chip.bodyMat.color.setHex(spec.colorHex);
    chip.labelMat.map = spec.tokenTexture;
    chip.labelMat.needsUpdate = true;
    chip.target.set(spec.target.x, spec.target.y, spec.target.z);
    chip.recipient = spec.recipient;
    if (spec.recipient) {
      chip.hit.copy(spec.recipient.basePos);
      chip.hit.y += 1.35 * spec.recipient.group.scale.x + 0.09;
    } else chip.hit.copy(chip.target);
    chip.elapsed = 0;
    chip.landed = false;
    // 最后一枚：错峰 200ms + 砸下 230ms + 弹回格子 140ms。
    chip.delay = (slam ? 0.2 : 0.08) * index / Math.max(1, count - 1);
    chip.duration = slam ? 0.37 : 0.36;
    chip.spin = chip.shape === 'block' ? (index % 2 === 0 ? -0.025 : 0.025) : 0;
    chip.spinSpeed = slam ? 6.28 : 0.45;
    chip.mode = slam ? 'flying' : 'spring';
    if (slam) {
      chip.start.set(chip.target.x * 0.55 - 1.3, 0.65, -1.4);
    } else {
      chip.start.copy(chip.group.visible ? chip.pos : chip.hit);
    }
    chip.currentScale = slam ? 0 : 1;
    chip.group.visible = !slam;
    chip.pos.copy(chip.start);
    chip.group.position.copy(chip.pos);
    chip.group.scale.setScalar(chip.currentScale);
    chip.group.rotation.set(0, chip.spin, 0);
  }

  applyJudgement(params: {
    preset: PresetPayload;
    kind: SceneKind;
    assignment: Assignment | null;
    verdict: LabVerdict | null;
    mode: 'slam' | 'spring' | 'instant' | 'clear';
    focusMember?: string | null;
  }): void {
    this.setPresetScene(params.preset, params.kind);
    const rig = this.rig;
    if (!rig) return;
    const { assignment, verdict, mode } = params;

    this.bubble.hidden = true;
    this.speaker = undefined;
    const fixed = verdict === 'QED_VERIFIED';
    if (assignment && mode !== 'clear' && (fixed || verdict === 'COUNTEREXAMPLE_FOUND')) {
      this.speaker = rig.pawns[0];
      let text: string;
      if (rig.layout.kind === 'schedule') {
        const shifts = rig.layout.slots.map(({ varId }) => assignment[varId]);
        const loads = rig.pawns.map((pawn) => {
          let total = 0, run = 0, longest = 0;
          for (const member of shifts) {
            if (member !== pawn.name) run = 0;
            else {
              total++;
              longest = Math.max(longest, ++run);
            }
          }
          return { pawn, total, longest };
        }).sort((a, b) => b.total - a.total || b.longest - a.longest);
        const focus = loads.find(({ pawn }) => pawn.name === params.focusMember) ?? loads[0];
        this.speaker = focus?.pawn;
        text = !focus ? '' : fixed ? `这次我值 ${focus.total} 班！`
          : focus.longest >= 2 ? `救命，我连值 ${focus.longest} 班了！` : `怎么我得值 ${focus.total} 班？`;
      } else if (rig.layout.kind === 'scholarship') {
        const gpa = Number(assignment.gpa_x10) / 10;
        const penalty = Number(assignment.penalty);
        if (!fixed && Number.isFinite(penalty) && penalty > 0) text = `我有 ${penalty} 次处分也能拿奖？`;
        else if (Number.isFinite(gpa)) text = fixed ? `我绩点 ${gpa.toFixed(1)}，拿奖啦！` : `我绩点 ${gpa.toFixed(1)} 也能拿一等奖？`;
        else text = fixed ? '这回没问题啦！' : '这样也能过关？';
      } else {
        const core = Number(assignment.core);
        if (!fixed && core === 0) text = '核心课 0 学分也能毕业？';
        else if (!fixed && assignment.capstone === 0) text = '没做毕业设计也能毕业？';
        else if (Number.isFinite(core)) text = fixed ? `核心课 ${core} 学分，毕业啦！` : `核心课 ${core} 学分就够了？`;
        else text = fixed ? '这回没问题啦！' : '这样也能过关？';
      }
      this.speech.textContent = text;
      this.bubble.style.color = fixed ? '#17633a' : '#a52b21';
      this.speakAt = mode === 'slam' ? 0.52 : mode === 'spring' ? 0.29 : 0;
    }
    for (const pawn of rig.pawns) {
      this.setPawnMood(pawn, fixed ? 'smile' : pawn === this.speaker ? 'sweat' : 'calm');
    }

    // 数值牌更新
    if (rig.layout.kind === 'scholarship' && this.currentPreset) {
      const varIds = this.currentPreset.variables.map((v) => v.varId);
      rig.plaques.forEach((plaque, index) => {
        const varId = varIds[index] ?? '';
        const label = this.labelForVar(varId);
        if (!assignment) {
          this.repaintPlaque(plaque, label, '—', 'normal', this.theme.isBlueprint);
          return;
        }
        const raw = assignment[varId];
        let value = '—';
        let tone: PlaqueEntity['tone'] = 'normal';
        const numeric = typeof raw === 'number' ? raw : Number(raw);
        if (/gpa/.test(varId.toLowerCase())) {
          value = Number.isFinite(numeric) ? (numeric / 10).toFixed(1) : String(raw ?? '—');
          tone = Number.isFinite(numeric) && numeric < 30 ? 'danger' : 'good';
        } else if (/paper/.test(varId.toLowerCase())) {
          value = `${raw ?? 0} 篇`;
          tone = Number(raw ?? 0) === 0 ? 'danger' : 'good';
        } else if (/vol/.test(varId.toLowerCase())) {
          value = `${raw ?? 0} 小时`;
          tone = Number(raw ?? 0) >= 200 ? 'gold' : 'normal';
        } else if (/penalt/.test(varId.toLowerCase())) {
          value = Number(raw ?? 0) === 0 ? '无处分' : `${raw} 次处分`;
          tone = Number(raw ?? 0) > 0 ? 'danger' : 'good';
        } else {
          value = String(raw ?? '—');
        }
        this.repaintPlaque(plaque, label, value, tone, this.theme.isBlueprint);
      });
    } else if (rig.layout.kind === 'credits' && rig.plaques[0]) {
      const plaque = rig.plaques[0];
      if (!assignment) {
        this.repaintPlaque(plaque, '总学分', '—', 'normal', this.theme.isBlueprint);
      } else {
        const sum = ['core', 'elective', 'lab'].reduce((acc, key) => acc + Number(assignment[key] ?? 0), 0);
        const core = Number(assignment.core ?? 0);
        this.repaintPlaque(
          plaque,
          '总学分',
          `${sum} 分${core === 0 ? ' · 核心 0' : ''}`,
          core === 0 ? 'danger' : 'good',
          this.theme.isBlueprint,
        );
      }
    }

    // 筹码 / 金币 / 学分积木
    const specs = assignment ? this.computeChipSpecs(rig, assignment) : [];
    this.dealStarted = performance.now();
    for (const chip of rig.chips) chip.elapsed = 0;
    for (const pawn of rig.pawns) pawn.impactAt = -Infinity;
    if (mode === 'clear' || !assignment) {
      rig.chips.forEach((chip) => {
        chip.mode = chip.group.visible ? 'fade' : 'hidden';
      });
      return;
    }
    if (mode === 'instant') {
      rig.chips.forEach((chip, index) => {
        const spec = specs[index];
        if (!spec) {
          chip.mode = 'hidden';
          chip.group.visible = false;
          return;
        }
        chip.bodyMat.color.setHex(spec.colorHex);
        chip.labelMat.map = spec.tokenTexture;
        chip.labelMat.needsUpdate = true;
        chip.target.set(spec.target.x, spec.target.y, spec.target.z);
        chip.pos.copy(chip.target);
        chip.landed = true;
        chip.mode = 'spring';
        chip.group.visible = true;
        chip.currentScale = 1;
        chip.group.scale.setScalar(1);
        chip.group.position.copy(chip.target);
        chip.group.rotation.set(0, 0, 0);
      });
      return;
    }

    if (mode === 'spring') {
      // 同色筹码优先从原位置起跳，而不是直接在新格上换色。
      const available = rig.chips.slice();
      const matched = specs.map((spec) => {
        const index = available.findIndex((chip) => chip.group.visible && chip.labelMat.map === spec.tokenTexture);
        return index < 0 ? undefined : available.splice(index, 1)[0];
      });
      rig.chips = matched.map((chip) => chip ?? available.shift()!).concat(available);
    }
    rig.chips.forEach((chip, index) => {
      const spec = specs[index];
      if (spec) this.activateChip(chip, spec, index, specs.length, mode === 'slam');
      else chip.mode = chip.group.visible ? 'fade' : 'hidden';
    });
  }

  private setPawnMood(pawn: PawnEntity, mood: FaceMood): void {
    pawn.mood = mood;
    pawn.faceMat.map = this.faceTextures[mood];
    pawn.faceMat.needsUpdate = true;
    pawn.sweat.forEach((drop) => {
      drop.visible = mood === 'sweat';
    });
    this.refreshPawnColors(pawn, this.theme.currentBlend);
  }

  /** 根据棋子情绪 + 蓝图层混合度刷新材质颜色（0 = 暖木桌游，1 = 全息工程图） */
  private refreshPawnColors(pawn: PawnEntity, blend: number): void {
    const b = Math.max(0, Math.min(1, blend));
    const body = new THREE.Color();
    const head = new THREE.Color();
    const ring = new THREE.Color();
    const emissive = new THREE.Color();
    let emissiveIntensity = 0;

    if (pawn.mood === 'sweat') {
      body.setHex(0xd04833);
      head.setHex(0xd85a44);
      ring.setHex(0xd65a44);
      emissive.setHex(0x3a0a05);
      emissiveIntensity = 0.5;
      pawn.ringMat.emissive.setHex(0x501008);
      pawn.ringMat.emissiveIntensity = 0.7;
    } else if (pawn.mood === 'smile') {
      body.setHex(0x36a45e);
      head.setHex(0x72d68b);
      ring.setHex(0x3f8a4f);
      emissive.setHex(0x08240d);
      emissiveIntensity = 0.35;
      pawn.ringMat.emissive.setHex(0x1c5a28);
      pawn.ringMat.emissiveIntensity = 0.85;
    } else {
      body.copy(pawn.baseColor);
      head.copy(pawn.baseColor).lerp(new THREE.Color(0xfff0d8), 0.12);
      ring.setHex(0xc49a4f);
      emissive.setHex(0x000000);
      emissiveIntensity = 0;
      pawn.ringMat.emissive.setHex(0x000000);
      pawn.ringMat.emissiveIntensity = 0;
    }

    if (b > 0.001 && pawn.mood !== 'smile') {
      body.lerp(new THREE.Color(0x2f6d8e), b * 0.86);
      head.lerp(new THREE.Color(0x3d82a6), b * 0.86);
      ring.lerp(new THREE.Color(0xffb347), b);
      emissive.lerp(new THREE.Color(0x6b3e0c), b * 0.8);
      emissiveIntensity = Math.max(emissiveIntensity, b * 0.32);
      pawn.ringMat.emissive.lerp(new THREE.Color(0xffb347), b);
      pawn.ringMat.emissiveIntensity = Math.max(pawn.ringMat.emissiveIntensity, 0.55 * b);
    }

    pawn.bodyMat.color.copy(body);
    pawn.headMat.color.copy(head);
    pawn.bodyMat.emissive.copy(emissive);
    pawn.bodyMat.emissiveIntensity = emissiveIntensity;
    pawn.ringMat.color.copy(ring);
    pawn.faceMat.color.copy(new THREE.Color(0xffffff).lerp(new THREE.Color(0xffcf8a), b));
  }

  setConflictMode(active: boolean): void {
    this.conflictActive = active;
    if (active) this.bubble.hidden = true;
  }

  triggerShake(intensity = 0.17, duration = 0.52): void {
    this.shakeTime = duration;
    this.shakeDuration = duration;
    this.shakeMagnitude = intensity;
  }

  private handleResize(): void {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(width, height, false);
    const aspect = width / Math.max(1, height);
    this.camera.aspect = aspect;
    const shorten = height < 800;
    // 16:9 及以上保持紧凑构图；更窄的 16:10 视口按比例拉远，保证棋盘 + 卡架（含最右列删除按钮）全部入画
    const hudFit = 0.33 * height / Math.max(60, height / 2 - 125);
    const fit = Math.max(1, hudFit, 1.8 / Math.max(0.8, aspect));
    this.camOffset.set(
      (shorten ? 0.1 : 0.12) * fit,
      (shorten ? 8.5 : 8.1) * fit,
      (shorten ? 11.9 : 11.4) * fit,
    );
    this.cameraTarget.set(0.38, shorten ? 0.58 : 0.6, shorten ? -0.06 : -0.1);
    this.baseCameraPos.copy(this.cameraTarget).add(this.camOffset);
    this.camera.position.copy(this.baseCameraPos);
    this.camera.lookAt(this.cameraTarget);
    this.camera.updateProjectionMatrix();
  }

  private applyTheme(frame: ThemeFrame): void {
    this.themeFrame = frame;
    const b = Math.max(0, Math.min(1, frame.blend));
    const bgWarm = new THREE.Color(0x1b100a);
    const bgBlue = new THREE.Color(0x061320);
    this.scene.background = bgWarm.clone().lerp(bgBlue, b);
    if (this.scene.fog) {
      this.scene.fog.color.copy(this.scene.background as THREE.Color);
    }
    this.tableMat.color.copy(new THREE.Color(0xffffff).lerp(new THREE.Color(0x2b4d68), b));
    this.rimMat.color.copy(new THREE.Color(0xd9b489).lerp(new THREE.Color(0x274b66), b));
    this.rimMat.emissive.copy(new THREE.Color(0x000000).lerp(new THREE.Color(0x3c2a0c), b * 0.8));
    this.blueprintOverlayMat.opacity = b;
    this.blueprintOverlayMat.visible = b > 0.005;

    const gridMat = this.gridHelper.material as THREE.LineBasicMaterial;
    gridMat.opacity = b * 0.42;
    this.gridHelper.visible = b > 0.005;

    const outlineMat = this.blueprintOutline.material as THREE.LineBasicMaterial;
    outlineMat.opacity = b * 0.92;
    this.blueprintOutline.visible = b > 0.005;

    const ringAMat = this.holoRingA.material as THREE.MeshBasicMaterial;
    const ringBMat = this.holoRingB.material as THREE.MeshBasicMaterial;
    ringAMat.opacity = b * 0.42;
    ringBMat.opacity = b * 0.28;
    this.holoRingA.visible = b > 0.005;
    this.holoRingB.visible = b > 0.005;

    this.hemi.color.copy(new THREE.Color(0xffe9cc).lerp(new THREE.Color(0xa6d6ff), b));
    this.hemi.groundColor.copy(new THREE.Color(0x321c10).lerp(new THREE.Color(0x05101b), b));
    this.hemi.intensity = 0.72 + b * 0.16;
    this.keyLight.color.copy(new THREE.Color(0xffd9ad).lerp(new THREE.Color(0xffb347), b));
    this.keyLight.intensity = 2.35 - b * 0.55;
    this.warmLight.color.copy(new THREE.Color(0xffb36b).lerp(new THREE.Color(0xffa53a), b));
    this.coolLight.color.copy(new THREE.Color(0x86bcff).lerp(new THREE.Color(0x5fd0ff), b));
  }

  private updateTheme(dt: number): void {
    const frame = this.theme.update(dt);
    this.applyTheme(frame);

    // 扫描波
    if (frame.scanProgress >= 0 && frame.scanProgress <= 1) {
      const p = frame.scanProgress;
      const sweepX = -8.5 + p * 18.5;
      this.scanPlane.visible = true;
      this.scanPlane.position.x = sweepX;
      const scanMat = this.scanPlane.material as THREE.MeshBasicMaterial;
      scanMat.opacity = Math.sin(Math.PI * p) * 0.9;
      const ringMat = this.scanRing.material as THREE.MeshBasicMaterial;
      this.scanRing.visible = true;
      this.scanRing.position.set(sweepX, this.boardTopLocal + 0.07, BOARD.centerZ);
      const ringScale = 0.7 + Math.sin(Math.PI * p) * 1.1;
      this.scanRing.scale.setScalar(ringScale);
      ringMat.opacity = Math.sin(Math.PI * p) * 0.75;
    } else {
      this.scanPlane.visible = false;
      this.scanRing.visible = false;
    }

    if (this.theme.isBlueprint !== this.lastBlueprintFlag) {
      this.lastBlueprintFlag = this.theme.isBlueprint;
      this.setWireframe(this.lastBlueprintFlag);
      this.repaintRigForTheme();
    }
    void dt;

    this.holoRingA.rotation.z += dt * 0.12;
    this.holoRingB.rotation.z -= dt * 0.08;

    if (this.rig) {
      for (const pawn of this.rig.pawns) {
        this.refreshPawnColors(pawn, frame.blend);
      }
    }

    // 冲突红光脉冲
    const targetIntensity = this.conflictActive ? 1.2 + Math.sin(this.elapsed * 6.5) * 0.55 : 0;
    this.conflictLight.intensity += (Math.max(0, targetIntensity) - this.conflictLight.intensity) * Math.min(1, dt * 6);
  }

  private setWireframe(enabled: boolean) {
    this.rimMat.wireframe = enabled;
    this.rig?.group.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      for (const mat of materials) {
        if (mat instanceof THREE.MeshStandardMaterial && !mat.map) mat.wireframe = enabled;
      }
    });
  }

  private repaintRigForTheme(): void {
    if (!this.rig) return;
    const blueprint = this.theme.isBlueprint;
    this.rig.pawns.forEach((pawn) => {
      paintNamePlate(pawn.nameCanvas, pawn.name, pawn.nameAccent, blueprint);
      pawn.nameTexture.needsUpdate = true;
      pawn.blueprintMood = blueprint;
    });
    this.rig.plaques.forEach((plaque) => {
      paintValuePlate(plaque.canvas, plaque.label, plaque.value, plaque.tone, blueprint);
      plaque.texture.needsUpdate = true;
      plaque.blueprint = blueprint;
    });
    // 蓝图模式下给棋子叠加琥珀色全息投影
    this.rig.pawns.forEach((pawn) => {
      this.refreshPawnColors(pawn, this.theme.currentBlend);
      pawn.nameTexture.needsUpdate = true;
    });
    void this.rig.brandnewRuleCount;
  }

  private updateRig(dt: number): void {
    const rig = this.rig;
    if (!rig) return;
    const t = this.elapsed;

    // 棋子：冒汗抖动 + 汗滴浮动
    for (const pawn of rig.pawns) {
      if (pawn.mood === 'sweat') {
        const sx = Math.sin(t * 34 + pawn.phase) * 0.016;
        const sz = Math.cos(t * 27 + pawn.phase * 1.3) * 0.01;
        pawn.group.position.set(pawn.basePos.x + sx, pawn.basePos.y, pawn.basePos.z + sz);
        pawn.group.rotation.z = Math.sin(t * 31 + pawn.phase) * 0.045;
        pawn.group.rotation.x = Math.cos(t * 26 + pawn.phase) * 0.022;
        pawn.sweat.forEach((drop, index) => {
          drop.visible = true;
          drop.position.y = 1.02 + index * 0.085 - ((t * 0.5 + index * 0.25) % 0.42);
          drop.position.x = 0.29 + (index % 2) * 0.07 + Math.sin(t * 8 + index) * 0.012;
          drop.scale.setScalar(0.9 + Math.sin(t * 10 + index) * 0.12);
        });
      } else if (pawn.mood === 'smile') {
        pawn.group.position.set(pawn.basePos.x, pawn.basePos.y + Math.sin(t * 2.4 + pawn.phase) * 0.018, pawn.basePos.z);
        pawn.group.rotation.z = Math.sin(t * 2 + pawn.phase) * 0.025;
        pawn.group.rotation.x = 0;
      } else {
        pawn.group.position.lerp(pawn.basePos, Math.min(1, dt * 8));
        pawn.group.rotation.z *= Math.max(0, 1 - dt * 8);
        pawn.group.rotation.x *= Math.max(0, 1 - dt * 8);
      }
    }

    // 使用本次发牌的真实时间，掉帧时直接采样当前位置。
    const dealTime = (performance.now() - this.dealStarted) / 1000;
    for (const chip of rig.chips) {
      if (chip.mode === 'hidden') continue;
      if (chip.mode === 'flying' || chip.mode === 'spring') {
        const slam = chip.mode === 'flying';
        if (!slam && chip.landed) continue;
        chip.elapsed = dealTime;
        const local = dealTime - chip.delay;
        if (local < 0) continue;
        chip.group.visible = true;
        const p = Math.min(1, local / chip.duration);
        if (slam) {
          const hitTime = 0.23;
          const incoming = local < hitTime;
          const u = incoming ? local / hitTime : Math.min(1, (local - hitTime) / (chip.duration - hitTime));
          if (incoming) chip.pos.lerpVectors(chip.start, chip.hit, u);
          else {
            chip.pos.lerpVectors(chip.hit, chip.target, u);
            if (!chip.landed) {
              chip.landed = true;
              if (chip.recipient) chip.recipient.impactAt = chip.delay + hitTime;
              this.callbacks.onChipLand?.();
            }
          }
          chip.pos.y += (incoming ? 0.94 : 0.52) * 4 * u * (1 - u);
          chip.currentScale = Math.min(1, p * 6);
        } else {
          const u = Math.min(1, p / 0.7);
          chip.pos.lerpVectors(chip.start, chip.target, u);
          chip.pos.y += u < 1 ? 2.6 * u * (1 - u) : 0.14 * Math.sin((p - 0.7) * Math.PI / 0.3);
          chip.currentScale = 1 - 0.14 * Math.max(0, 1 - Math.abs(p - 0.7) * 9);
        }
        chip.group.rotation.set(Math.sin(p * Math.PI) * 0.34, chip.spin + (1 - p) * chip.spinSpeed, 0);
        chip.group.scale.setScalar(chip.currentScale);
        if (p >= 1) {
          chip.mode = 'spring';
          chip.landed = true;
          chip.pos.copy(chip.target);
        }
        chip.group.position.copy(chip.pos);
      } else if (chip.mode === 'fade') {
        const delta = dealTime - chip.elapsed;
        chip.elapsed = dealTime;
        chip.currentScale = Math.max(0, chip.currentScale - delta * 4.2);
        chip.pos.y -= delta * 1.1;
        chip.group.position.copy(chip.pos);
        chip.group.scale.setScalar(Math.max(0.001, chip.currentScale));
        if (chip.currentScale <= 0.001) {
          chip.mode = 'hidden';
          chip.group.visible = false;
        }
      }
    }

    for (const pawn of rig.pawns) {
      const u = Math.min(1, (dealTime - pawn.impactAt) / 0.14);
      pawn.group.scale.y = pawn.group.scale.x * (1 - 0.26 * (1 - u) * Math.cos(2 * Math.PI * u));
    }

    // 相机微震
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
      const k = this.shakeTime / this.shakeDuration;
      const amp = this.shakeMagnitude * k * k;
      const ox = Math.sin(this.elapsed * 73) * amp;
      const oy = Math.cos(this.elapsed * 61) * amp * 0.75;
      const oz = Math.sin(this.elapsed * 67 + 1.3) * amp * 0.6;
      this.camera.position.set(this.baseCameraPos.x + ox, this.baseCameraPos.y + oy, this.baseCameraPos.z + oz);
      this.camera.lookAt(
        this.cameraTarget.x + Math.sin(this.elapsed * 59) * amp * 0.35,
        this.cameraTarget.y + Math.cos(this.elapsed * 53) * amp * 0.35,
        this.cameraTarget.z,
      );
    } else {
      this.camera.position.copy(this.baseCameraPos);
      this.camera.lookAt(this.cameraTarget);
    }
  }

  private loop(): void {
    this.rafId = requestAnimationFrame(this.loop);
    // 环境动画限制长帧步长，发牌另用真实时间。
    const now = performance.now();
    const dt = Math.min(0.25, Math.max(0, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;
    this.elapsed += dt;
    this.updateTheme(dt);
    this.updateRig(dt);
    for (const update of this.updatables) update(dt, this.elapsed);
    this.renderer.render(this.scene, this.camera);
    this.updateBubble();
  }

  private updateBubble(): void {
    const pawn = this.speaker;
    if (!pawn || this.conflictActive || this.theme.isBlueprint || this.themeFrame.blend > 0 ||
        performance.now() - this.dealStarted < this.speakAt * 1000) {
      this.bubble.hidden = true;
      return;
    }
    const { clientWidth: width, clientHeight: height } = this.renderer.domElement;
    this.anchor.set(0, 1.42, 0).applyMatrix4(pawn.group.matrixWorld).project(this.camera);
    const x = Math.round((1 + this.anchor.x) * width / 2);
    const y = THREE.MathUtils.clamp(Math.round((1 - this.anchor.y) * height / 2) - 10, 146, height - 133);
    this.bubble.hidden = height < 279;
    this.bubble.style.transform = `translate(${x}px,${y}px) translate(-50%,-100%)`;
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    this.disposeRig();
    for (const item of this.shared) {
      try {
        item.dispose();
      } catch {
        // 忽略
      }
    }
    this.shared.length = 0;
    this.updatables.clear();
    this.scene.clear();
    this.bubble.remove();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}

export function resolveAssignmentChips(
  preset: PresetPayload,
  assignment: Assignment,
): Array<{ key: string; value: DomainValue }> {
  return Object.entries(assignment).map(([key, value]) => ({ key, value }));
}
