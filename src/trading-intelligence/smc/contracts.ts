import type { MoexCandle } from '../../data/moex';
export interface SmcBar extends MoexCandle {
  closeTime: number;
  closed: boolean;
  /** Получение этой версии бара. */
  availableAt: number;
}
export interface SmcInput {
  symbol: string;
  timeframe: string;
  tickSize: number;
  version: string;
  asOf: number;
  bars: readonly SmcBar[];
}
export interface PivotOptions { left: number; right: number; scale: 'internal' | 'swing'; equalPolicy: 'reject' }
export interface Pivot {
  id: string; kind: 'high' | 'low'; price: number; index: number; time: number;
  confirmationIndex?: number; confirmedAt?: number; availableAt: number;
  status: 'preliminary' | 'confirmed'; options: PivotOptions;
}
export interface EventTime {
  index: number;
  /** Биржевое время закрытия подтверждающего бара. */
  confirmedAt: number;
  /** Получение всех данных для воспроизведения состояния. */
  availableAt: number;
}
export interface StructureEvent extends EventTime {
  id: string; kind: 'HH' | 'HL' | 'LH' | 'LL' | 'EH' | 'EL' | 'BOS' | 'CHoCH';
  direction: 'bullish' | 'bearish' | 'neutral'; price: number; pivotId: string; pivotTime: number;
  /** Только для BOS/CHoCH: идентификатор конкретной активации уровня. */
  levelId?: string;
}
export interface StructureOptions {
  equalToleranceTicks?: number;
  breakTicks?: number;
  breakComparison?: 'at-least' | 'beyond';
  changeLevel?: 'last' | 'protected';
}
/** Неизменяемые метаданные назначения pivot в качестве уровня. */
export interface StructureLevel extends EventTime {
  id: string;
  role: 'structural' | 'protected';
  pivot: Pivot;
}
export interface StructureState extends EventTime {
  trend: 'bullish' | 'bearish' | 'unknown'; high?: Pivot; low?: Pivot; protectedHigh?: Pivot; protectedLow?: Pivot;
  highLevel?: StructureLevel; lowLevel?: StructureLevel; protectedHighLevel?: StructureLevel; protectedLowLevel?: StructureLevel;
}
export interface DisplacementOptions { period: number; bodyRatio: number; atrMultiple: number }
export interface Impulse extends EventTime { id: string; direction: 'bullish' | 'bearish'; baselineAtr: number }
export interface FvgTransition extends EventTime {
  state: 'active' | 'touched' | 'partial' | 'filled' | 'invalidated'; depth: number; overlap: boolean; gap: boolean;
}
export interface FvgZone {
  id: string; direction: 'bullish' | 'bearish'; low: number; high: number; midpoint: number;
  createdAt: number; confirmedAt: number; availableAt: number; transitions: FvgTransition[];
}
export function identity(input: SmcInput, config: unknown, key: string): string {
  return `${input.symbol}/${input.timeframe}/${input.version}/${JSON.stringify(config)}/${key}`;
}
export function positiveInteger(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError('Expected positive integer');
}
export function nonnegative(value: number): void {
  if (!Number.isFinite(value) || value < 0) throw new RangeError('Expected nonnegative finite value');
}
export function validateInput(input: SmcInput): void {
  if (![input.symbol, input.timeframe, input.version].every(value => typeof value === 'string' && value.trim().length > 0) || !Number.isFinite(input.asOf)
    || !Number.isFinite(input.tickSize) || input.tickSize <= 0) throw new RangeError('Invalid metadata');
  input.bars.forEach((bar, index) => {
    if (![bar.time, bar.closeTime, bar.availableAt, bar.open, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite)
      || typeof bar.closed !== 'boolean' || bar.closeTime <= bar.time || bar.availableAt < bar.time
      || (bar.closed && bar.availableAt < bar.closeTime) || bar.volume < 0
      || bar.high < Math.max(bar.open, bar.close, bar.low) || bar.low > Math.min(bar.open, bar.close, bar.high)
      || !Number.isFinite(bar.high - bar.low)
      || (index > 0 && (bar.time <= input.bars[index - 1].time || bar.time < input.bars[index - 1].closeTime
        || !Number.isFinite(bar.close - input.bars[index - 1].close)
        || !Number.isFinite(bar.high - input.bars[index - 1].close)
        || !Number.isFinite(bar.low - input.bars[index - 1].close)))) throw new RangeError(`Invalid bar ${index}`);
  });
}
/** Непрерывный по порядку известный закрытый префикс; сессионные разрывы допустимы. */
export function closedPrefix(input: SmcInput): { length: number; arrivals: number[] } {
  let length = 0, received = -Infinity;
  const arrivals: number[] = [];
  for (const bar of input.bars) {
    if (!bar.closed || bar.closeTime > input.asOf || bar.availableAt > input.asOf) break;
    received = Math.max(received, bar.availableAt);
    arrivals.push(received);
    length++;
  }
  return { length, arrivals };
}
/** Погрешность ограничена миллионной долей тика. */
export function epsilon(input: SmcInput, ...prices: number[]): number {
  return Math.min(input.tickSize * 1e-6, Math.max(input.tickSize * 1e-9,
    ...prices.map(price => Math.abs(price) * Number.EPSILON * 4)));
}
