import { loadMarketPage } from '../data/market';
import type { MarketPage } from '../data/market';
import type { Instrument, Timeframe } from '../data/instruments';
import { timeToLogical } from './timeline';
import type { Drawing } from './model';

export function alertFrame(line: Drawing): Timeframe | undefined {
  const [a, b] = line.points;
  if (line.type === 'trend-line' && b && a.time !== b.time && a.price !== b.price) return line.alert?.frame;
}

export async function extendAlertHistory(
  instrument: Instrument, frame: Timeframe, first: MarketPage, oldest: number, signal: AbortSignal,
) {
  const pages: MarketPage[] = [first];
  for (let index = 1; index < first.pages && pages.at(-1)!.candles[0].time > oldest; index++) {
    const page = await loadMarketPage(instrument, frame, index, signal, 'no-store');
    if (page.updatedAt !== first.updatedAt) throw new Error('Снимок данных обновился во время проверки оповещений');
    pages.push(page);
  }
  return pages.reverse().flatMap(page => page.candles);
}

export async function loadAlertScale(
  instrument: Instrument, frame: Timeframe, lines: readonly Drawing[], signal: AbortSignal,
) {
  const oldest = Math.min(...lines.map(line => Math.min(line.points[0].time, line.points[1].time)));
  const first = await loadMarketPage(instrument, frame, 0, signal, 'no-store');
  const bars = await extendAlertHistory(instrument, frame, first, oldest, signal);
  return (time: number) => timeToLogical(bars, frame, time);
}
