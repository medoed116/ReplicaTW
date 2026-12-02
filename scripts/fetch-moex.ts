import { mkdir, writeFile } from 'node:fs/promises';
import { getCandles } from '../src/data/moex';
import { getMoscowDate } from '../src/data/moscow-time';

const till = getMoscowDate(new Date());
const firstDay = new Date(till + 'T00:00:00Z');
firstDay.setUTCDate(firstDay.getUTCDate() - 4);
const from = firstDay.toISOString().slice(0, 10);

const candles = await getCandles('SBER', '1h', from, till);
const data = { ticker: 'SBER', interval: '1h', from, till, updatedAt: new Date().toISOString(), candles };
await mkdir('dist/data', { recursive: true });
await writeFile('dist/data/sber-1h.json', JSON.stringify(data));
console.log(`MOEX ISS: сохранено свечей ${candles.length}, период ${from} — ${till}`);
