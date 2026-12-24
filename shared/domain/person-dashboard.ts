import { KpiExplanation } from './kpi-meaning';
import { displayDate, displayMonthLabel } from './date-display';
import { Person, Ticket, Track, TrackCode, WorkCategory, normalizeTrack, trackShortLabel } from './models';
import { CATEGORY_LABELS, todayInBangkok, workflowStatusOf } from './workflow';
import { chartPeriodScoreOptions } from './kpi-snapshot';
import {
  DEFAULT_TRACK_WEIGHTS,
  INDEX_TARGET,
  PersonScore,
  ResearchParts,
  ScoreTicketOptions,
  TrackWeights,
  WEEKLY_QUOTA,
  formatMd,
  formatPercent,
  scorePerson,
  scoreTicket,
} from './scoring';

/** Effort and quality bars look at this many most recent closed tickets. */
export const RECENT_CLOSED_LIMIT = 12;

export interface SelfTrendPoint {
  /** YYYY-MM */
  monthKey: string;
  month: string;
  index: number;
  target: number;
}

export interface EffortBar {
  id: string;
  label: string;
  estimateMd: number;
  actualMd: number;
}

export interface SharePoint {
  x: string;
  y: number;
  text: string;
}

export interface QualityBar {
  id: string;
  label: string;
  reviewRounds: number;
  reopenCount: number;
}

export interface PersonWorkRow {
  id: string;
  title: string;
  type: string;
  size: string;
  status: string;
  priorityLabel: string;
  estimateMd: number;
  actualMd: number;
  weekOffsetLabel: string;
  reviewRounds: number;
  reopenCount: number;
  score: number | null;
  dueOnLabel: string;
  unplannedLabel: string;
}

export type PersonFormulaId = 'Implement' | 'RD' | 'QA' | 'UXBA' | 'SUP' | 'INFRA';

export interface PersonDashboardView {
  found: boolean;
  id: string;
  name: string;
  role: string;
  level: string;
  trackLabel: string;
  quota: number;
  index: number;
  indexLabel: string;
  target: number;
  formulaId: PersonFormulaId;
  formula: string;
  calculation: string;
  quarterText: string;
  trend: SelfTrendPoint[];
  kpis: KpiExplanation[];
  effortBars: EffortBar[];
  slipShare: SharePoint[];
  categoryShare: SharePoint[];
  qualityBars: QualityBar[];
  openWork: PersonWorkRow[];
  closedWork: PersonWorkRow[];
  openCount: number;
  closedCount: number;
}

type DeliveryTrack = Exclude<TrackCode, 'RND'>;

/** Weights (%) of each delivery track's index, as scorePerson computes it. R&D has its own parts below. */
const DELIVERY_WEIGHTS: Record<DeliveryTrack, { weighted: number; plan: number; accuracy: number; quality: number }> = {
  IMP: { weighted: 50, plan: 20, accuracy: 15, quality: 15 },
  QA: { weighted: 40, plan: 15, accuracy: 25, quality: 20 },
  UXBA: { weighted: 25, plan: 15, accuracy: 40, quality: 20 },
  SUP: { weighted: 45, plan: 20, accuracy: 15, quality: 20 },
  INFRA: { weighted: 40, plan: 15, accuracy: 20, quality: 25 },
};

function deliveryFormula(track: DeliveryTrack): string {
  const w = DELIVERY_WEIGHTS[track];
  const plan =
    track === 'QA'
      ? 'คะแนน DoD (ไม่มีใบที่ผ่าน DoD ใช้ปิดตามแผน เพดาน 100)'
      : 'ปิดตามแผน (MD ที่ปิดเทียบโควตาของสัปดาห์เดียวกัน เพดาน 100)';
  return `สูตร ${trackShortLabel(track)}: คะแนนถ่วง ${w.weighted}% + ${plan} ${w.plan}% + สัดส่วนความแม่น ${w.accuracy}% + คุณภาพจาก rework ${w.quality}%`;
}

const NO_SPIKE = 'ไม่มีใบ Spike ที่กรอกข้อมูล time-box หรือใบลูก';
const NO_FEATURE = 'ไม่มี Feature/CR ที่ปิดในช่วงนี้';

/** The R&D parts behind this score; before f2026.12.4 every part counted. */
function researchPartsOf(score: PersonScore): ResearchParts {
  return score.research ?? { ...DEFAULT_TRACK_WEIGHTS.research, allClosed: false };
}

function weightPct(weight: number): string {
  return `${round1(weight * 100)}%`;
}

function researchFormula(score: PersonScore): string {
  const w = researchPartsOf(score);
  const parts = [`${w.allClosed ? 'คะแนนถ่วงทุกใบที่ปิด' : 'คะแนน Feature/CR ที่ผ่าน DoD'} ${weightPct(w.dod)}`];
  const left: string[] = [];
  if (w.spike > 0) parts.push(`คุณภาพ Spike ${weightPct(w.spike)}`);
  else left.push(`Spike (${NO_SPIKE})`);
  if (w.outcome > 0) parts.push(`MD ที่รับเข้าต่อ MD ที่วางไว้ ${weightPct(w.outcome)}`);
  else if (w.allClosed) left.push(`MD ที่รับเข้า (${NO_FEATURE})`);
  parts.push(`คุณภาพรีวิวและ reopen ${weightPct(w.review)}`);
  const note = left.length > 0 ? ` · ไม่นับ ${left.join(' และ ')} น้ำหนักส่วนนั้นจึงกระจายไปส่วนที่เหลือ` : '';
  return `สูตร R&D: ${parts.join(' + ')}${note}`;
}

function researchCalculation(score: PersonScore, indexLabel: string): string {
  const w = researchPartsOf(score);
  const parts = [
    w.allClosed ? `คะแนนถ่วงทุกใบที่ปิด ${formatPercent(score.weightedScore)}` : `DoD ${formatPercent(score.dodWeightedScore)}`,
    ...(w.spike > 0 ? [`คุณภาพ Spike ${formatPercent(score.spikeQuality)}`] : []),
    ...(w.outcome > 0 ? [`รับเข้า ${formatPercent(score.outcomeIndexPct)}`] : []),
    `รีวิวและ reopen ${formatPercent(score.reviewReopenQuality)}`,
  ];
  return `คำนวณได้ ${indexLabel} จาก ${parts.join(' ')}`;
}

export function personDashboard(
  person: Person | undefined,
  tickets: readonly Ticket[],
  options?: {
    weights?: TrackWeights;
    quota?: number;
    serverScore?: PersonScore;
    /** Leave rows: each period's plan quota drops the person's leave in it. */
    leaves?: ScoreTicketOptions['leaves'];
    /** Today (YYYY-MM-DD); the current month and quarter end here. */
    asOf?: string;
  },
): PersonDashboardView {
  if (!person) {
    return emptyView();
  }
  const base: ScoreTicketOptions = { leaves: options?.leaves };
  const asOf = options?.asOf ?? todayInBangkok();
  const score = options?.serverScore ?? scorePerson(person, tickets, options?.weights, base);
  const track = normalizeTrack(person.track);
  const usesDod = track === 'QA' && score.dodWeightedScore > 0;
  const indexLabel = formatPercent(score.developmentIndex);
  const own = tickets.filter((ticket) => ticket.assigneeId === person.id);
  const closed = own.filter((ticket) => ticket.closed);
  const open = own.filter((ticket) => !ticket.closed);
  return {
    found: true,
    id: person.id,
    name: person.nickname,
    role: person.role,
    level: person.level === 'FirstMonth' ? 'เดือนแรก' : person.level,
    trackLabel: trackShortLabel(track),
    quota: options?.quota ?? WEEKLY_QUOTA[person.level],
    index: round1(score.developmentIndex),
    indexLabel,
    target: INDEX_TARGET,
    formulaId: track === 'RND' ? 'RD' : track === 'IMP' ? 'Implement' : track,
    formula: track === 'RND' ? researchFormula(score) : deliveryFormula(track),
    calculation: track === 'RND'
      ? researchCalculation(score, indexLabel)
      : `คำนวณได้ ${indexLabel} จากคะแนนถ่วง ${formatPercent(score.weightedScore)} ${usesDod ? `DoD ${formatPercent(score.dodWeightedScore)}` : `ปิดตามแผน ${formatPercent(score.planIndexPct)}`} ความแม่น ${formatPercent(score.accuracyShare * 100)} คุณภาพ ${formatPercent(score.quality * 100)}`,
    quarterText: quarterText(person, tickets, options?.weights, base, asOf),
    trend: selfTrend(person, tickets, options?.weights, base, asOf),
    kpis: track === 'RND' ? researchKpis(score) : deliveryKpis(score, track),
    effortBars: effortBars(closed),
    slipShare: slipShare(closed),
    categoryShare: categoryShare(closed),
    qualityBars: qualityBars(closed),
    openWork: open.map(toWorkRow),
    closedWork: closed.map(toWorkRow),
    openCount: open.length,
    closedCount: closed.length,
  };
}

function emptyView(): PersonDashboardView {
  return {
    found: false,
    id: '',
    name: '',
    role: '',
    level: '',
    trackLabel: '',
    quota: 0,
    index: 0,
    indexLabel: '',
    target: INDEX_TARGET,
    formulaId: 'Implement',
    formula: '',
    calculation: '',
    quarterText: '',
    trend: [],
    kpis: [],
    effortBars: [],
    slipShare: [],
    categoryShare: [],
    qualityBars: [],
    openWork: [],
    closedWork: [],
    openCount: 0,
    closedCount: 0,
  };
}

function effortBars(closed: readonly Ticket[]): EffortBar[] {
  return closed.slice(0, RECENT_CLOSED_LIMIT).map((ticket) => ({
    id: ticket.id,
    label: ticket.id,
    estimateMd: ticket.estimateMd,
    actualMd: ticket.actualMd,
  }));
}

function slipShare(closed: readonly Ticket[]): SharePoint[] {
  let onTime = 0;
  let slip1 = 0;
  let slip2 = 0;
  for (const ticket of closed) {
    if (ticket.weekOffset <= 0) {
      onTime += 1;
    } else if (ticket.weekOffset === 1) {
      slip1 += 1;
    } else {
      slip2 += 1;
    }
  }
  return [
    { x: 'ตรงสัปดาห์', y: onTime, text: String(onTime) },
    { x: 'เลื่อน 1', y: slip1, text: String(slip1) },
    { x: 'เลื่อน 2+', y: slip2, text: String(slip2) },
  ].filter((row) => row.y > 0);
}

function categoryShare(closed: readonly Ticket[]): SharePoint[] {
  const counts = new Map<string, number>();
  for (const ticket of closed) {
    const key =
      ticket.workCategory && ticket.workCategory in CATEGORY_LABELS
        ? CATEGORY_LABELS[ticket.workCategory as WorkCategory]
        : ticket.type;
    const weight = ticket.storyPoints ?? (ticket.actualMd || ticket.estimateMd || 1);
    counts.set(key, (counts.get(key) ?? 0) + weight);
  }
  return [...counts.entries()]
    .map(([x, y]) => ({ x, y: round1(y), text: `${x} ${formatMd(y)}` }))
    .sort((left, right) => right.y - left.y || left.x.localeCompare(right.x, 'th'));
}

function qualityBars(closed: readonly Ticket[]): QualityBar[] {
  return closed.slice(0, RECENT_CLOSED_LIMIT).map((ticket) => ({
    id: ticket.id,
    label: ticket.id,
    reviewRounds: ticket.reviewRounds,
    reopenCount: ticket.reopenCount,
  }));
}

function toWorkRow(ticket: Ticket): PersonWorkRow {
  const scored = scoreTicket(ticket);
  return {
    id: ticket.id,
    title: ticket.title?.trim() || ticket.module,
    type: ticket.type,
    size: ticket.size,
    status: workflowStatusOf(ticket),
    priorityLabel: ticket.priority?.trim() || '—',
    estimateMd: ticket.estimateMd,
    actualMd: ticket.actualMd,
    weekOffsetLabel: weekOffsetLabel(ticket.weekOffset),
    reviewRounds: ticket.reviewRounds,
    reopenCount: ticket.reopenCount,
    score: scored.total,
    dueOnLabel: formatDate(ticket.dueOn ?? ticket.firstDueOn ?? null),
    unplannedLabel: ticket.unplanned ? 'นอกแผน' : 'ในแผน',
  };
}

function weekOffsetLabel(offset: number): string {
  if (offset <= 0) {
    return 'ตรงสัปดาห์';
  }
  if (offset === 1) {
    return 'เลื่อน 1';
  }
  return 'เลื่อน 2+';
}

function formatDate(iso: string | null): string {
  return displayDate(iso);
}

function selfTrend(
  person: Person,
  tickets: readonly Ticket[],
  weights: TrackWeights | undefined,
  base: ScoreTicketOptions,
  asOf: string,
): SelfTrendPoint[] {
  const own = tickets.filter((ticket) => ticket.assigneeId === person.id && ticket.closed && ticket.closedOn);
  const months = [...new Set(own.map((ticket) => ticket.closedOn!.slice(0, 7)))].sort();
  return months.map((month) => {
    const inMonth = own.filter((ticket) => ticket.closedOn!.startsWith(month));
    return {
      monthKey: month,
      month: monthLabel(month),
      index: round1(scorePerson(person, inMonth, weights, chartPeriodScoreOptions(month, base, asOf)).developmentIndex),
      target: INDEX_TARGET,
    };
  });
}

function quarterText(
  person: Person,
  tickets: readonly Ticket[],
  weights: TrackWeights | undefined,
  base: ScoreTicketOptions,
  asOf: string,
): string {
  const own = tickets.filter((ticket) => ticket.assigneeId === person.id && ticket.closed && ticket.closedOn);
  const quarters = new Map<string, { key: string; label: string; order: number; tickets: Ticket[] }>();
  const indexOf = (q: { key: string; tickets: Ticket[] }) =>
    scorePerson(person, q.tickets, weights, chartPeriodScoreOptions(q.key, base, asOf)).developmentIndex;
  for (const ticket of own) {
    const quarter = quarterOf(ticket.closedOn!);
    const group = quarters.get(quarter.key);
    if (group) {
      group.tickets.push(ticket);
    } else {
      quarters.set(quarter.key, { key: quarter.key, label: quarter.label, order: quarter.order, tickets: [ticket] });
    }
  }
  const ordered = [...quarters.values()].sort((left, right) => left.order - right.order);
  const current = ordered.at(-1);
  if (!current) {
    return 'ยังไม่มีใบที่ปิด จึงยังไม่มีแนวโน้มของคนนี้';
  }
  const currentScore = indexOf(current);
  const currentIndex = formatPercent(currentScore);
  const previous = ordered.at(-2);
  if (!previous) {
    return `${current.label} ดัชนี ${currentIndex} ยังไม่มีไตรมาสก่อนของคนนี้`;
  }
  const previousScore = indexOf(previous);
  const previousIndex = formatPercent(previousScore);
  const delta = round1(currentScore - previousScore);
  const direction = delta > 0 ? 'สูงขึ้นจากตัวเอง' : delta < 0 ? 'ต่ำลงจากตัวเอง' : 'เท่ากับตัวเอง';
  return `${current.label} ดัชนี ${currentIndex} เทียบ${previous.label} ดัชนี ${previousIndex} ${direction} ${formatPercent(Math.abs(delta))}`;
}

function deliveryKpis(score: ReturnType<typeof scorePerson>, track: DeliveryTrack): KpiExplanation[] {
  const w = DELIVERY_WEIGHTS[track];
  return [
    {
      id: 'weighted',
      label: 'คะแนนถ่วง',
      value: formatPercent(score.weightedScore),
      meaning: 'ความน่าเชื่อถือของแผน ไม่ใช่ความเร็ว',
      criterion: `40 มาจากส่งตรงสัปดาห์ น้ำหนัก ${w.weighted}% ในดัชนี`,
    },
    {
      id: 'plan',
      label: 'ปิดตามแผน',
      value: `${formatPercent(score.planRawPct)}%`,
      meaning: 'ปิดได้ตาม MD ที่รับไว้',
      criterion:
        track === 'QA'
          ? `ใช้คะแนน DoD แทนเมื่อมีใบที่ผ่าน DoD น้ำหนัก ${w.plan}%`
          : `ดัชนีใช้ไม่เกิน 100 แม้ตัวเลขจริงจะเกิน น้ำหนัก ${w.plan}%`,
    },
    {
      id: 'accuracy',
      label: 'ความแม่น estimate',
      value: `${formatPercent(score.accuracyShare * 100)}%`,
      meaning: 'การตีขนาดเก่งขึ้น เทียบกับตัวเอง',
      criterion: `20 มาจากอัตราส่วน 0.8–1.5 น้ำหนัก ${w.accuracy}%`,
    },
    {
      id: 'rework',
      label: 'คุณภาพจาก rework',
      value: `${formatPercent(score.quality * 100)}%`,
      meaning: 'ของที่ส่งแล้วอยู่ได้หลัง DEV/UAT',
      criterion: `20 มาจากไม่ reopen น้ำหนัก ${w.quality}%`,
    },
    {
      id: 'unplanned',
      label: 'นอกแผน',
      value: `${formatPercent(score.unplannedRatio * 100)}%`,
      meaning: 'งานกระทันหันกินช่องนอกแผน',
      criterion: 'unplanned MD / 5 ไม่เข้าดัชนี เป้าไม่เกิน 25%',
    },
  ];
}

function researchKpis(score: PersonScore): KpiExplanation[] {
  const w = researchPartsOf(score);
  return [
    w.allClosed
      ? {
          id: 'dod',
          label: 'คะแนนถ่วงทุกใบ',
          value: formatPercent(score.weightedScore),
          meaning: 'ใบทุกประเภทที่ปิด ถ่วงตามขนาดใบ',
          criterion: `ใช้แทนคะแนน DoD เพราะ${NO_FEATURE} น้ำหนัก ${weightPct(w.dod)}`,
        }
      : {
          id: 'dod',
          label: 'คะแนน DoD',
          value: formatPercent(score.dodWeightedScore),
          meaning: 'Feature และ CR ที่ส่งแล้วผ่านเกณฑ์ที่รับไว้',
          criterion: `เฉพาะใบที่ปิดและผ่าน DoD น้ำหนัก ${weightPct(w.dod)}`,
        },
    {
      id: 'spike',
      label: 'คุณภาพ Spike',
      value: w.spike > 0 ? formatPercent(score.spikeQuality) : '—',
      meaning: 'Spike ที่ปิดใน time-box และแตกใบลูกที่ตีขนาดแล้ว',
      criterion:
        w.spike > 0
          ? `100 เมื่อปิดใน time-box 0.5 หรือ 1 MD และมีใบลูกที่ตีขนาดแล้ว น้ำหนัก ${weightPct(w.spike)}`
          : `ไม่นับในดัชนี เพราะ${NO_SPIKE}`,
    },
    {
      id: 'outcome',
      label: 'MD ที่รับเข้า',
      value: w.outcome > 0 ? `${formatPercent(score.outcomeRawPct)}%` : '—',
      meaning: 'ปิดได้ตาม MD ที่รับไว้',
      criterion:
        w.outcome > 0
          ? `actual ของ Feature/CR ที่ผ่าน DoD ต่อ estimate ของ Feature/CR น้ำหนัก ${weightPct(w.outcome)}`
          : `ไม่นับในดัชนี เพราะ${w.allClosed ? NO_FEATURE : 'ตั้งน้ำหนักไว้เป็น 0'}`,
    },
    {
      id: 'review',
      label: 'คุณภาพรีวิวและ reopen',
      value: formatPercent(score.reviewReopenQuality),
      meaning: 'ส่งให้คนอื่นตรวจแล้วยังไม่พังเรื่อง security หรือ boundary และอยู่ได้หลัง DEV/UAT',
      criterion: `20 มาจากรีวิวไม่เกิน 2 รอบและไม่มี blocker และ 20 มาจากไม่ reopen น้ำหนัก ${weightPct(w.review)}`,
    },
    {
      id: 'spike-ratio',
      label: 'สัดส่วน Spike',
      value: `${formatPercent(score.spikeRatio * 100)}%`,
      meaning: 'สัดส่วนการค้นพบ ต่ำไปคือเดา มากไปคือ requirement ยังไม่พร้อม',
      criterion: 'เป้า 15–40% ของ MD ที่วางไว้ ไม่เข้าดัชนี',
    },
  ];
}

function monthLabel(yearMonth: string): string {
  return displayMonthLabel(yearMonth);
}

function quarterOf(iso: string): { key: string; label: string; order: number } {
  const [yearText, monthText] = iso.split('-');
  const year = Number(yearText);
  const quarter = Math.floor((Number(monthText) - 1) / 3) + 1;
  return {
    key: `${year}-Q${quarter}`,
    label: `ไตรมาส ${quarter}/${year}`,
    order: year * 4 + quarter,
  };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export interface RadarPeer {
  track: Track;
  closedCount: number;
  planRawPct: number;
  weighted: number;
  sidePct: number;
}

/** น้อยกว่านี้ ค่าเฉลี่ยจะเผยคะแนนของเพื่อนร่วมสายทีละคน */
const RADAR_MIN_PEOPLE = 3;

/** สัดส่วน Spike (R&D) หรืองานนอกแผน (สายอื่น) บนแกน 0–100 ของเรดาร์ */
export function radarSideScore(sidePct: number): number {
  return Math.min(100, Math.max(0, sidePct) * 3);
}

/**
 * เส้นเกณฑ์ของเรดาร์ในมิติที่ไม่มีเป้าตายตัว: ค่าเฉลี่ยของคนสายงานเดียวกันที่มีใบปิด
 * คนที่ไม่มีงานได้ 0 และสายงานอื่นลง MD คนละแบบ ถ้านับรวมเส้นจะต่ำจนทุกคนดูเกินเกณฑ์
 */
export function radarBenchmark(
  rows: readonly RadarPeer[],
  track: Track,
): { people: number; quota: number; ticketScore: number; side: number } | null {
  const code = normalizeTrack(track);
  const peers = rows.filter((row) => row.closedCount > 0 && normalizeTrack(row.track) === code);
  if (peers.length < RADAR_MIN_PEOPLE) {
    return null;
  }
  const mean = (value: (row: RadarPeer) => number) =>
    Math.round(peers.reduce((sum, row) => sum + Math.min(100, value(row)), 0) / peers.length);
  return {
    people: peers.length,
    quota: mean((row) => row.planRawPct),
    ticketScore: mean((row) => row.weighted),
    side: mean((row) => radarSideScore(row.sidePct)),
  };
}
