import type { IChartApi, ISeriesApi, Logical } from 'lightweight-charts';
import type { Timeframe } from '../data/instruments';
import type { DrawingPoint, TrendLine } from './model';
import { logicalToTime, timeToLogical } from './timeline';

export interface Pixel {
  x: number;
  y: number;
}

export type Segment = readonly [Pixel, Pixel];

export interface ProjectedLine {
  line: TrendLine;
  segment: Segment;
}

export const hitRadius = 14;

export function createProjection(chart: IChartApi, series: ISeriesApi<'Candlestick'>) {
  let bars: readonly { time: number }[] = [];
  let frame: Timeframe = '1h';

  function transform() {
    if (!bars.length) return undefined;
    const scale = chart.timeScale();
    const origin = scale.logicalToCoordinate(0 as Logical);
    const next = scale.logicalToCoordinate(1 as Logical);
    if (origin === null || next === null || next <= origin) return undefined;
    const x0 = origin;
    const spacing = next - origin;

    function point(value: DrawingPoint): Pixel | undefined {
      const y = series.priceToCoordinate(value.price);
      if (y === null) return undefined;
      return { x: x0 + timeToLogical(bars, frame, value.time) * spacing, y };
    }

    function unproject(pixel: Pixel): DrawingPoint | undefined {
      const price = series.coordinateToPrice(pixel.y);
      if (price === null || !Number.isFinite(price)) return undefined;
      return { time: logicalToTime(bars, frame, (pixel.x - x0) / spacing), price };
    }

    function line(value: TrendLine): ProjectedLine | undefined {
      const first = point(value.points[0]);
      const last = point(value.points[1]);
      return first && last ? { line: value, segment: [first, last] } : undefined;
    }

    return { point, unproject, line };
  }

  return {
    setData(data: typeof bars, timeframe = frame): void {
      bars = data;
      frame = timeframe;
    },
    transform,
  };
}

export function distance(a: Pixel, b: Pixel): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function distanceToLine(point: Pixel, [a, b]: Segment): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  if (!length) return distance(point, a);
  const offset = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length));
  return distance(point, { x: a.x + offset * dx, y: a.y + offset * dy });
}
