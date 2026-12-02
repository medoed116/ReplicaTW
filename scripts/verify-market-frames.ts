import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { instruments } from '../src/data/instruments';
import type { MarketPage } from '../src/data/market';
import type { MoexCandle } from '../src/data/moex';

const frames = [
  { source: '1m', frame: '15m', inputSeconds: 60, outputSeconds: 900 },
  { source: '1h', frame: '3h', inputSeconds: 3600, outputSeconds: 10800 },
] as const;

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
    const size = page.candles.length;
    assert.ok(size === 500 || (index === pages.length - 1 && size > 0 && size < 500), label);
  });
  return { ...first, candles: pages.reverse().flatMap(page => page.candles) };
}

function verifyCandles(candles: MoexCandle[], period: number, label: string): void {
  let previous = -Infinity;
  for (const candle of candles) {
    const { time, open, high, low, close, volume } = candle;
    assert.ok(Number.isSafeInteger(time) && time % period === 0 && time > previous, `${label} · время ${time}`);
    assert.ok([open, high, low, close, volume].every(Number.isFinite), `${label} · числа ${time}`);
    assert.ok(high >= Math.max(open, close) && low <= Math.min(open, close) && volume >= 0, `${label} · OHLCV ${time}`);
    previous = time;
  }
}

function startOfBar(time: number, period: number): number {
  const moscow = new Date((time + 3 * 3600) * 1000);
  const secondsSinceMidnight = moscow.getUTCHours() * 3600 + moscow.getUTCMinutes() * 60 + moscow.getUTCSeconds();
  return time - secondsSinceMidnight % period;
}

for (const instrument of instruments) {
  if ('widgetSymbol' in instrument) continue;
  const root = `dist/data/market/${instrument.ticker}`;
  if (instrument.ticker === 'XAGUSD' && !existsSync(root)) {
    console.warn('XAGUSD: архив недоступен для проверки');
    continue;
  }

  for (const { source, frame, inputSeconds, outputSeconds } of frames) {
    const label = `${instrument.ticker} ${frame}`;
    const [input, output] = await Promise.all([readHistory(`${root}/${source}`), readHistory(`${root}/${frame}`)]);
    assert.equal(output.updatedAt, input.updatedAt, label);
    verifyCandles(input.candles, inputSeconds, `${instrument.ticker} ${source}`);
    verifyCandles(output.candles, outputSeconds, label);

    const groups = Map.groupBy(input.candles, candle => startOfBar(candle.time, outputSeconds));
    assert.equal(output.candles.length, groups.size, label);
    for (const candle of output.candles) {
      const bars = groups.get(candle.time);
      assert.ok(bars, `${label} · нет исходных свечей для ${candle.time}`);
      assert.deepEqual(candle, {
        time: candle.time,
        open: bars[0].open,
        high: Math.max(...bars.map(bar => bar.high)),
        low: Math.min(...bars.map(bar => bar.low)),
        close: bars.at(-1)!.close,
        volume: bars.reduce((sum, bar) => sum + bar.volume, 0),
      }, `${label} · ${new Date(candle.time * 1000).toISOString()}`);
    }
    console.log(`${label}: сверено ${output.candles.length} свечей с ${input.candles.length} свечами ${source}`);
  }
}
