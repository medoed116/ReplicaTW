import manifest from '../public/data/market/manifest.json';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { aggregateCandles } from '../src/data/aggregate';
import { instruments, minuteFrames, minuteGridVersion, timeframes, usesMinuteGrid } from '../src/data/instruments';
import type { Instrument, Timeframe } from '../src/data/instruments';
import { getMoscowDate } from '../src/data/moscow-time';
import { getMarketClosed } from '../src/data/moex';
import type { MoexCandle } from '../src/data/moex';
import { publishTape } from './market-trades';
import { filterCandles } from './candle-quality';
import type { SkippedCandle } from './candle-quality';
import { preservePrevious } from './market-fallback';
import { findContracts, loadMoexHistory, shiftDate } from './market-moex';

const output = 'dist/data/market';
const pageSize = 500;
const now = new Date();
const till = getMoscowDate(now);
const updatedAt = now.toISOString();
const diagnostic = await readFile('dist/data/diagnostic-report.json', 'utf8')
  .then(text => JSON.parse(text) as { skipped: SkippedCandle[]; stale: boolean })
  .catch(() => ({ skipped: [] as SkippedCandle[], stale: true }));
const skipped: SkippedCandle[] = [...diagnostic.skipped];
const stale: { ticker: string; lastSuccess: string; reason: string }[] = [];
const incomplete: { ticker: string; intervals: string[]; reason: string }[] = [];
type History = Partial<Record<Timeframe, MoexCandle[]>>;
type BaseTimeframe = '1m' | '10m' | '1h' | 'D';

const lookback: Record<BaseTimeframe, number> = { '1m': 38, '10m': 38, '1h': 240, D: 1830 };

async function collect(instrument: Instrument): Promise<{ history: History; closed?: boolean; security?: string; failures: string[] }> {
  const data: History = {};
  const failures: string[] = [];
  let closed: Promise<boolean | undefined> | undefined;
  const read = async (frame: BaseTimeframe, load: () => Promise<MoexCandle[]>) => {
    try {
      const candles = await load();
      const ordered = new Map(candles.map(candle => [candle.time, candle]));
      data[frame] = [...ordered.values()].sort((a, b) => a.time - b.time);
      console.log(`${instrument.ticker} ${frame}: ${ordered.size} свечей`);
    } catch (error) {
      failures.push(`${frame}: ${error instanceof Error ? error.message : String(error)}`);
      console.warn(`${instrument.ticker} ${frame}: ${error}`);
    }
  };

  const contracts = await findContracts(instrument);
  if (instrument.ticker === 'SBER') {
    closed = getMarketClosed(instrument.contract).catch(error => {
      console.warn(`${instrument.ticker}: статус торгов недоступен (${error})`);
      return undefined;
    });
  }
  for (const frame of ['1m', '10m', '1h', 'D'] as const) {
    const interval = frame === 'D' ? '1D' : frame;
    await read(frame, async () => {
      const invalid = (time: unknown, reason: string) => skipped.push({
        ticker: instrument.ticker, interval, time: typeof time === 'string' || typeof time === 'number' ? time : null, reason,
      });
      const accept = (candle: MoexCandle) => filterCandles([candle], instrument.ticker, interval, skipped).length > 0;
      return loadMoexHistory(instrument, contracts, interval, shiftDate(till, -lookback[frame]), till, invalid, accept);
    });
  }

  if (data['1m']) {
    for (const frame of minuteFrames) data[frame] = aggregateCandles(data['1m'], frame);
  }
  if (data['1h']) {
    data['3h'] = aggregateCandles(data['1h'], '3h');
    data['4h'] = aggregateCandles(data['1h'], '4h');
  }
  if (data.D) {
    data.W = aggregateCandles(data.D, 'W');
    data.M = aggregateCandles(data.D, 'M');
  }
  const security = 'series' in instrument
    ? contracts.find(contract => contract.first <= till && contract.last >= till)?.code
    : instrument.contract;
  return { history: data, closed: await closed, security, failures };
}

async function publish(instrument: Instrument): Promise<boolean> {
  let security: string | undefined;
  let history: History;
  let closed: boolean | undefined;
  let failures: string[] = [];
  try {
    ({ history, closed, security, failures } = await collect(instrument));
  } catch (error) {
    console.warn(`${instrument.ticker}: ${error}`);
    history = {};
    failures.push(error instanceof Error ? error.message : String(error));
  }

  const available = timeframes.filter(frame => history[frame]?.length);
  if (failures.length || available.length !== timeframes.length) {
    const reason = failures.join('; ') || 'Недоступны интервалы: ' + timeframes.filter(frame => !available.includes(frame)).join(', ');
    try {
      const lastSuccess = await preservePrevious(instrument.ticker, output, manifest.dataVersion);
      stale.push({ ticker: instrument.ticker, lastSuccess, reason });
      console.warn(`${instrument.ticker}: используем предыдущий снимок ${lastSuccess}`);
      return true;
    } catch (error) {
      console.warn(`${instrument.ticker}: предыдущий снимок недоступен: ${error}`);
      if (!available.length) return false;
      incomplete.push({ ticker: instrument.ticker, intervals: timeframes.filter(frame => !available.includes(frame)), reason });
    }
  }
  const lastMinute = history['1m']?.at(-1)?.time;
  for (const frame of available) {
    const candles = history[frame]!;
    const dir = `${output}/${instrument.ticker}/${frame}`;
    const pages = Math.ceil(candles.length / pageSize);
    const snapshot = { dataVersion: manifest.dataVersion, updatedAt, pages, closed, lastMinute,
      minuteGridVersion: usesMinuteGrid(frame) ? minuteGridVersion : undefined };
    await mkdir(dir, { recursive: true });
    for (let page = 0; page < pages; page++) {
      const end = candles.length - page * pageSize;
      const start = Math.max(0, end - pageSize);
      await writeFile(`${dir}/${page}.json`, JSON.stringify({ ...snapshot, candles: candles.slice(start, end) }));
    }
    await writeFile(`${dir}/tail.json`, JSON.stringify({ ...snapshot, candles: candles.slice(-16) }));
  }
  if (security && available.length && instrument.ticker !== 'IRUS') await publishTape(instrument, security, updatedAt, output + '/' + instrument.ticker);
  console.log(`${instrument.ticker}: опубликованы интервалы ${available.join(', ')}`);
  if (instrument.ticker === 'SBER') {
    console.log(`${instrument.ticker}: статус MOEX — ${closed === undefined ? 'неизвестен' : closed ? 'закрыто' : 'открыто'}`);
  }
  return available.length > 0;
}

const results = await Promise.all(instruments.map(publish));
await mkdir('dist/data', { recursive: true });
await writeFile('dist/data/data-report.json', JSON.stringify({ builtAt: updatedAt, skipped, stale, incomplete, diagnosticStale: diagnostic.stale }, null, 2));
if (results.some(result => !result)) throw new Error('Для одного или нескольких тикеров нет доступных свечей. Сохраняем текущую публикацию.');
