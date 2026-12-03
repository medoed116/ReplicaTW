import { mkdir, writeFile } from 'node:fs/promises';
import { aggregateCandles } from '../src/data/aggregate';
import { instruments, timeframes } from '../src/data/instruments';
import type { Instrument, Timeframe } from '../src/data/instruments';
import { getMoscowDate } from '../src/data/moscow-time';
import { getMarketClosed } from '../src/data/moex';
import type { MoexCandle } from '../src/data/moex';
import { findContracts, loadMoexHistory, shiftDate } from './market-moex';

const output = 'dist/data/market';
const pageSize = 500;
const now = new Date();
const till = getMoscowDate(now);
const updatedAt = now.toISOString();
type History = Partial<Record<Timeframe, MoexCandle[]>>;
type BaseTimeframe = '1m' | '10m' | '1h' | 'D';

const lookback: Record<BaseTimeframe, number> = { '1m': 28, '10m': 38, '1h': 240, D: 1830 };

async function collect(instrument: Instrument): Promise<{ history: History; closed?: boolean }> {
  const data: History = {};
  let closed: Promise<boolean | undefined> | undefined;
  const read = async (frame: BaseTimeframe, load: () => Promise<MoexCandle[]>) => {
    try {
      const candles = await load();
      const ordered = new Map(candles.map(candle => [candle.time, candle]));
      data[frame] = [...ordered.values()].sort((a, b) => a.time - b.time);
      console.log(`${instrument.ticker} ${frame}: ${ordered.size} свечей`);
    } catch (error) {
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
    await read(frame, () => loadMoexHistory(instrument, contracts, interval, shiftDate(till, -lookback[frame]), till));
  }

  const moexSessions = instrument.ticker === 'SBER' ? 'shares' : 'futures';
  if (data['1m']) {
    data['5m'] = aggregateCandles(data['1m'], '5m', moexSessions);
    data['15m'] = aggregateCandles(data['1m'], '15m', moexSessions);
  }
  if (data['10m']) data['30m'] = aggregateCandles(data['10m'], '30m', moexSessions);
  if (data['1h']) {
    data['3h'] = aggregateCandles(data['1h'], '3h');
    data['4h'] = aggregateCandles(data['1h'], '4h');
  }
  if (data.D) {
    data.W = aggregateCandles(data.D, 'W');
    data.M = aggregateCandles(data.D, 'M');
  }
  return { history: data, closed: await closed };
}

async function publish(instrument: Instrument): Promise<boolean> {
  let history: History;
  let closed: boolean | undefined;
  try {
    ({ history, closed } = await collect(instrument));
  } catch (error) {
    console.warn(`${instrument.ticker}: ${error}`);
    history = {};
  }

  const available = timeframes.filter(frame => history[frame]?.length);
  for (const frame of available) {
    const candles = history[frame]!;
    const dir = `${output}/${instrument.ticker}/${frame}`;
    const pages = Math.ceil(candles.length / pageSize);
    const snapshot = { updatedAt, pages, closed };
    await mkdir(dir, { recursive: true });
    for (let page = 0; page < pages; page++) {
      const end = candles.length - page * pageSize;
      const start = Math.max(0, end - pageSize);
      await writeFile(`${dir}/${page}.json`, JSON.stringify({ ...snapshot, candles: candles.slice(start, end) }));
    }
    await writeFile(`${dir}/tail.json`, JSON.stringify({ ...snapshot, candles: candles.slice(-16) }));
  }
  console.log(`${instrument.ticker}: опубликованы интервалы ${available.join(', ')}`);
  if (instrument.ticker === 'SBER') {
    console.log(`${instrument.ticker}: статус MOEX — ${closed === undefined ? 'неизвестен' : closed ? 'закрыто' : 'открыто'}`);
  }
  return available.length === timeframes.length;
}

const results = await Promise.all(instruments.map(publish));
if (results.some(result => !result)) throw new Error('MOEX вернула неполный набор истории. Сохраняем текущую публикацию.');
