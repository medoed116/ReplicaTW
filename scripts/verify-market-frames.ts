import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { aggregateCandles } from '../src/data/aggregate';
import { instruments, minuteGridVersion, usesMinuteGrid } from '../src/data/instruments';
import type { MarketPage } from '../src/data/market';
import type { MoexCandle } from '../src/data/moex';

const frames = [
  { source: '1m', frame: '5m', inputSeconds: 60, outputSeconds: 300 },
  { source: '1m', frame: '15m', inputSeconds: 60, outputSeconds: 900 },
  { source: '1m', frame: '30m', inputSeconds: 60, outputSeconds: 1800 },
  { source: '1h', frame: '3h', inputSeconds: 3600, outputSeconds: 10800 },
  { source: '1h', frame: '4h', inputSeconds: 3600, outputSeconds: 14400 },
] as const;
const ohlcv = ['open', 'high', 'low', 'close', 'volume'] as const;
const csv = ['ticker,interval,begin_msk,differences,'
  + ohlcv.map(field => `from_1m_${field}`).join(',') + ',' + ohlcv.map(field => `iss_${field}`).join(',')];

async function readHistory(dir: string): Promise<MarketPage> {
  const readPage = async (index: number) => JSON.parse(await readFile(`${dir}/${index}.json`, 'utf8')) as MarketPage;
  const first = await readPage(0);
  assert.ok(Number.isSafeInteger(first.pages) && first.pages > 0, dir);
  assert.ok(Number.isFinite(Date.parse(first.updatedAt)), dir);

  const pages = [first, ...await Promise.all(Array.from({ length: first.pages - 1 }, (_, i) => readPage(i + 1)))];
  pages.forEach((page, index) => {
    const label = `${dir}/${index}.json`;
    assert.equal(page.updatedAt, first.updatedAt, label);
    assert.equal(page.pages, first.pages, label);
    assert.equal(page.lastMinute, first.lastMinute, label);
    assert.equal(page.minuteGridVersion, first.minuteGridVersion, label);
    const size = page.candles.length;
    assert.ok(size === 500 || (index === pages.length - 1 && size > 0 && size < 500), label);
  });
  return { ...first, candles: pages.reverse().flatMap(page => page.candles) };
}

function verifyCandles(candles: MoexCandle[], period: number, label: string): void {
  let previous = -Infinity;
  for (const candle of candles) {
    const { time, open, high, low, close, volume } = candle;
    assert.ok(Number.isSafeInteger(time) && (time + 3 * 3600) % period === 0 && time > previous, `${label} · время ${time}`);
    assert.ok([open, high, low, close, volume].every(Number.isFinite), `${label} · числа ${time}`);
    assert.ok(high >= Math.max(open, close) && low <= Math.min(open, close) && volume >= 0, `${label} · OHLCV ${time}`);
    previous = time;
  }
}

function verifyGrouping(source: MoexCandle[], output: MoexCandle[], period: number, label: string): void {
  let index = 0;
  for (const candle of output) {
    const first = index;
    const bar = `${label} · ${new Date(candle.time * 1000).toISOString()}`;
    while (index < source.length && source[index].time < candle.time + period) {
      assert.ok(source[index].time >= candle.time, `${bar} · исходная свеча вне интервала: ${source[index].time}`);
      index++;
    }
    const children = source.slice(first, index);
    assert.ok(children.length > 0, `${bar} · пустой интервал`);
    assert.deepEqual(candle, {
      time: candle.time,
      open: children[0].open,
      high: Math.max(...children.map(child => child.high)),
      low: Math.min(...children.map(child => child.low)),
      close: children.at(-1)!.close,
      volume: children.reduce((sum, child) => sum + child.volume, 0),
    }, bar);
  }
  assert.equal(index, source.length, `${label} · есть исходные свечи без интервала`);
}

function compareIss(ticker: string, frame: '10m' | '1h', minute: MoexCandle[], reference: MoexCandle[]): void {
  const derived = aggregateCandles(minute, frame);
  const first = Math.max(derived[0].time, reference[0].time);
  const last = derived.at(-1)!.time;
  const byTime = new Map(derived.map(candle => [candle.time, candle]));
  const byIssTime = new Map(reference.map(candle => [candle.time, candle]));
  const times = [...new Set([...byTime.keys(), ...byIssTime.keys()])]
    .filter(time => time >= first && time <= last).sort((a, b) => a - b);
  assert.ok(times.length, `${ticker} ${frame} · нет общей истории для сверки`);
  const before = csv.length;
  for (const time of times) {
    const candle = byTime.get(time);
    const iss = byIssTime.get(time);
    const fields = !candle ? ['нет из 1m'] : !iss ? ['нет у ISS'] : ohlcv.filter(field => candle[field] !== iss[field]);
    if (!fields.length) continue;
    const moscow = new Date((time + 3 * 3600) * 1000).toISOString().replace('Z', '+03:00');
    csv.push([ticker, frame === '1h' ? '60m' : frame, moscow, fields.join('|'),
      ...ohlcv.map(field => candle?.[field]), ...ohlcv.map(field => iss?.[field])].join(','));
  }
  console.log(`${ticker} ${frame === '1h' ? '60m' : frame} ↔ ISS: ${times.length} интервалов, расхождений ${csv.length - before}`);
}

const report = JSON.parse(await readFile('dist/data/data-report.json', 'utf8')) as {
  incomplete: { ticker: string }[];
};
for (const instrument of instruments) {
  if (report.incomplete.some(item => item.ticker === instrument.ticker)) {
    console.warn(`${instrument.ticker}: неполный снимок, сверка полного набора интервалов недоступна`);
    continue;
  }
  const root = `dist/data/market/${instrument.ticker}`;
  const [minute, ten, hour] = await Promise.all(['1m', '10m', '1h'].map(frame => readHistory(`${root}/${frame}`)));
  const lastMinute = minute.candles.at(-1)!.time;
  assert.equal(minute.lastMinute, lastMinute, `${instrument.ticker} · последняя минута`);

  for (const { source, frame, inputSeconds, outputSeconds } of frames) {
    const label = `${instrument.ticker} ${frame}`;
    const input = source === '1m' ? minute : hour;
    const output = await readHistory(`${root}/${frame}`);
    assert.equal(output.updatedAt, input.updatedAt, label);
    assert.equal(output.lastMinute, lastMinute, label);
    if (usesMinuteGrid(frame)) assert.equal(output.minuteGridVersion, minuteGridVersion, label);
    verifyCandles(input.candles, inputSeconds, `${instrument.ticker} ${source}`);
    verifyCandles(output.candles, outputSeconds, label);
    verifyGrouping(input.candles, output.candles, outputSeconds, label);
    console.log(`${label}: сверено ${output.candles.length} свечей с ${input.candles.length} свечами ${source}`);
  }

  assert.equal(ten.updatedAt, minute.updatedAt, `${instrument.ticker} · снимок 10m`);
  compareIss(instrument.ticker, '10m', minute.candles, ten.candles);
  compareIss(instrument.ticker, '1h', minute.candles, hour.candles);
}

await mkdir('reports', { recursive: true });
await writeFile('reports/moex-iss-differences.csv', csv.join('\n') + '\n');
console.log(`Всего расхождений с ISS: ${csv.length - 1}. Список: reports/moex-iss-differences.csv`);
