import { mkdir, writeFile } from 'node:fs/promises';
import { getCandles } from '../src/data/moex';
import type { MoexCandle } from '../src/data/moex';
import { getMoscowDate } from '../src/data/moscow-time';
import { copyPreviousDiagnostic } from './market-fallback';
import { filterCandles } from './candle-quality';
import type { SkippedCandle } from './candle-quality';

const till = getMoscowDate(new Date());
const firstDay = new Date(till + 'T00:00:00Z');
firstDay.setUTCDate(firstDay.getUTCDate() - 4);
const from = firstDay.toISOString().slice(0, 10);
const skipped: SkippedCandle[] = [];
let diagnosticStale = false;

try {
  const accept = (candle: MoexCandle) => filterCandles([candle], 'SBER', '1h', skipped).length > 0;
  const candles = await getCandles('SBER', '1h', from, till, 'shares', (time, reason) => {
    skipped.push({ ticker: 'SBER', interval: '1h', time: typeof time === 'string' || typeof time === 'number' ? time : null, reason });
  }, accept);
  if (!candles.length) throw new Error('MOEX не вернула часовые свечи SBER');
  const data = { ticker: 'SBER', interval: '1h', from, till, updatedAt: new Date().toISOString(), candles };
  await mkdir('dist/data', { recursive: true });
  await writeFile('dist/data/sber-1h.json', JSON.stringify(data));
  console.log(`MOEX ISS: сохранено свечей ${candles.length}, период ${from} — ${till}`);
} catch (error) {
  diagnosticStale = true;
  console.warn(`Карточка SBER: ${error}`);
  try {
    await copyPreviousDiagnostic();
  } catch (fallbackError) {
    console.warn(`Предыдущая карточка SBER недоступна: ${fallbackError}`);
  }
}

await mkdir('dist/data', { recursive: true });
await writeFile('dist/data/diagnostic-report.json', JSON.stringify({ skipped, stale: diagnosticStale }));
