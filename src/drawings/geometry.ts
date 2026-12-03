import type { IChartApi, ISeriesApi, Logical } from 'lightweight-charts';
import type { MoexCandle } from '../data/moex';
import type { Instrument, Timeframe } from '../data/instruments';
import type { DrawingPoint, MagnetMode } from './model';
import { createPriceLabelFormatter, priceStep } from './price-labels';
import { logicalToTime, timeToLogical } from './timeline';

export interface Pixel {
  x: number;
  y: number;
}

export const hitRadius = 14;
const weakMagnetRadius = 14;

export function createProjection(chart: IChartApi, series: ISeriesApi<'Candlestick'>) {
  let bars: readonly MoexCandle[] = [];
  let frame: Timeframe = '1h';
  let formatPriceLabel = createPriceLabelFormatter();
  let tickSize: number | undefined;

  function transform() {
    if (!bars.length) return undefined;
    const scale = chart.timeScale();
    const origin = scale.logicalToCoordinate(0 as Logical);
    const next = scale.logicalToCoordinate(1 as Logical);
    if (origin === null || next === null || next <= origin) return undefined;
    const x0 = origin;
    const spacing = next - origin;

    function point(value: DrawingPoint): Pixel | undefined {
      const y = priceY(value.price);
      if (y === null) return undefined;
      return { x: x0 + timeToLogical(bars, frame, value.time) * spacing, y };
    }

    function priceY(price: number): number | null {
      return series.priceToCoordinate(price);
    }

    function snapBarTime(time: number): number {
      const index = Math.round(timeToLogical(bars, frame, time));
      return bars[Math.max(0, Math.min(bars.length - 1, index))].time;
    }

    function unproject(pixel: Pixel, magnet: MagnetMode = 'off'): DrawingPoint | undefined {
      const logical = (pixel.x - x0) / spacing;
      const candle = magnet !== 'off' && bars[Math.round(logical)];
      if (candle) {
        let closest: DrawingPoint | undefined;
        let radius = magnet === 'strong' ? Infinity : weakMagnetRadius;
        for (const price of [candle.open, candle.high, candle.low, candle.close]) {
          const y = series.priceToCoordinate(price);
          if (y === null) continue;
          const gap = Math.abs(y - pixel.y);
          if (gap > radius) continue;
          closest = { time: candle.time, price };
          radius = gap;
        }
        if (closest) return closest;
      }
      const price = series.coordinateToPrice(pixel.y);
      if (price === null || !Number.isFinite(price)) return undefined;
      return { time: logicalToTime(bars, frame, logical), price };
    }

    function candleSpan(from: number, to: number) {
      const index = (time: number) => Math.round(timeToLogical(bars, frame, time));
      const estimated = Math.min(from, to) < bars[0].time || Math.max(from, to) > bars[bars.length - 1].time;
      return { count: Math.abs(index(to) - index(from)), estimated };
    }

    return { point, priceY, unproject, snapBarTime, candleSpan, formatPriceLabel, tickSize, bars, size: chart.paneSize() };
  }

  return {
    setData(data: typeof bars, timeframe = frame): void {
      bars = data;
      frame = timeframe;
    },
    setTicker(ticker?: Instrument['ticker']): void {
      formatPriceLabel = createPriceLabelFormatter(ticker);
      tickSize = priceStep(ticker);
    },
    transform,
  };
}

export function rayEnd(start: Pixel, end: Pixel, width: number, height: number): Pixel {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const xExit = dx ? ((dx > 0 ? width : 0) - start.x) / dx : Infinity;
  const yExit = dy ? ((dy > 0 ? height : 0) - start.y) / dy : Infinity;
  const limit = Math.min(xExit, yExit);
  if (!Number.isFinite(limit) || limit <= 1) return end;
  return { x: start.x + dx * limit, y: start.y + dy * limit };
}

export function distance(a: Pixel, b: Pixel): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function distanceToLine(point: Pixel, a: Pixel, b: Pixel): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  if (!length) return distance(point, a);
  const offset = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length));
  return distance(point, { x: a.x + offset * dx, y: a.y + offset * dy });
}
