import * as THREE from 'three';
import type { CompiledRule } from '../types/counterexample';
import { createWoodTexture, paintRuleCard } from './BoardTextures';
import type { LogicThemeController } from './LogicThemeController';
import { BOARD } from './scenarioConfig';

export interface RuleCardData {
  rule: CompiledRule;
  originLabel: string;
  originTone: 'initial' | 'patch' | 'custom' | 'over';
}

export interface RuleCardsUpdate {
  cards: RuleCardData[];
  musIds: string[];
  blueprint: boolean;
  animateNew?: boolean;
}

export interface RuleCardsCallbacks {
  onDeleteRule: (ruleId: string) => void;
  onCardSlam?: () => void;
  onChainAlarm?: () => void;
  onChainSnap?: () => void;
  onDeleteReady?: () => void;
}

interface CardEntity {
  data: RuleCardData;
  group: THREE.Group;
  face: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  texture: THREE.CanvasTexture;
  clip: THREE.Group;
  glow: THREE.Mesh;
  deleteMesh: THREE.Mesh;
  target: THREE.Vector3;
  size: number;
  dropTime: number;
  stateKey: string;
  isMus: boolean;
  dimmed: boolean;
}

interface Fragment {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  size: THREE.Vector3;
}

function fragment(mesh: THREE.Mesh): Fragment {
  return { mesh, velocity: new THREE.Vector3(), spin: new THREE.Vector3(), size: new THREE.Vector3() };
}

// 以屏高 10 单位布局，牌和锁链共用同一个随相机移动的坐标系。
const FOCUS_DEPTH = 4;
const BURST_DURATION = 0.82;
const RISE_DURATION = 0.62;
const GAP = 0.18;

export class RuleCardsAndChains3D {
  private readonly rack = new THREE.Group();
  private readonly focus = new THREE.Group();
  private readonly cards = new Map<string, CardEntity>();
  private readonly conflicts: CardEntity[] = [];
  private readonly deleteTargets: THREE.Mesh[] = [];
  private readonly point = new THREE.Vector3();
  private readonly probe = new THREE.Vector3();
  private readonly box = new THREE.BoxGeometry();
  private readonly plane = new THREE.PlaneGeometry();
  private readonly circle = new THREE.CircleGeometry(0.5, 32);
  private readonly handle = new THREE.TorusGeometry(0.085, 0.014, 6, 18);
  private readonly linkGeometry = new THREE.TorusGeometry(0.115, 0.034, 8, 18);
  private readonly wood = createWoodTexture(8);
  private readonly rackMat = new THREE.MeshStandardMaterial({ map: this.wood, roughness: 0.52 });
  private readonly brass = new THREE.MeshStandardMaterial({ color: 0xc59a4c, roughness: 0.3, metalness: 0.8 });
  private readonly paper = new THREE.MeshStandardMaterial({ color: 0xe7d6b8, roughness: 0.8 });
  private readonly glowMat = new THREE.MeshBasicMaterial({
    color: 0xff3924, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  private readonly deleteTexture = this.makeDeleteTexture();
  private readonly deleteMat = new THREE.MeshBasicMaterial({
    map: this.deleteTexture, transparent: true, toneMapped: false, depthWrite: false,
  });
  private readonly rackBoard = new THREE.Mesh(this.box, this.rackMat);
  private readonly top = new THREE.Mesh(this.box, this.brass);
  private readonly bottom = new THREE.Mesh(this.box, this.brass);
  private readonly chainMat = new THREE.MeshStandardMaterial({
    color: 0xc02918, emissive: 0xba1108, roughness: 0.34, metalness: 0.68, transparent: true,
  });
  private readonly links: Fragment[] = [];
  private readonly shards: Fragment[] = [];
  private readonly shardCanvas = document.createElement('canvas');
  private readonly shardTexture = new THREE.CanvasTexture(this.shardCanvas);
  private readonly shardMat = new THREE.MeshBasicMaterial({
    map: this.shardTexture, transparent: true, side: THREE.DoubleSide, toneMapped: false, depthWrite: false,
  });
  private lastBlueprint: boolean;
  private layoutAspect = 0;
  private burstTime = 0;
  private riseTime = 0;
  private chainBoost = 0;
  private hoveredDeleteRule: string | null = null;

  constructor(
    scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly theme: LogicThemeController,
    private readonly callbacks: RuleCardsCallbacks,
  ) {
    this.lastBlueprint = theme.isBlueprint;
    this.rack.add(this.rackBoard, this.top, this.bottom);
    this.rackBoard.receiveShadow = true;
    scene.add(this.rack, this.focus);
    for (let i = 0; i < 144; i++) {
      const mesh = new THREE.Mesh(this.linkGeometry, this.chainMat);
      mesh.visible = false;
      this.focus.add(mesh);
      this.links.push(fragment(mesh));
    }
    this.shardCanvas.width = 512;
    this.shardCanvas.height = 256;
    this.shardTexture.colorSpace = THREE.SRGBColorSpace;
    // 一次性切出 16 个三角形，UV 对应原卡面。删除后原牌的纹理可立即释放。
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 4; col++) {
        for (const indices of [[0, 1, 2], [2, 1, 3]]) {
          const geometry = new THREE.PlaneGeometry(0.5, 0.5);
          geometry.setIndex(indices);
          const uv = geometry.getAttribute('uv');
          for (let i = 0; i < uv.count; i++) {
            uv.setXY(i, (col + uv.getX(i)) / 4, (row + uv.getY(i)) / 2);
          }
          const mesh = new THREE.Mesh(geometry, this.shardMat);
          mesh.visible = false;
          this.focus.add(mesh);
          this.shards.push(fragment(mesh));
        }
      }
    }
  }

  private makeDeleteTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(52, 46, 8, 64, 64, 60);
    grad.addColorStop(0, '#ff7a66');
    grad.addColorStop(0.65, '#c83426');
    grad.addColorStop(1, '#8a1d14');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(64, 64, 58, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffe9d2';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = '#fff6e8';
    ctx.lineWidth = 13;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(42, 42);
    ctx.lineTo(86, 86);
    ctx.moveTo(86, 42);
    ctx.lineTo(42, 86);
    ctx.stroke();
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  private createCard(data: RuleCardData): CardEntity {
    const group = new THREE.Group();
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    const face = new THREE.Mesh(this.plane, new THREE.MeshBasicMaterial({ map: texture, transparent: true, toneMapped: false }));
    face.scale.x = 2;
    const backing = new THREE.Mesh(this.box, this.paper);
    backing.scale.set(2, 1, 0.06);
    backing.position.z = -0.032;
    const glow = new THREE.Mesh(this.plane, this.glowMat);
    glow.scale.set(2.08, 1.08, 1);
    glow.position.z = -0.04;
    const clip = new THREE.Group();
    clip.position.set(0, 0.5, 0.025);
    const body = new THREE.Mesh(this.box, this.brass);
    body.scale.set(0.48, 0.12, 0.09);
    clip.add(body);
    for (const x of [-0.13, 0.13]) {
      const ring = new THREE.Mesh(this.handle, this.brass);
      ring.position.set(x, 0.075, 0);
      ring.rotation.x = 1.15;
      clip.add(ring);
    }
    const deleteMesh = new THREE.Mesh(this.circle, this.deleteMat);
    deleteMesh.userData.ruleId = data.rule.ruleId;
    deleteMesh.position.set(0.81, 0.31, 0.01);
    deleteMesh.scale.setScalar(0.34);
    deleteMesh.renderOrder = 3;
    group.add(backing, face, glow, clip, deleteMesh);
    return {
      data, group, face, texture, clip, glow, deleteMesh, target: new THREE.Vector3(),
      size: 1, dropTime: 0, stateKey: '', isMus: false, dimmed: false,
    };
  }

  private paintCard(card: CardEntity, blueprint: boolean): void {
    const { rule, originLabel, originTone } = card.data;
    const options = {
      ruleId: rule.ruleId, description: rule.description, operator: rule.operator, originLabel, originTone,
      isMus: card.isMus, dimmed: card.dimmed, compact: !card.isMus && card.size < 0.72, blueprint,
    };
    const key = JSON.stringify(options);
    if (key === card.stateKey) return;
    card.stateKey = key;
    paintRuleCard(card.texture.image, options);
    card.texture.needsUpdate = true;
    card.face.material.color.setHex(card.dimmed ? 0x706762 : 0xffffff);
    card.glow.visible = card.deleteMesh.visible = card.isMus;
    card.clip.visible = !card.isMus;
  }

  setCards(update: RuleCardsUpdate): void {
    const incoming = new Set(update.cards.map(({ rule }) => rule.ruleId));
    for (const [id, card] of this.cards) {
      if (!incoming.has(id)) {
        this.disposeCard(card);
        this.cards.delete(id);
      }
    }
    const ids = new Set(update.musIds.filter(id => incoming.has(id)));
    const alarm = ids.size > 0 && (ids.size !== this.conflicts.length ||
      this.conflicts.some(card => !ids.has(card.data.rule.ruleId)));
    if (!ids.size) this.riseTime = 0;
    else if (alarm) this.riseTime = RISE_DURATION;
    if (!ids.has(this.hoveredDeleteRule ?? '')) this.hoveredDeleteRule = null;
    this.conflicts.length = this.deleteTargets.length = 0;
    const rackCards: CardEntity[] = [];
    this.lastBlueprint = update.blueprint;
    update.cards.forEach((data, index) => {
      const id = data.rule.ruleId;
      const existing = this.cards.get(id);
      const card = existing ?? this.createCard(data);
      card.data = data;
      this.cards.set(id, card);
      card.isMus = ids.has(id);
      card.dimmed = ids.size > 0 && !card.isMus;
      const parent = card.isMus ? this.focus : this.rack;
      if (parent !== card.group.parent) {
        parent.add(card.group);
        card.group.visible = false;
        card.dropTime = !existing && update.animateNew ? 0.56 + (index % 4) * 0.05 : 0;
      }
      if (ids.size) card.dropTime = 0;
      if (card.isMus) {
        this.conflicts.push(card);
        this.deleteTargets.push(card.deleteMesh);
      } else rackCards.push(card);
    });
    this.layoutRack(rackCards);
    this.layoutFocus();
    this.alignToCamera();
    if (alarm && !this.burstTime) this.callbacks.onChainAlarm?.();
  }

  private layoutRack(cards: CardEntity[]): void {
    this.rack.visible = cards.length > 0;
    const cols = cards.length <= 4 ? 1 : Math.max(2, Math.ceil(Math.sqrt(cards.length / 2.7)));
    const rows = Math.ceil(cards.length / cols);
    const size = Math.min(1, 3.34 / (cols * 2.1), 4.44 / Math.max(1, rows * 1.14));
    const w = cols * 2.1 * size + 0.28;
    const h = Math.max(1.65, rows * 1.14 * size + 0.36);
    this.rackBoard.scale.set(w, h, 0.14);
    this.rackBoard.position.z = -0.17;
    for (const trim of [this.top, this.bottom]) {
      trim.scale.set(w + 0.06, 0.055, 0.08);
      trim.position.set(0, (trim === this.top ? 1 : -1) * (h / 2 - 0.04), -0.08);
    }
    this.rackMat.color.setHex(this.conflicts.length ? 0x66534b : 0xbe8f62);
    this.brass.color.setHex(this.conflicts.length ? 0x695137 : 0xc59a4c);
    cards.forEach((card, i) => {
      card.size = size * (card.dimmed ? 0.92 : 1);
      card.target.set(
        (i % cols - (cols - 1) / 2) * size * 2.1,
        ((rows - 1) / 2 - Math.floor(i / cols)) * size * 1.14 - (card.dimmed ? 0.14 : 0),
        card.dimmed ? -0.025 : 0.04,
      );
      if (!card.group.visible) {
        card.group.position.copy(card.target);
        card.group.scale.setScalar(card.size);
        card.group.visible = true;
      }
      this.paintCard(card, this.lastBlueprint);
    });
  }

  private layoutFocus(): void {
    this.layoutAspect = this.camera.aspect;
    if (!this.burstTime) for (const link of this.links) link.mesh.visible = false;
    const count = this.conflicts.length;
    if (!count) return;
    let size = 0;
    let cols = 1;
    const maxWidth = 7.6 * this.layoutAspect - 0.66;
    for (let c = 1; c <= count; c++) {
      const rows = Math.ceil(count / c);
      const candidate = Math.min((maxWidth - (c - 1) * GAP) / (2 * c),
        (4.12 - (rows - 1) * GAP) / rows, 3.25);
      if (candidate > size) {
        size = candidate;
        cols = c;
      }
    }
    const rows = Math.ceil(count / cols);
    this.conflicts.forEach((card, i) => {
      const row = Math.floor(i / cols);
      const rowCount = Math.min(cols, count - row * cols);
      card.size = size;
      card.target.set((i % cols - (rowCount - 1) / 2) * (size * 2 + GAP),
        ((rows - 1) / 2 - row) * (size + GAP), 0);
      card.group.position.copy(card.target);
      card.group.rotation.set(0, 0, 0);
      card.group.scale.setScalar(size);
      card.group.visible = !this.burstTime;
      this.paintCard(card, this.lastBlueprint);
    });
    if (!this.burstTime) this.layoutChain(cols * (size * 2 + GAP) - GAP, rows * (size + GAP) - GAP);
  }

  private layoutChain(width: number, height: number): void {
    // 链节沿牌面外侧等距交错排列，仅在布局变化时采样。
    const x = width / 2;
    const y = height / 2;
    const r = 0.19;
    const path = new THREE.Path();
    path.moveTo(x + r, y);
    path.absarc(x, y, r, 0, Math.PI / 2, false);
    path.absarc(-x, y, r, Math.PI / 2, Math.PI, false);
    path.absarc(-x, -y, r, Math.PI, 1.5 * Math.PI, false);
    path.absarc(x, -y, r, 1.5 * Math.PI, 2 * Math.PI, false);
    path.closePath();
    const length = path.getLength();
    const count = Math.min(this.links.length, Math.ceil(length / 0.52) * 2);
    for (let i = 0; i < count; i++) {
      const link = this.links[i];
      const p = path.getPoint(i / count);
      const tangent = path.getTangent(i / count);
      link.mesh.position.set(p.x, p.y, 0);
      link.mesh.rotation.set(i % 2 ? 1.08 : -0.2, 0, tangent.angle(), 'ZYX');
      link.size.set(length / count / 0.215, 0.74, 0.74);
      link.mesh.scale.copy(link.size);
      link.mesh.visible = true;
    }
  }

  private alignToCamera(): void {
    const camera = this.camera;
    camera.updateWorldMatrix(true, false);
    const viewHeight = 2 / camera.projectionMatrix.elements[5];
    this.focus.quaternion.setFromRotationMatrix(camera.matrixWorld);
    const finalScale = viewHeight * FOCUS_DEPTH / 10;
    this.focus.scale.setScalar(finalScale);
    this.focus.position.set(-0.85 * camera.aspect * finalScale, finalScale * 0.1, -FOCUS_DEPTH).applyMatrix4(camera.matrixWorld);
    if (this.riseTime && !this.burstTime) {
      // 从棋盘近端的小牌组抬起，逐渐移到相机前；牌、链与删除按钮共用变换。
      const t = 1 - this.riseTime / RISE_DURATION;
      const progress = t * t * (3 - 2 * t);
      this.point.set(BOARD.centerX, BOARD.topY + 0.38, BOARD.centerZ + BOARD.depth * 0.37);
      this.focus.position.lerp(this.point, 1 - progress);
      this.focus.scale.setScalar(THREE.MathUtils.lerp(0.16, finalScale, progress));
    }
    if (!this.rack.visible) return;
    // 用棋盘投影右缘限制卡架宽度，避免窄屏或转动镜头时压住棋盘。
    let edge = -1;
    for (let i = 0; i < 4; i++) {
      this.point.set(BOARD.centerX + (i & 1 ? 1 : -1) * BOARD.width / 2, BOARD.topY,
        BOARD.centerZ + (i & 2 ? 1 : -1) * BOARD.depth / 2).project(camera);
      edge = Math.max(edge, this.point.x);
    }
    const depth = 8;
    const halfWidth = viewHeight * depth * camera.aspect / 2;
    const room = Math.max(0, 0.93 - edge) * halfWidth;
    const scale = Math.min(room / (this.rackBoard.scale.x + 0.16), viewHeight * depth * 0.48 / this.rackBoard.scale.y);
    this.rack.scale.setScalar(scale);
    this.rack.quaternion.copy(this.focus.quaternion);
    this.rack.position.set(0.96 * halfWidth - (this.rackBoard.scale.x + 0.16) * scale / 2,
      viewHeight * depth * 0.035, -depth).applyMatrix4(camera.matrixWorld);
  }

  pulseChain(): void {
    this.chainBoost = 1;
    if (this.conflicts.length && !this.burstTime) this.callbacks.onChainAlarm?.();
  }

  isSettled(): boolean {
    if (this.burstTime > 0 || this.riseTime > 0) return false;
    for (const card of this.cards.values()) {
      if (card.dropTime > 0 || card.group.position.distanceToSquared(card.target) > 1e-4) return false;
    }
    return true;
  }

  burstChain(ruleId: string): void {
    const card = this.cards.get(ruleId);
    if (!card?.isMus || this.burstTime) return;
    this.riseTime = 0;
    this.burstTime = BURST_DURATION;
    this.callbacks.onChainSnap?.();
    const ctx = this.shardCanvas.getContext('2d')!;
    ctx.clearRect(0, 0, 512, 256);
    ctx.drawImage(card.texture.image, 0, 0);
    this.shardTexture.needsUpdate = true;
    card.group.visible = false;
    this.hoveredDeleteRule = null;
    this.shards.forEach((shard, i) => {
      const cell = Math.floor(i / 2);
      const dx = (cell % 4 - 1.5) * 0.5;
      const dy = (Math.floor(cell / 4) - 0.5) * 0.5;
      shard.mesh.position.set(dx, dy, 0).multiplyScalar(card.size).add(card.target);
      shard.mesh.rotation.set(0, 0, 0);
      shard.size.setScalar(card.size);
      shard.mesh.scale.copy(shard.size);
      shard.mesh.visible = true;
      this.launch(shard, dx * 5, dy * 9);
    });
    for (const link of this.links) {
      if (link.mesh.visible) this.launch(link, link.mesh.position.x * 0.85, link.mesh.position.y * 1.25);
    }
  }

  private launch(piece: Fragment, x: number, y: number): void {
    piece.velocity.set(x + Math.random() * 3 - 1.5, y + Math.random() * 3, 0.5 + Math.random() * 2);
    piece.spin.randomDirection().multiplyScalar(5 + Math.random() * 8);
  }

  private updateBurst(dt: number): void {
    this.burstTime = Math.max(0, this.burstTime - dt);
    const k = this.burstTime / BURST_DURATION;
    this.chainMat.opacity = this.shardMat.opacity = Math.min(1, k * 1.6);
    for (const pool of [this.links, this.shards]) {
      for (const { mesh, velocity, spin, size } of pool) {
        if (!mesh.visible) continue;
        velocity.y -= 14 * dt;
        mesh.position.addScaledVector(velocity, dt);
        mesh.rotation.x += spin.x * dt;
        mesh.rotation.y += spin.y * dt;
        mesh.rotation.z += spin.z * dt;
        mesh.scale.copy(size).multiplyScalar(Math.sqrt(k));
        mesh.visible = k > 0;
      }
    }
    if (!this.burstTime) {
      this.chainMat.opacity = this.shardMat.opacity = 1;
      this.layoutFocus();
      this.alignToCamera();
      if (this.conflicts.length) {
        this.callbacks.onChainAlarm?.();
        this.callbacks.onDeleteReady?.();
      }
    }
  }

  update(dt: number, elapsed: number): void {
    if (!this.burstTime) {
      const wasRising = this.riseTime > 0;
      this.riseTime = Math.max(0, this.riseTime - dt);
      if (wasRising && this.riseTime === 0 && this.deleteTargets.length) this.callbacks.onDeleteReady?.();
    }
    this.alignToCamera();
    if (this.camera.aspect !== this.layoutAspect) this.layoutFocus();
    if (this.theme.isBlueprint !== this.lastBlueprint) {
      this.lastBlueprint = this.theme.isBlueprint;
      for (const card of this.cards.values()) this.paintCard(card, this.lastBlueprint);
    }
    const k = 1 - Math.exp(-dt * 11);
    for (const [id, card] of this.cards) {
      if (card.isMus) {
        const button = card.deleteMesh;
        const size = this.hoveredDeleteRule === id ? 0.39 : 0.34;
        button.scale.setScalar(button.scale.x + (size - button.scale.x) * k);
        continue;
      }
      const group = card.group;
      if (card.dropTime > 0) {
        card.dropTime = Math.max(0, card.dropTime - dt);
        const t = Math.min(1, card.dropTime / 0.56);
        group.position.copy(card.target);
        group.position.y += 3.6 * t * t;
        group.rotation.z = 0.12 * t;
        if (!card.dropTime) this.callbacks.onCardSlam?.();
      } else {
        group.position.lerp(card.target, k);
        group.rotation.z *= 1 - k;
      }
      group.scale.setScalar(group.scale.x + (card.size - group.scale.x) * k);
    }
    this.chainBoost = Math.max(0, this.chainBoost - dt * 1.8);
    this.glowMat.opacity = 0.5 + Math.sin(elapsed * 5.2) * 0.22;
    this.chainMat.emissiveIntensity = 0.95 + Math.sin(elapsed * 6.4) * 0.44 + this.chainBoost * 1.4;
    if (this.burstTime) this.updateBurst(dt);
    else if (this.conflicts.length) {
      // 整组轻微浮动，链条与命中区域同步。
      this.focus.translateY(Math.sin(elapsed * 1.7) * this.focus.scale.y * 0.024);
    }
  }

  getDeletePhase(): 'idle' | 'rising' | 'bursting' | 'ready' {
    if (this.burstTime > 0) return 'bursting';
    if (this.riseTime > 0) return 'rising';
    return this.deleteTargets.length ? 'ready' : 'idle';
  }

  handlePointer(ndc: THREE.Vector2, camera: THREE.Camera, raycaster: THREE.Raycaster): string | null {
    if (!this.deleteTargets.length || this.burstTime || this.riseTime) return null;
    this.focus.updateWorldMatrix(true, true);
    raycaster.setFromCamera(ndc, camera);
    return raycaster.intersectObjects(this.deleteTargets, false)[0]?.object.userData.ruleId ?? null;
  }

  setHoveredDelete(ruleId: string | null): void {
    this.hoveredDeleteRule = ruleId;
  }

  getDeleteButtonWorldPosition(ruleId: string): THREE.Vector3 | null {
    const card = this.cards.get(ruleId);
    if (!card?.isMus || this.burstTime) return null;
    return card.deleteMesh.getWorldPosition(new THREE.Vector3());
  }

  isConflictSettled(): boolean {
    return this.conflicts.length > 0 && !this.burstTime && this.riseTime <= 0;
  }

  getConflictScreenRect(canvasRect: DOMRect): { left: number; top: number; width: number; height: number } | null {
    if (!this.conflicts.length || this.burstTime) return null;
    this.focus.updateWorldMatrix(true, true);
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const card of this.conflicts) {
      if (!card.group.visible) continue;
      for (const x of [-1, 1]) {
        for (const y of [-0.5, 0.5]) {
          this.probe.set(x, y, 0).applyMatrix4(card.group.matrixWorld).project(this.camera);
          const sx = canvasRect.left + (this.probe.x * 0.5 + 0.5) * canvasRect.width;
          const sy = canvasRect.top + (-this.probe.y * 0.5 + 0.5) * canvasRect.height;
          left = Math.min(left, sx);
          right = Math.max(right, sx);
          top = Math.min(top, sy);
          bottom = Math.max(bottom, sy);
        }
      }
    }
    if (!Number.isFinite(left)) return null;
    return { left, top, width: right - left, height: bottom - top };
  }

  private disposeCard(card: CardEntity): void {
    card.group.removeFromParent();
    card.texture.dispose();
    card.face.material.dispose();
  }

  dispose(): void {
    this.rack.removeFromParent();
    this.focus.removeFromParent();
    for (const card of this.cards.values()) this.disposeCard(card);
    this.cards.clear();
    this.conflicts.length = this.deleteTargets.length = 0;
    for (const shard of this.shards) shard.mesh.geometry.dispose();
    for (const resource of [this.box, this.plane, this.circle, this.handle, this.linkGeometry,
      this.wood, this.rackMat, this.brass, this.paper, this.glowMat, this.deleteTexture,
      this.deleteMat, this.chainMat, this.shardTexture, this.shardMat]) resource.dispose();
    this.rack.clear();
    this.focus.clear();
    this.links.length = this.shards.length = 0;
  }
}
