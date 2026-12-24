import * as THREE from 'three';
import type { DomainVariable } from '../types/counterexample';
import type { ScenarioLayout } from './scenarioConfig';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  let current = '';
  const tokens = text.match(/[A-Za-z0-9_.+\-*/=<>≥≤]+|[\s\S]/g) ?? [];
  for (const token of tokens) {
    if (token === '\n') {
      lines.push(current);
      current = '';
      continue;
    }
    const next = current + token;
    if (ctx.measureText(next).width > maxWidth && current.length > 0) {
      lines.push(current.trimEnd());
      current = token.trimStart();
    } else {
      current = next;
    }
  }
  if (current.trim().length > 0) lines.push(current.trimEnd());
  return lines;
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const lines = wrapCanvasText(ctx, text, maxWidth);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1];
  while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
    last = last.slice(0, -1);
  }
  kept[maxLines - 1] = `${last}…`;
  return kept;
}

// ---------------------------------------------------------------------------
// 胡桃木桌面 / 木框
// ---------------------------------------------------------------------------

export function createWoodTexture(anisotropy = 4): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(20261224);

  const base = ctx.createLinearGradient(0, 0, size, size);
  base.addColorStop(0, '#4a2e1c');
  base.addColorStop(0.42, '#5d3b24');
  base.addColorStop(0.72, '#4c301d');
  base.addColorStop(1, '#3c2516');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);

  // 木板拼缝
  const planks = 4;
  for (let i = 0; i < planks; i += 1) {
    const y = (size / planks) * i;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,205,140,0.035)' : 'rgba(15,6,2,0.08)';
    ctx.fillRect(0, y, size, size / planks);
    ctx.strokeStyle = 'rgba(20,10,5,0.5)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, y + 1);
    ctx.lineTo(size, y + 1);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,220,170,0.07)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, y + 4);
    ctx.lineTo(size, y + 4);
    ctx.stroke();
  }

  // 木纹
  for (let i = 0; i < 190; i += 1) {
    const y0 = rand() * size;
    const amp = 4 + rand() * 16;
    const freq = 0.004 + rand() * 0.012;
    const phase = rand() * Math.PI * 2;
    ctx.beginPath();
    for (let x = -20; x <= size + 20; x += 16) {
      const y = y0 + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 3.1 + phase) * amp * 0.25;
      if (x === -20) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    const dark = rand() > 0.42;
    ctx.strokeStyle = dark
      ? `rgba(28,13,6,${0.05 + rand() * 0.14})`
      : `rgba(255,208,144,${0.03 + rand() * 0.08})`;
    ctx.lineWidth = 0.6 + rand() * 2.2;
    ctx.stroke();
  }

  // 木节
  for (let i = 0; i < 7; i += 1) {
    const cx = rand() * size;
    const cy = rand() * size;
    for (let ring = 0; ring < 5; ring += 1) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, 10 + ring * 9, 5 + ring * 4, rand() * 0.6 - 0.3, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(25,12,6,${0.16 - ring * 0.025})`;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }

  // 细颗粒
  for (let i = 0; i < 2600; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,220,170,0.028)' : 'rgba(0,0,0,0.04)';
    ctx.fillRect(x, y, 1 + rand() * 2, 1 + rand() * 2);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

// ---------------------------------------------------------------------------
// 棋盘台面（桌游 / 蓝图两套程序化贴图）
// ---------------------------------------------------------------------------

const BOARD_TEX_W = 1600;
const BOARD_TEX_H = 1000;
const LOCAL_HALF_W = 4.5;
const LOCAL_HALF_D = 2.8;

function bx(lx: number): number {
  return ((lx + LOCAL_HALF_W) / (LOCAL_HALF_W * 2)) * BOARD_TEX_W;
}
function bz(lz: number): number {
  return ((lz + LOCAL_HALF_D) / (LOCAL_HALF_D * 2)) * BOARD_TEX_H;
}
function bw(w: number): number {
  return (w / (LOCAL_HALF_W * 2)) * BOARD_TEX_W;
}
function bd(d: number): number {
  return (d / (LOCAL_HALF_D * 2)) * BOARD_TEX_H;
}

function statLabel(varId: string): string {
  const id = varId.toLowerCase();
  if (/gpa/.test(id)) return 'GPA 绩点';
  if (/paper/.test(id)) return '科研论文';
  if (/vol/.test(id)) return '志愿时长';
  if (/penalt/.test(id)) return '处分记录';
  return varId;
}

function tabletopText(text: string): string {
  return text.replace(/GPA\s*绩点|gpa_x10|GPA/gi, '绩点')
    .replace(/papers/g, '论文篇数').replace(/vol_hrs/g, '志愿时长').replace(/penalty/g, '处分记录')
    .replace(/capstone/g, '毕业设计').replace(/core/g, '核心课').replace(/elective/g, '选修课').replace(/lab/g, '实验课')
    .replace(/\bMUS\b/gi, '冲突规则').replace(/\bQED\b/gi, '验证通过')
    .replace(/\bAST\b/gi, '规则结构').replace(/\bCSP\b/gi, '规则检查')
    .replace(/Σ\s*|\b(?:SAT|UNSAT|LLM|SMT)\b/gi, '')
    .replace(/>=|≥/g, '至少').replace(/<=|≤/g, '最多').replace(/!=|≠/g, '不等于')
    .replace(/=+/g, '为').replace(/>/g, '超过').replace(/</g, '少于')
    .replace(/\*/g, '乘以').replace(/\+/g, '加').replace(/(\d)h\b/g, '$1小时')
    .replace(/D(\d+)/g, '第$1班').trim();
}

function drawTabletopBase(ctx: CanvasRenderingContext2D, blueprint: boolean): void {
  const rand = mulberry32(blueprint ? 88 : 77);
  if (blueprint) {
    const grad = ctx.createLinearGradient(0, 0, 0, BOARD_TEX_H);
    grad.addColorStop(0, '#0b2235');
    grad.addColorStop(0.55, '#081b2b');
    grad.addColorStop(1, '#06131f');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, BOARD_TEX_W, BOARD_TEX_H);

    // 工程网格
    ctx.save();
    for (let x = 0; x <= BOARD_TEX_W; x += 32) {
      ctx.strokeStyle = x % 160 === 0 ? 'rgba(255,179,71,0.16)' : 'rgba(120,200,255,0.06)';
      ctx.lineWidth = x % 160 === 0 ? 1.4 : 1;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, BOARD_TEX_H);
      ctx.stroke();
    }
    for (let y = 0; y <= BOARD_TEX_H; y += 32) {
      ctx.strokeStyle = y % 160 === 0 ? 'rgba(255,179,71,0.16)' : 'rgba(120,200,255,0.06)';
      ctx.lineWidth = y % 160 === 0 ? 1.4 : 1;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(BOARD_TEX_W, y);
      ctx.stroke();
    }
    ctx.restore();

    // 水平扫描线
    for (let y = 0; y < BOARD_TEX_H; y += 5) {
      ctx.fillStyle = 'rgba(120,210,255,0.025)';
      ctx.fillRect(0, y, BOARD_TEX_W, 1);
    }

    // 外框
    ctx.strokeStyle = 'rgba(255,179,71,0.9)';
    ctx.lineWidth = 6;
    roundRect(ctx, 26, 26, BOARD_TEX_W - 52, BOARD_TEX_H - 52, 26);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,179,71,0.4)';
    ctx.lineWidth = 2;
    roundRect(ctx, 44, 44, BOARD_TEX_W - 88, BOARD_TEX_H - 88, 20);
    ctx.stroke();

    // 角标
    ctx.strokeStyle = 'rgba(255,196,107,0.95)';
    ctx.lineWidth = 3;
    const corners: Array<[number, number, number, number]> = [
      [62, 62, 1, 1],
      [BOARD_TEX_W - 62, 62, -1, 1],
      [62, BOARD_TEX_H - 62, 1, -1],
      [BOARD_TEX_W - 62, BOARD_TEX_H - 62, -1, -1],
    ];
    for (const [cx, cy, sx, sy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * 70, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + sy * 70);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + sx * 12, cy + sy * 12, 4, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,196,107,0.9)';
      ctx.fill();
    }
    return;
  }

  // 桌游：羊皮纸 + 亚麻纤维
  const grad = ctx.createRadialGradient(
    BOARD_TEX_W * 0.48,
    BOARD_TEX_H * 0.42,
    120,
    BOARD_TEX_W * 0.5,
    BOARD_TEX_H * 0.5,
    BOARD_TEX_W * 0.72,
  );
  grad.addColorStop(0, '#f6ead2');
  grad.addColorStop(0.62, '#efdfc0');
  grad.addColorStop(1, '#dfc9a2');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, BOARD_TEX_W, BOARD_TEX_H);

  // 纸纤维
  for (let i = 0; i < 5200; i += 1) {
    const x = rand() * BOARD_TEX_W;
    const y = rand() * BOARD_TEX_H;
    const len = 2 + rand() * 10;
    const angle = rand() * Math.PI;
    ctx.strokeStyle =
      rand() > 0.5 ? 'rgba(120,86,48,0.055)' : 'rgba(255,252,240,0.09)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(angle) * len, y + Math.sin(angle) * len);
    ctx.stroke();
  }

  // 做旧斑点
  for (let i = 0; i < 34; i += 1) {
    const x = rand() * BOARD_TEX_W;
    const y = rand() * BOARD_TEX_H;
    const r = 20 + rand() * 90;
    const spot = ctx.createRadialGradient(x, y, 0, x, y, r);
    spot.addColorStop(0, `rgba(123,84,43,${0.035 + rand() * 0.05})`);
    spot.addColorStop(1, 'rgba(123,84,43,0)');
    ctx.fillStyle = spot;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 木纹边线
  ctx.strokeStyle = '#6f4c2f';
  ctx.lineWidth = 8;
  roundRect(ctx, 26, 26, BOARD_TEX_W - 52, BOARD_TEX_H - 52, 26);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(138,98,58,0.85)';
  ctx.lineWidth = 2.5;
  roundRect(ctx, 43, 43, BOARD_TEX_W - 86, BOARD_TEX_H - 86, 19);
  ctx.stroke();

  // 角落花纹
  const cornerPoints: Array<[number, number]> = [
    [72, 72],
    [BOARD_TEX_W - 72, 72],
    [72, BOARD_TEX_H - 72],
    [BOARD_TEX_W - 72, BOARD_TEX_H - 72],
  ];
  for (const [cx, cy] of cornerPoints) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = 'rgba(122,84,46,0.7)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 7, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(122,84,46,0.5)';
    ctx.fill();
    ctx.restore();
  }
}

function drawBoardHeader(
  ctx: CanvasRenderingContext2D,
  layout: ScenarioLayout,
  blueprint: boolean,
): void {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (blueprint) {
    ctx.fillStyle = 'rgba(255,196,107,0.96)';
    ctx.font = '700 58px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillText(layout.boardTitle, BOARD_TEX_W / 2, 104);
    ctx.font = '500 22px "Consolas", "Microsoft YaHei", monospace';
    ctx.fillStyle = 'rgba(140,214,255,0.78)';
    ctx.fillText(
      `// ${layout.boardSubtitle}  ·  LOGIC BLUEPRINT SCOPE`,
      BOARD_TEX_W / 2,
      154,
    );
    ctx.strokeStyle = 'rgba(255,179,71,0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(300, 180);
    ctx.lineTo(BOARD_TEX_W - 300, 180);
    ctx.stroke();
  } else {
    ctx.fillStyle = '#3b2514';
    ctx.font = '700 62px "STKaiti", "KaiTi", "Microsoft YaHei", serif';
    ctx.fillText(layout.boardTitle, BOARD_TEX_W / 2, 102);
    ctx.font = '500 23px "Microsoft YaHei", "PingFang SC", sans-serif';
    ctx.fillStyle = '#7c5a38';
    ctx.fillText(layout.boardSubtitle.replaceAll('×', '·').replace('综合分算式', '综合得分'), BOARD_TEX_W / 2, 154);

    // 标题饰线
    ctx.strokeStyle = 'rgba(122,84,46,0.65)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(330, 182);
    ctx.lineTo(BOARD_TEX_W / 2 - 26, 182);
    ctx.moveTo(BOARD_TEX_W / 2 + 26, 182);
    ctx.lineTo(BOARD_TEX_W - 330, 182);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(BOARD_TEX_W / 2, 182, 7, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(122,84,46,0.8)';
    ctx.fill();
  }
  ctx.restore();
}

function drawSlotBox(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  title: string,
  sub: string,
  blueprint: boolean,
): void {
  ctx.save();
  if (blueprint) {
    ctx.strokeStyle = 'rgba(255,179,71,0.75)';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([12, 8]);
    roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 18);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(255,179,71,0.3)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cx - w / 2, cy - h / 2 + 54);
    ctx.lineTo(cx + w / 2, cy - h / 2 + 54);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,196,107,0.92)';
    ctx.font = '600 31px "Consolas", "Microsoft YaHei", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, cx, cy - h / 2 + 31);
    ctx.strokeStyle = 'rgba(120,210,255,0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy + 16, Math.min(w, h) * 0.22, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - 18, cy + 16);
    ctx.lineTo(cx + 18, cy + 16);
    ctx.moveTo(cx, cy - 2);
    ctx.lineTo(cx, cy + 34);
    ctx.stroke();
    ctx.fillStyle = 'rgba(120,210,255,0.62)';
    ctx.font = '500 18px "Consolas", monospace';
    ctx.fillText(sub, cx, cy + h / 2 - 28);
  } else {
    ctx.fillStyle = 'rgba(255,250,238,0.55)';
    roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 20);
    ctx.fill();
    ctx.strokeStyle = 'rgba(116,78,42,0.55)';
    ctx.lineWidth = 3;
    roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 20);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(116,78,42,0.26)';
    ctx.lineWidth = 1.5;
    roundRect(ctx, cx - w / 2 + 10, cy - h / 2 + 10, w - 20, h - 20, 14);
    ctx.stroke();
    ctx.fillStyle = '#4a301b';
    ctx.font = '700 36px "STKaiti", "KaiTi", "Microsoft YaHei", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, cx, cy - h / 2 + 44);
    ctx.strokeStyle = 'rgba(116,78,42,0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx - w / 2 + 28, cy - h / 2 + 76);
    ctx.lineTo(cx + w / 2 - 28, cy - h / 2 + 76);
    ctx.stroke();
    // 目标落点虚线圆
    ctx.setLineDash([8, 7]);
    ctx.strokeStyle = 'rgba(116,78,42,0.5)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy + 16, Math.min(w, h) * 0.23, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(cx, cy + 16, 8, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(116,78,42,0.32)';
    ctx.fill();
    ctx.fillStyle = '#86633f';
    ctx.font = '500 23px "Microsoft YaHei", sans-serif';
    ctx.fillText(sub, cx, cy + h / 2 - 30);
  }
  ctx.restore();
}

function drawPedestalMark(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  blueprint: boolean,
): void {
  ctx.save();
  ctx.strokeStyle = blueprint ? 'rgba(255,179,71,0.55)' : 'rgba(116,78,42,0.45)';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawPodiumTopView(
  ctx: CanvasRenderingContext2D,
  layout: Extract<ScenarioLayout, { kind: 'scholarship' }>,
  blueprint: boolean,
): void {
  const colors = ['rgba(201,154,74,0.30)', 'rgba(170,170,172,0.22)', 'rgba(176,118,66,0.22)'];
  layout.podium.forEach((step, index) => {
    const cx = bx(step.x);
    const cy = bz(step.z);
    const w = bw(1.95 - index * 0.22);
    const h = bd(1.85 - index * 0.22);
    ctx.save();
    if (blueprint) {
      ctx.strokeStyle = index === 0 ? 'rgba(255,196,107,0.95)' : 'rgba(255,179,71,0.65)';
      ctx.lineWidth = index === 0 ? 3.5 : 2;
      roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 16);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,179,71,0.05)';
      ctx.fill();
      ctx.fillStyle = 'rgba(255,196,107,0.9)';
      ctx.font = '700 36px "Consolas", "Microsoft YaHei", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`RANK_${step.rank}`, cx, cy - h / 2 + 48);
      ctx.font = '600 24px "Consolas", "Microsoft YaHei", monospace';
      ctx.fillStyle = 'rgba(120,210,255,0.75)';
      ctx.fillText(step.label, cx, cy + h / 2 - 34);
    } else {
      ctx.fillStyle = colors[index] ?? colors[2];
      roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 18);
      ctx.fill();
      ctx.strokeStyle = 'rgba(110,74,40,0.55)';
      ctx.lineWidth = 3;
      roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 18);
      ctx.stroke();
      ctx.fillStyle = index === 0 ? '#8a611f' : '#5d4630';
      ctx.font = '700 34px "STKaiti", "KaiTi", "Microsoft YaHei", serif';
      ctx.textAlign = 'center';
      ctx.fillText(step.label, cx, cy - h / 2 + 44);
      // 月桂装饰
      ctx.strokeStyle = 'rgba(146,106,48,0.4)';
      ctx.lineWidth = 2;
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(cx + dir * (w * 0.28), cy + 18, 34, dir > 0 ? -0.8 : Math.PI - 0.8, dir > 0 ? 0.8 : Math.PI + 0.8);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(110,74,40,0.7)';
      ctx.font = '600 26px "STKaiti", "KaiTi", serif';
      ctx.fillText(`第${step.rank}名`, cx, cy + h / 2 - 34);
    }
    ctx.restore();
  });
}

function drawCreditTroughs(
  ctx: CanvasRenderingContext2D,
  layout: Extract<ScenarioLayout, { kind: 'credits' }>,
  blueprint: boolean,
): void {
  for (const trough of layout.troughs) {
    const cx = bx(trough.x);
    const cy = bz(trough.z);
    const w = bw(1.72);
    const h = bd(2.05);
    ctx.save();
    if (blueprint) {
      ctx.fillStyle = 'rgba(120,200,255,0.035)';
      roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 10);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,179,71,0.75)';
      ctx.lineWidth = 2.2;
      roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 10);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,196,107,0.92)';
      ctx.font = '600 31px "Consolas", "Microsoft YaHei", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(trough.label, cx, cy - h / 2 + 34);
      ctx.fillStyle = 'rgba(120,210,255,0.62)';
      ctx.font = '500 18px "Consolas", monospace';
      ctx.fillText(`UNIT / ${trough.unit}`, cx, cy + h / 2 - 26);
    } else {
      ctx.fillStyle = 'rgba(60,40,24,0.10)';
      roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 14);
      ctx.fill();
      ctx.strokeStyle = 'rgba(110,74,40,0.55)';
      ctx.lineWidth = 3;
      roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 14);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(110,74,40,0.20)';
      ctx.lineWidth = 1.5;
      for (let i = 1; i <= trough.maxBlocks; i += 1) {
        const y = cy + h / 2 - 24 - (i * (h - 84)) / trough.maxBlocks;
        ctx.beginPath();
        ctx.moveTo(cx - w / 2 + 16, y);
        ctx.lineTo(cx + w / 2 - 16, y);
        ctx.stroke();
      }
      ctx.fillStyle = '#4a301b';
      ctx.font = '700 38px "STKaiti", "KaiTi", "Microsoft YaHei", serif';
      ctx.textAlign = 'center';
      ctx.fillText(trough.label, cx, cy - h / 2 + 44);
      ctx.fillStyle = '#86633f';
      ctx.font = '500 22px "Microsoft YaHei", sans-serif';
      ctx.fillText(`每格 ${trough.unit} 学分`, cx, cy + h / 2 - 30);
    }
    ctx.restore();
  }
}

export function createBoardSurfaceTexture(
  layout: ScenarioLayout,
  variables: DomainVariable[],
  blueprint: boolean,
  anisotropy = 4,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = BOARD_TEX_W;
  canvas.height = BOARD_TEX_H;
  const ctx = canvas.getContext('2d')!;

  drawTabletopBase(ctx, blueprint);
  drawBoardHeader(ctx, layout, blueprint);

  if (layout.kind === 'schedule') {
    const boxW = bw(layout.slots.length > 4 ? 1.36 : 1.62);
    const boxH = bd(1.85);
    layout.slots.forEach((slot, index) => {
      drawSlotBox(
        ctx,
        bx(slot.x),
        bz(slot.z),
        boxW,
        boxH,
        blueprint ? `SLOT ${slot.varId}` : slot.label,
        blueprint ? 'CHIP_TARGET' : '筹码落点',
        blueprint,
      );
    });
    // 成员席
    const rowY = bz(1.78);
    ctx.save();
    ctx.strokeStyle = blueprint ? 'rgba(255,179,71,0.45)' : 'rgba(116,78,42,0.35)';
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 8]);
    roundRect(ctx, bx(-3.45), rowY - bd(0.55), bw(6.9), bd(1.1), 26);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = blueprint ? 'rgba(120,210,255,0.55)' : 'rgba(122,84,46,0.65)';
    ctx.font = blueprint
      ? '500 18px "Consolas", monospace'
      : '600 20px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(blueprint ? 'MEMBER_NODES' : '成员席', bx(-3.3), rowY - bd(0.6));
    ctx.restore();
    layout.pawnSpots.forEach((spot) => {
      drawPedestalMark(ctx, bx(spot.x), bz(spot.z), 52, blueprint);
    });
  } else if (layout.kind === 'scholarship') {
    drawPodiumTopView(ctx, layout, blueprint);
    const varIds = variables.map((variable) => variable.varId);
    layout.statPedestals.forEach((pedestal, index) => {
      const cx = bx(pedestal.x);
      const cy = bz(pedestal.z);
      const label = statLabel(varIds[index] ?? `变量 ${index + 1}`);
      ctx.save();
      if (blueprint) {
        ctx.strokeStyle = 'rgba(255,179,71,0.55)';
        ctx.lineWidth = 2;
        roundRect(ctx, cx - 122, cy - 74, 244, 148, 10);
        ctx.stroke();
        ctx.fillStyle = 'rgba(120,200,255,0.05)';
        ctx.fill();
        ctx.fillStyle = 'rgba(140,214,255,0.88)';
        ctx.font = '600 23px "Consolas", "Microsoft YaHei", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(label, cx, cy - 42);
        ctx.fillStyle = 'rgba(255,179,71,0.45)';
        ctx.font = '500 17px "Consolas", monospace';
        ctx.fillText('VALUE_PLATE', cx, cy + 46);
      } else {
        ctx.fillStyle = 'rgba(255,248,232,0.72)';
        roundRect(ctx, cx - 122, cy - 74, 244, 148, 12);
        ctx.fill();
        ctx.strokeStyle = 'rgba(110,74,40,0.55)';
        ctx.lineWidth = 2.5;
        roundRect(ctx, cx - 122, cy - 74, 244, 148, 12);
        ctx.stroke();
        ctx.fillStyle = '#5d4027';
        ctx.font = '700 26px "STKaiti", "KaiTi", "Microsoft YaHei", serif';
        ctx.textAlign = 'center';
        ctx.fillText(tabletopText(label), cx, cy - 42);
        ctx.strokeStyle = 'rgba(110,74,40,0.3)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(cx - 86, cy - 20);
        ctx.lineTo(cx + 86, cy - 20);
        ctx.stroke();
      }
      ctx.restore();
    });
  } else {
    drawCreditTroughs(ctx, layout, blueprint);
    // 学生席
    drawPedestalMark(ctx, bx(layout.pawnSpot.x), bz(layout.pawnSpot.z), 56, blueprint);
    // 总学分牌
    const cx = bx(layout.totalPlate.x);
    const cy = bz(layout.totalPlate.z);
    ctx.save();
    if (blueprint) {
      ctx.strokeStyle = 'rgba(255,179,71,0.7)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(cx, cy, 82, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,196,107,0.9)';
      ctx.font = '600 22px "Consolas", "Microsoft YaHei", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('Σ CREDITS', cx, cy - 12);
      ctx.fillStyle = 'rgba(120,210,255,0.6)';
      ctx.font = '500 17px "Consolas", monospace';
      ctx.fillText('SUM_NODE', cx, cy + 22);
    } else {
      ctx.fillStyle = 'rgba(255,248,232,0.78)';
      ctx.beginPath();
      ctx.arc(cx, cy, 82, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(110,74,40,0.6)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(110,74,40,0.28)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, 70, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#5d4027';
      ctx.font = '700 26px "STKaiti", "KaiTi", "Microsoft YaHei", serif';
      ctx.textAlign = 'center';
      ctx.fillText('总学分', cx, cy - 16);
      ctx.fillStyle = '#86633f';
      ctx.font = '500 18px "Microsoft YaHei", sans-serif';
      ctx.fillText('各科合计', cx, cy + 20);
    }
    ctx.restore();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

// ---------------------------------------------------------------------------
// 棋子表情贴图（平静 / 冒汗红脸 / 微笑绿标）
// ---------------------------------------------------------------------------

export type FaceMood = 'calm' | 'sweat' | 'smile';

export function createFaceTexture(mood: FaceMood): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  const cy = size / 2;
  const r = 112;

  // 贴纸白边
  ctx.beginPath();
  ctx.arc(cx, cy, r + 10, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,250,238,0.95)';
  ctx.fill();

  const palettes: Record<FaceMood, [string, string, string]> = {
    calm: ['#fff1d6', '#f3d7a8', '#2c1c12'],
    sweat: ['#ff9a7c', '#e0563f', '#3a130b'],
    smile: ['#dcf3cf', '#8fc47e', '#1f4423'],
  };
  const [light, dark, ink] = palettes[mood];
  const grad = ctx.createRadialGradient(cx - 24, cy - 30, 16, cx, cy, r);
  grad.addColorStop(0, light);
  grad.addColorStop(1, dark);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = 7;
  ctx.strokeStyle = mood === 'calm' ? '#b78c57' : mood === 'sweat' ? '#a8271d' : '#3e7a45';
  ctx.stroke();

  // 腮红
  if (mood !== 'calm') {
    ctx.fillStyle = mood === 'smile' ? 'rgba(255,150,120,0.45)' : 'rgba(255,235,210,0.35)';
    for (const sx of [-58, 58]) {
      ctx.beginPath();
      ctx.ellipse(cx + sx, cy + 24, 20, 12, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.lineCap = 'round';

  if (mood === 'smile') {
    // 弯弯笑眼
    ctx.lineWidth = 8;
    for (const sx of [-40, 40]) {
      ctx.beginPath();
      ctx.arc(cx + sx, cy - 8, 18, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
    }
    // 大笑嘴
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.arc(cx, cy + 14, 40, 0.14 * Math.PI, 0.86 * Math.PI);
    ctx.stroke();
    // 绿标
    ctx.beginPath();
    ctx.arc(cx + 78, cy - 78, 30, 0, Math.PI * 2);
    ctx.fillStyle = '#2f8a45';
    ctx.fill();
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#f4fff2';
    ctx.beginPath();
    ctx.moveTo(cx + 64, cy - 78);
    ctx.lineTo(cx + 75, cy - 66);
    ctx.lineTo(cx + 93, cy - 91);
    ctx.stroke();
    ctx.strokeStyle = ink;
  } else if (mood === 'sweat') {
    // 惊慌眉毛
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(cx - 58, cy - 42);
    ctx.lineTo(cx - 24, cy - 28);
    ctx.moveTo(cx + 58, cy - 42);
    ctx.lineTo(cx + 24, cy - 28);
    ctx.stroke();
    // 瞪眼
    for (const sx of [-38, 38]) {
      ctx.beginPath();
      ctx.ellipse(cx + sx, cy - 6, 16, 20, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#fffaf0';
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = ink;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + sx, cy - 2, 7, 0, Math.PI * 2);
      ctx.fillStyle = ink;
      ctx.fill();
    }
    // 波浪嘴
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(cx - 34, cy + 46);
    ctx.quadraticCurveTo(cx - 17, cy + 32, cx, cy + 46);
    ctx.quadraticCurveTo(cx + 17, cy + 60, cx + 34, cy + 46);
    ctx.stroke();
    // 汗滴
    for (const [dx, dy, s] of [
      [76, -52, 1],
      [90, -18, 0.7],
      [-84, -30, 0.62],
    ] as Array<[number, number, number]>) {
      ctx.save();
      ctx.translate(cx + dx, cy + dy);
      ctx.scale(s, s);
      ctx.beginPath();
      ctx.moveTo(0, -24);
      ctx.quadraticCurveTo(16, 0, 0, 14);
      ctx.quadraticCurveTo(-16, 0, 0, -24);
      ctx.fillStyle = '#5ec8ff';
      ctx.fill();
      ctx.strokeStyle = '#2d8fc4';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.restore();
    }
  } else {
    // 平静
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(cx - 58, cy - 38);
    ctx.lineTo(cx - 26, cy - 34);
    ctx.moveTo(cx + 58, cy - 38);
    ctx.lineTo(cx + 26, cy - 34);
    ctx.stroke();
    for (const sx of [-38, 38]) {
      ctx.beginPath();
      ctx.ellipse(cx + sx, cy - 6, 11, 14, 0, 0, Math.PI * 2);
      ctx.fillStyle = ink;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx + sx - 3, cy - 11, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = '#fff6e6';
      ctx.fill();
    }
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(cx - 22, cy + 44);
    ctx.quadraticCurveTo(cx, cy + 55, cx + 22, cy + 44);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

// ---------------------------------------------------------------------------
// 名牌 / 数值牌 / 筹码面
// ---------------------------------------------------------------------------

export function paintNamePlate(
  canvas: HTMLCanvasElement,
  name: string,
  accent: string,
  blueprint: boolean,
): void {
  const ctx = canvas.getContext('2d')!;
  const { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  if (blueprint) {
    ctx.fillStyle = 'rgba(7,23,37,0.88)';
    roundRect(ctx, 4, 4, w - 8, h - 8, 16);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,179,71,0.85)';
    ctx.lineWidth = 3;
    roundRect(ctx, 4, 4, w - 8, h - 8, 16);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,196,107,0.95)';
    ctx.font = '700 40px "Consolas", "Microsoft YaHei", monospace';
  } else {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#4f3220');
    grad.addColorStop(1, '#2e1b10');
    ctx.fillStyle = grad;
    roundRect(ctx, 4, 4, w - 8, h - 8, 18);
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    roundRect(ctx, 5, 5, w - 10, h - 10, 17);
    ctx.stroke();
    ctx.fillStyle = '#fdf0d5';
    ctx.font = '700 42px "STKaiti", "KaiTi", "Microsoft YaHei", serif';
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let label = name;
  if (name.length > 6) label = `${name.slice(0, 6)}…`;
  ctx.fillText(label, w / 2, h / 2 + 2);
}

export function createNamePlateTexture(
  name: string,
  accent: string,
  blueprint = false,
): { texture: THREE.CanvasTexture; canvas: HTMLCanvasElement } {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 92;
  paintNamePlate(canvas, name, accent, blueprint);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return { texture, canvas };
}

export function paintValuePlate(
  canvas: HTMLCanvasElement,
  label: string,
  value: string,
  tone: 'normal' | 'danger' | 'good' | 'gold',
  blueprint: boolean,
): void {
  const ctx = canvas.getContext('2d')!;
  const { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  if (blueprint) {
    ctx.fillStyle = 'rgba(8,27,43,0.94)';
    roundRect(ctx, 4, 4, w - 8, h - 8, 12);
    ctx.fill();
    ctx.strokeStyle =
      tone === 'danger' ? 'rgba(255,92,74,0.95)' : 'rgba(255,179,71,0.85)';
    ctx.lineWidth = 4;
    roundRect(ctx, 4, 4, w - 8, h - 8, 12);
    ctx.stroke();
    ctx.fillStyle = 'rgba(140,214,255,0.85)';
    ctx.font = '600 26px "Consolas", "Microsoft YaHei", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(label, w / 2, 36);
    ctx.fillStyle = tone === 'danger' ? '#ff8b78' : '#ffc46b';
    ctx.font = '700 50px "Consolas", monospace';
    ctx.fillText(value, w / 2, 94);
    return;
  }

  const bg =
    tone === 'danger'
      ? ['#fbe0d4', '#eebba8']
      : tone === 'good'
        ? ['#e4f2da', '#c4dfb4']
        : tone === 'gold'
          ? ['#fbecc4', '#e8c983']
          : ['#fff6e2', '#efdcb8'];
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, bg[0]);
  grad.addColorStop(1, bg[1]);
  ctx.fillStyle = grad;
  roundRect(ctx, 5, 5, w - 10, h - 10, 14);
  ctx.fill();
  ctx.strokeStyle = tone === 'danger' ? '#a53225' : '#7c5a35';
  ctx.lineWidth = 4;
  roundRect(ctx, 5, 5, w - 10, h - 10, 14);
  ctx.stroke();

  ctx.fillStyle = '#614226';
  ctx.font = '700 28px "STKaiti", "KaiTi", "Microsoft YaHei", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(tabletopText(label), w / 2, 36);
  value = tabletopText(value);
  ctx.fillStyle = tone === 'danger' ? '#9e2b1f' : tone === 'good' ? '#2d6a3c' : '#3f2817';
  let valueFont = 54;
  ctx.font = `700 ${valueFont}px "Consolas", "Microsoft YaHei", monospace`;
  while (valueFont > 26 && ctx.measureText(value).width > w - 36) {
    valueFont -= 3;
    ctx.font = `700 ${valueFont}px "Consolas", "Microsoft YaHei", monospace`;
  }
  ctx.fillText(value, w / 2, 100);
}

export function paintTokenFace(
  canvas: HTMLCanvasElement,
  text: string,
  bg: string,
  fg: string,
  ring: string,
): void {
  const ctx = canvas.getContext('2d')!;
  const { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, w / 2 - 8, 0, Math.PI * 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.lineWidth = 12;
  ctx.strokeStyle = ring;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, w / 2 - 28, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = fg;
  ctx.font = '700 86px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + 4);
}

export interface RuleCardPaintOptions {
  ruleId: string;
  description: string;
  originLabel: string;
  originTone: 'initial' | 'patch' | 'custom' | 'over';
  isMus: boolean;
  dimmed: boolean;
  blueprint: boolean;
  compact: boolean;
  operator: string;
}

const ORIGIN_COLORS: Record<RuleCardPaintOptions['originTone'], string> = {
  initial: '#a3763a',
  patch: '#3e7c55',
  custom: '#3f6f9a',
  over: '#a53225',
};

// 不同场景复用规则编号；按原文匹配，避免给同编号的自定义规则套错诉求。
const tabletopDemands = new Map<string, [string, string]>([
  ['D1 必须由资深成员 (Alice 或 Bob) 值班', ['第一班只能选', 'Alice 或 Bob']],
  ['Alice 最多值班 3 次', ['Alice 值班', '最多三次']],
  ['D5 不能由 Alice 值班', ['第五班', '不能排 Alice']],
  ['每位成员最多值班 2 次', ['每人值班', '最多两次']],
  ['每位成员至少值班 1 次', ['每人值班', '至少一次']],
  ['严禁同一人连续两班值守', ['相邻两班', '不能是同一人']],
  ['D1-D4 期间 Alice 出差不可值班', ['第一至四班', '不能排 Alice']],
  ['综合加权分 >= 80 即可获一等奖学金', ['一等奖学金', '综合分至少80分']],
  ['学生时间精力物理上限: papers*80 + vol_hrs <= 300', ['每篇论文算80小时', '加上志愿最多300小时']],
  ['GPA 必须 >= 3.5', ['绩点', '至少3.5']],
  ['严禁存在处分记录', ['评奖学生', '不能有处分记录']],
  ['至少发表 1 篇科研成果', ['科研成果', '至少发表一篇']],
  ['必须同时满足 papers >= 3 且志愿时长 >= 100h', ['论文至少三篇', '还要志愿满100小时']],
  ['总学分 >= 20 即可毕业', ['毕业总学分', '至少20分']],
  ['每学期修读上限: core + elective + lab <= 26', ['每学期三类课合计', '最多26学分']],
  ['核心课学分 >= 12', ['核心课', '至少12学分']],
  ['必须完成毕业设计', ['毕业设计', '必须完成']],
  ['实验学分 >= 4', ['实验课', '至少4学分']],
  ['通识选修课学分必须 >= 12', ['通识选修课', '至少12学分']],
]);

function drawRuleBody(ctx: CanvasRenderingContext2D, options: RuleCardPaintOptions): void {
  const plain = options.description.replace(/^(?:补丁\d+|过度约束)[:：]\s*/, '');
  const demand = !options.blueprint && tabletopDemands.get(plain.replace(/ \((?:gpa_x10|penalty|papers|capstone).*\)$/, ''));
  if (demand) {
    const width = ctx.canvas.width - 82;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 44px "Microsoft YaHei", sans-serif';
    ctx.fillText(demand[0], ctx.canvas.width / 2, 127, width);
    ctx.fillStyle = options.isMus ? '#ffd2ae' : '#f9dc88';
    roundRect(ctx, 44, 160, width, 68, 12);
    ctx.fill();
    ctx.font = '800 52px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = options.isMus ? '#951f16' : '#5b310f';
    ctx.fillText(demand[1], ctx.canvas.width / 2, 195, width - 16);
    return;
  }
  const description = options.blueprint ? options.description : tabletopText(plain);
  const width = ctx.canvas.width - 76;
  const height = ctx.canvas.height - 123;
  let size = options.isMus ? 52 : options.compact ? 46 : 42;
  let lines: string[];
  let pitch: number;
  do {
    ctx.font = `700 ${size}px "Microsoft YaHei", "PingFang SC", sans-serif`;
    pitch = Math.round(size * 1.18);
    lines = wrapCanvasText(ctx, description, width);
    if (lines.length * pitch <= height) break;
    if (size <= 22) {
      lines = fitText(ctx, description, width, Math.floor(height / pitch));
      break;
    }
    size -= 2;
  } while (true);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const center = 96 + height / 2;
  lines.forEach((line, i) => {
    ctx.fillText(line, ctx.canvas.width / 2, center + (i - (lines.length - 1) / 2) * pitch, width);
  });
}

export function paintRuleCard(canvas: HTMLCanvasElement, options: RuleCardPaintOptions): void {
  const ctx = canvas.getContext('2d')!;
  const { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  const accent = ORIGIN_COLORS[options.originTone];

  if (options.blueprint) {
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#0d2639');
    grad.addColorStop(1, '#071a2a');
    ctx.fillStyle = grad;
    roundRect(ctx, 6, 6, w - 12, h - 12, 18);
    ctx.fill();
    ctx.strokeStyle = options.isMus ? 'rgba(255,96,76,0.98)' : 'rgba(255,179,71,0.82)';
    ctx.lineWidth = options.isMus ? 7 : 4;
    roundRect(ctx, 8, 8, w - 16, h - 16, 16);
    ctx.stroke();
    // 工程角标
    ctx.strokeStyle = 'rgba(120,210,255,0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(24, 44);
    ctx.lineTo(24, 24);
    ctx.lineTo(52, 24);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,196,107,0.96)';
    ctx.font = '700 42px "Consolas", "Microsoft YaHei", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(options.ruleId, 38, 34, 152);
    ctx.fillStyle = options.isMus ? '#ff8b78' : 'rgba(120,210,255,0.85)';
    ctx.font = '600 24px "Consolas", "Microsoft YaHei", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(options.isMus ? `MUS · ${options.operator}` : options.operator, w - (options.isMus ? 112 : 34), 40, 200);
    ctx.fillStyle = options.isMus ? '#ffd0c4' : 'rgba(225,238,248,0.92)';
    drawRuleBody(ctx, options);
    return;
  }

  // 实体纸质规则卡
  const paper = ctx.createLinearGradient(0, 0, 0, h);
  paper.addColorStop(0, '#fbf3e1');
  paper.addColorStop(0.55, '#f4e7cc');
  paper.addColorStop(1, '#ead8b6');
  ctx.fillStyle = paper;
  roundRect(ctx, 4, 4, w - 8, h - 8, 18);
  ctx.fill();

  // 纸纤维
  const rand = mulberry32(options.ruleId.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 7));
  for (let i = 0; i < 260; i += 1) {
    ctx.strokeStyle = rand() > 0.5 ? 'rgba(120,86,48,0.07)' : 'rgba(255,255,245,0.16)';
    ctx.lineWidth = 1;
    const x = 20 + rand() * (w - 40);
    const y = 20 + rand() * (h - 40);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + rand() * 10 - 5, y + rand() * 4 - 2);
    ctx.stroke();
  }

  // 彩色侧边
  ctx.fillStyle = accent;
  roundRect(ctx, 4, 4, 22, h - 8, 12);
  ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.fillRect(24, 18, 2, h - 36);

  // 边框
  ctx.strokeStyle = options.isMus ? '#b62f24' : 'rgba(112,78,44,0.72)';
  ctx.lineWidth = options.isMus ? 8 : 4;
  roundRect(ctx, 8, 8, w - 16, h - 16, 15);
  ctx.stroke();
  if (options.isMus) {
    ctx.strokeStyle = 'rgba(255,205,120,0.8)';
    ctx.lineWidth = 2;
    roundRect(ctx, 17, 17, w - 34, h - 34, 10);
    ctx.stroke();
  }

  // 编号
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(66, 52, 26, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff8e8';
  ctx.font = '700 25px "Consolas", "Microsoft YaHei", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const idText = options.ruleId.match(/^[A-Za-z]?\d{1,3}$/)?.[0] ?? options.ruleId.match(/\d+$/)?.[0] ?? '规';
  ctx.fillText(idText, 66, 54, 44);

  // 来源标签
  ctx.font = '600 24px "Microsoft YaHei", "PingFang SC", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = accent;
  ctx.fillText(tabletopText(options.originLabel), 104, 53, 154);
  ctx.fillStyle = options.isMus ? '#a53225' : '#7c5a35';
  ctx.font = '700 28px "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(options.isMus ? '互相冲突' : '规则卡', w - (options.isMus ? 112 : 38), 53);

  ctx.fillStyle = '#352214';
  drawRuleBody(ctx, options);
  ctx.strokeStyle = 'rgba(112,78,44,0.28)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(40, 88);
  ctx.lineTo(w - (options.isMus ? 112 : 40), 88);
  ctx.stroke();

  if (options.dimmed) {
    ctx.fillStyle = 'rgba(56,40,28,0.42)';
    roundRect(ctx, 4, 4, w - 8, h - 8, 18);
    ctx.fill();
  }
}
