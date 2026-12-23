import type { AxisModel, LegendSettingsModel, TooltipSettingsModel } from '@syncfusion/ej2-angular-charts';
import { PRISM_CHART_PALETTE_DARK, PRISM_CHART_PALETTE_LIGHT } from '../../../../shared/domain/palette';

/** ฟอนต์เดียวกันทุกกราฟ — ให้ตรงกับ UI ภาษาไทย */
export const CHART_FONT = 'Sarabun, Tahoma, sans-serif';

/** ความสูงมาตรฐานของการ์ดกราฟ เมื่อหน้าไม่ได้ล็อกความสูงตามเลย์เอาต์ */
export const CHART_HEIGHT = '320px';

const STANDARD_HEIGHTS = new Set(['240px', '260px', '280px', '300px', '320px', '340px']);

/** รวมความสูงที่ใกล้กันให้เหลือค่าเดียว คง 100% / เรดาร์ / ไดอะล็อกขยาย */
export function resolveChartHeight(height: string | undefined, fallback = CHART_HEIGHT): string {
  if (!height) return fallback;
  return STANDARD_HEIGHTS.has(height) ? CHART_HEIGHT : height;
}

export function chartGridColor(isDark: boolean): string {
  return isDark ? 'rgba(148, 163, 184, 0.24)' : 'rgba(100, 116, 139, 0.28)';
}

const COLUMN_CORNER = { topLeft: 8, topRight: 8, bottomLeft: 0, bottomRight: 0 };
const BAR_CORNER = { topLeft: 0, topRight: 8, bottomLeft: 0, bottomRight: 8 };

/** มุมแท่ง 8px — คอลัมน์ซ้อน/แท่งซ้อนมนเฉพาะชิ้นบนสุดของกอง */
export function chartCornerFor(
  type: string,
  index: number,
  series: readonly { type: string }[],
): object {
  if (type === 'Column' || type === 'Waterfall') return COLUMN_CORNER;
  if (type === 'Bar') return BAR_CORNER;
  if (type === 'StackingColumn' || type === 'StackingBar') {
    let last = -1;
    for (let i = 0; i < series.length; i++) {
      if (series[i].type === type) last = i;
    }
    if (index !== last) return {};
    return type === 'StackingColumn' ? COLUMN_CORNER : BAR_CORNER;
  }
  return {};
}

type ChartRole = 'imp' | 'rnd' | 'sup' | 'uxba' | 'done' | 'danger' | 'qa' | 'infra' | 'muted';

/** โทนกราฟ = แถวใน prismChartPalette (มืด/สว่าง) ไม่ย้อมแบรนด์และไม่ยุบ teal/cyan/violet/coral */
const ROLE_HEX: Record<ChartRole, { light: string; dark: string }> = {
  imp: { light: PRISM_CHART_PALETTE_LIGHT[0], dark: PRISM_CHART_PALETTE_DARK[0] },
  rnd: { light: PRISM_CHART_PALETTE_LIGHT[1], dark: PRISM_CHART_PALETTE_DARK[1] },
  sup: { light: PRISM_CHART_PALETTE_LIGHT[2], dark: PRISM_CHART_PALETTE_DARK[2] },
  uxba: { light: PRISM_CHART_PALETTE_LIGHT[3], dark: PRISM_CHART_PALETTE_DARK[3] },
  done: { light: PRISM_CHART_PALETTE_LIGHT[4], dark: PRISM_CHART_PALETTE_DARK[4] },
  danger: { light: PRISM_CHART_PALETTE_LIGHT[5], dark: PRISM_CHART_PALETTE_DARK[5] },
  qa: { light: PRISM_CHART_PALETTE_LIGHT[6], dark: PRISM_CHART_PALETTE_DARK[6] },
  infra: { light: PRISM_CHART_PALETTE_LIGHT[7], dark: PRISM_CHART_PALETTE_DARK[7] },
  muted: { light: '#64748b', dark: '#94a3b8' },
};

const HEX_ROLE: Record<string, ChartRole> = {
  '#2746b3': 'imp',
  '#3154cc': 'imp',
  '#3b60dc': 'imp',
  '#2e4fc8': 'imp',
  '#4c68e5': 'imp',
  '#3b82f6': 'imp',
  '#6382f6': 'imp',
  '#4f73f0': 'imp',
  '#60a5fa': 'imp',
  '#0d9488': 'rnd',
  '#14b8a6': 'rnd',
  '#2dd4bf': 'rnd',
  '#0f766e': 'rnd',
  '#f59e0b': 'sup',
  '#f0b429': 'sup',
  '#fbbf24': 'sup',
  '#d97706': 'sup',
  '#b45309': 'sup',
  '#7c3aed': 'uxba',
  '#a855f7': 'uxba',
  '#8b5cf6': 'uxba',
  '#6366f1': 'uxba',
  '#a78bfa': 'uxba',
  '#c084fc': 'uxba',
  '#10b981': 'done',
  '#54b054': 'done',
  '#22c55e': 'done',
  '#34d399': 'done',
  '#059669': 'done',
  '#16a34a': 'done',
  '#4ade80': 'done',
  '#e11d48': 'danger',
  '#ef4444': 'danger',
  '#d83b01': 'danger',
  '#f43f5e': 'danger',
  '#fb7185': 'danger',
  '#e35d6a': 'danger',
  '#f87171': 'danger',
  '#be123c': 'danger',
  '#0284c7': 'qa',
  '#06b6d4': 'qa',
  '#38bdf8': 'qa',
  '#0ea5e9': 'qa',
  '#ea580c': 'infra',
  '#f97316': 'infra',
  '#fb923c': 'infra',
  '#c2410c': 'infra',
  '#64748b': 'muted',
  '#94a3b8': 'muted',
};

function normalizeHex(color: string): string | null {
  const raw = color.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(raw)) return raw;
  if (/^#[0-9a-f]{3}$/.test(raw)) {
    return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`;
  }
  return null;
}

function rgbToHex(r: number, g: number, b: number): string {
  const h = (n: number) => n.toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

function hexToRgba(hex: string, alpha: number): string {
  const n = hex.slice(1);
  const r = parseInt(n.slice(0, 2), 16);
  const g = parseInt(n.slice(2, 4), 16);
  const b = parseInt(n.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** จับสีที่หน้าส่งมาให้ลงพาเลต Prism ของธีมปัจจุบัน สีที่ไม่รู้จักคงเดิม */
export function resolveChartFill(color: string | undefined, isDark: boolean): string | undefined {
  if (!color) return color;
  const trimmed = color.trim();
  const hex = normalizeHex(trimmed);
  if (hex && HEX_ROLE[hex]) {
    return ROLE_HEX[HEX_ROLE[hex]][isDark ? 'dark' : 'light'];
  }
  const rgba = trimmed.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (rgba) {
    const key = rgbToHex(Number(rgba[1]), Number(rgba[2]), Number(rgba[3]));
    const role = HEX_ROLE[key];
    if (role) {
      const base = ROLE_HEX[role][isDark ? 'dark' : 'light'];
      if (rgba[4] != null && rgba[4] !== '1') return hexToRgba(base, Number(rgba[4]));
      return base;
    }
  }
  return color;
}

export function resolveChartPalette(colors: readonly string[] | undefined, isDark: boolean): string[] | undefined {
  if (!colors) return undefined;
  return colors.map((color) => resolveChartFill(color, isDark) ?? color);
}

export function resolveMarker(marker: object | undefined, isDark: boolean): object {
  if (!marker || typeof marker !== 'object') return marker ?? {};
  const source = marker as Record<string, unknown>;
  const next: Record<string, unknown> = { ...source };
  if (typeof source['fill'] === 'string') {
    next['fill'] = resolveChartFill(source['fill'], isDark);
  }
  if (source['border'] && typeof source['border'] === 'object') {
    const border = source['border'] as Record<string, unknown>;
    next['border'] = {
      ...border,
      color: typeof border['color'] === 'string' ? resolveChartFill(border['color'], isDark) : border['color'],
    };
  }
  return next;
}

type AxisKind = 'category' | 'value' | 'radar';

function axisKind(axis: AxisModel, chart: 'radar' | 'cartesian', role: 'x' | 'y'): AxisKind {
  if (chart === 'radar') return 'radar';
  const valueType = axis.valueType;
  if (valueType === 'Category') return 'category';
  if (valueType === 'Double' || valueType === 'Logarithmic' || valueType === 'DateTime') return 'value';
  return role === 'x' ? 'category' : 'value';
}

function withFont(
  style: { fontFamily?: string; size?: string; color?: string; fontWeight?: string } | undefined,
  fallbackSize: string,
): { fontFamily: string; size: string; color?: string; fontWeight?: string } {
  return {
    size: style?.size || fallbackSize,
    color: style?.color,
    fontWeight: style?.fontWeight,
    fontFamily: CHART_FONT,
  };
}

/** เส้นกริดประ + ฟอนต์เดียวกัน โดยคง title, min/max, stripLines ของหน้า */
export function decorateChartAxis(
  axis: AxisModel,
  isDark: boolean,
  chart: 'radar' | 'cartesian',
  role: 'x' | 'y',
): AxisModel {
  const kind = axisKind(axis, chart, role);
  const grid = axis.majorGridLines ?? {};
  const majorGridLines =
    kind === 'radar'
      ? { width: grid.width ?? 1, dashArray: '4,4', color: chartGridColor(isDark) }
      : grid.width === 0
        ? { width: 0 }
        : kind === 'category'
          ? { width: 0 }
          : { width: 1, dashArray: '4,4', color: chartGridColor(isDark) };

  const stripLines = axis.stripLines?.map((line) => ({
    ...line,
    color: typeof line.color === 'string' ? resolveChartFill(line.color, isDark) : line.color,
    textStyle: line.textStyle
      ? {
          ...line.textStyle,
          fontFamily: CHART_FONT,
          color:
            typeof line.textStyle.color === 'string'
              ? resolveChartFill(line.textStyle.color, isDark)
              : line.textStyle.color,
        }
      : line.textStyle,
  }));

  return {
    ...axis,
    labelStyle: withFont(axis.labelStyle, '12px'),
    titleStyle: axis.title || axis.titleStyle ? withFont(axis.titleStyle, '12px') : axis.titleStyle,
    majorTickLines: axis.majorTickLines ?? { width: 0 },
    lineStyle: kind === 'radar' ? (axis.lineStyle ?? { width: 1 }) : (axis.lineStyle ?? { width: 0 }),
    majorGridLines,
    // Syncfusion defaults to BetweenTicks, which turns every radar label half a step away from its spoke.
    ...(kind === 'radar' && role === 'x' ? { labelPlacement: axis.labelPlacement ?? 'OnTicks' } : {}),
    ...(stripLines ? { stripLines } : {}),
  };
}

export function decorateChartLegend(extra: LegendSettingsModel | undefined, defaults: LegendSettingsModel): LegendSettingsModel {
  const textStyle = {
    size: '12px',
    ...(extra?.textStyle ?? {}),
    fontFamily: CHART_FONT,
  };
  return {
    ...defaults,
    ...(extra ?? {}),
    textStyle,
  };
}

export function decorateChartTooltip(
  extra: TooltipSettingsModel | undefined,
  defaults: TooltipSettingsModel,
): TooltipSettingsModel {
  const textStyle = {
    size: '12px',
    ...(extra?.textStyle ?? {}),
    fontFamily: CHART_FONT,
  };
  return {
    ...defaults,
    ...(extra ?? {}),
    textStyle,
  };
}
