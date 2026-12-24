import type { DomainValue, PresetPayload } from '../types/counterexample';

export type SceneKind = 'schedule' | 'scholarship' | 'credits';

export interface MemberVisual {
  name: string;
  color: string;
  colorHex: number;
}

export interface ScheduleLayout {
  kind: 'schedule';
  slots: Array<{ varId: string; label: string; x: number; z: number }>;
  pawnSpots: Array<{ x: number; z: number }>;
  boardTitle: string;
  boardSubtitle: string;
}

export interface ScholarshipLayout {
  kind: 'scholarship';
  podium: Array<{ x: number; z: number; height: number; label: string; rank: string }>;
  statPedestals: Array<{ x: number; z: number }>;
  coinTarget: { x: number; z: number; baseY: number };
  boardTitle: string;
  boardSubtitle: string;
}

export interface CreditsLayout {
  kind: 'credits';
  troughs: Array<{ key: string; label: string; x: number; z: number; unit: number; maxBlocks: number }>;
  pawnSpot: { x: number; z: number };
  totalPlate: { x: number; z: number };
  boardTitle: string;
  boardSubtitle: string;
}

export type ScenarioLayout = ScheduleLayout | ScholarshipLayout | CreditsLayout;

/** 沙盘棋盘在世界坐标中的物理尺寸与位置（一套棋盘适配三套场景）。 */
export const BOARD = {
  centerX: -1.05,
  centerZ: 0.18,
  width: 9.0,
  depth: 5.6,
  thickness: 0.42,
  topY: 0.46,
} as const;

export const MEMBER_COLORS: MemberVisual[] = [
  { name: '', color: '#c96b3a', colorHex: 0xc96b3a },
  { name: '', color: '#3f7ea8', colorHex: 0x3f7ea8 },
  { name: '', color: '#7d5aa6', colorHex: 0x7d5aa6 },
  { name: '', color: '#b9853c', colorHex: 0xb9853c },
  { name: '', color: '#4f9a94', colorHex: 0x4f9a94 },
  { name: '', color: '#a25a80', colorHex: 0xa25a80 },
];

export function detectSceneKind(preset: PresetPayload): SceneKind {
  const ids = preset.variables.map((v) => v.varId.toLowerCase());
  const joined = ids.join(' ');
  if (/gpa|paper|penalty|vol|scholar|score/.test(joined)) return 'scholarship';
  if (/core|elective|lab|capstone|credit/.test(joined)) return 'credits';
  if (/^d\d+$/.test(ids[0] ?? '') || /shift|duty|s\d+/.test(joined)) return 'schedule';
  const stringDominant = preset.variables.every((v) => v.domain.every((value) => typeof value === 'string'));
  return stringDominant ? 'schedule' : 'scholarship';
}

export function listScheduleMembers(preset: PresetPayload): string[] {
  const seen: string[] = [];
  for (const variable of preset.variables) {
    if (!variable.domain.every((value) => typeof value === 'string')) continue;
    for (const value of variable.domain) {
      const name = String(value);
      if (!seen.includes(name)) seen.push(name);
    }
  }
  return seen;
}

export function memberVisual(name: string, index: number): MemberVisual {
  const palette = MEMBER_COLORS[index % MEMBER_COLORS.length];
  return { name, color: palette.color, colorHex: palette.colorHex };
}

export function buildScenarioLayout(preset: PresetPayload, kind: SceneKind): ScenarioLayout {
  if (kind === 'schedule') {
    const shiftVars = preset.variables.filter((variable) =>
      variable.domain.every((value) => typeof value === 'string'),
    );
    const vars = shiftVars.length > 0 ? shiftVars : preset.variables;
    const count = Math.max(1, Math.min(vars.length, 6));
    const slots = Array.from({ length: count }, (_, index) => {
      const span = count === 1 ? 0 : 6.6;
      const x = count === 1 ? 0 : -span / 2 + (span / (count - 1)) * index;
      const varDef = vars[index];
      return {
        varId: varDef?.varId ?? `D${index + 1}`,
        label: `第 ${index + 1} 班`,
        x,
        z: -0.62,
      };
    });
    const members = listScheduleMembers(preset);
    const pawnCount = Math.max(1, Math.min(members.length, 6));
    const pawnSpan = Math.min(6.6, Math.max(0, (pawnCount - 1) * 1.7));
    const pawnSpots = Array.from({ length: pawnCount }, (_, index) => ({
      x: pawnCount === 1 ? 0 : -pawnSpan / 2 + (pawnSpan / (pawnCount - 1)) * index,
      z: 1.78,
    }));
    return {
      kind: 'schedule',
      slots,
      pawnSpots,
      boardTitle: '社团排班',
      boardSubtitle: '每枚筹码代表一班，看看谁值班最多',
    };
  }

  if (kind === 'scholarship') {
    return {
      kind: 'scholarship',
      podium: [
        { x: 0, z: -0.28, height: 0.62, label: '一等奖学金', rank: '1' },
        { x: -1.65, z: 0.38, height: 0.34, label: '二等奖学金', rank: '2' },
        { x: 1.65, z: 0.38, height: 0.22, label: '三等奖学金', rank: '3' },
      ],
      statPedestals: [
        { x: -3.05, z: 1.65 },
        { x: -1.02, z: 1.65 },
        { x: 1.02, z: 1.65 },
        { x: 3.05, z: 1.65 },
      ],
      coinTarget: { x: 0, z: -0.28, baseY: 0.9 },
      boardTitle: '奖学金评选',
      boardSubtitle: '每枚金币代表 50 小时志愿服务',
    };
  }

  return {
    kind: 'credits',
    troughs: [
      { key: 'core', label: '核心课', x: -3.2, z: -0.35, unit: 4, maxBlocks: 4 },
      { key: 'elective', label: '选修课', x: -1.07, z: -0.35, unit: 4, maxBlocks: 4 },
      { key: 'lab', label: '实验课', x: 1.07, z: -0.35, unit: 2, maxBlocks: 3 },
      { key: 'capstone', label: '毕业设计', x: 3.2, z: -0.35, unit: 1, maxBlocks: 1 },
    ],
    pawnSpot: { x: 0, z: 1.95 },
    totalPlate: { x: 3.0, z: 1.72 },
    boardTitle: '毕业资格',
    boardSubtitle: '学分凑够了，必修课也修完了吗？',
  };
}

export function memberColorMap(preset: PresetPayload): Map<string, MemberVisual> {
  const members = listScheduleMembers(preset);
  const map = new Map<string, MemberVisual>();
  members.forEach((name, index) => map.set(name, memberVisual(name, index)));
  return map;
}

export function domainNumbers(variable: { domain: DomainValue[] }): number[] {
  return variable.domain.filter((value): value is number => typeof value === 'number');
}
