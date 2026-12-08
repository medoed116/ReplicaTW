import { expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filterCandles } from '../scripts/candle-quality';
import type { SkippedCandle } from '../scripts/candle-quality';
import { preservePrevious } from '../scripts/market-fallback';
import { getCandles } from '../src/data/moex';

const time = Date.parse('2026-12-04T13:00:00+03:00') / 1000;
const valid = { time, open: 100, high: 105, low: 95, close: 101, volume: 20 };

test('Некорректные свечи пропускаются с причиной, валидные сохраняются', () => {
  const report: SkippedCandle[] = [];
  const input = [valid, { ...valid, time: time + 60, high: 90 },
    { ...valid, time: time + 120, open: 0 },
    { ...valid, time: Date.parse('2026-12-04T03:00:00+03:00') / 1000 }];
  expect(filterCandles(input, 'IRUS.P', '1m', report)).toEqual([valid]);
  expect(report.map(item => item.reason)).toEqual([
    'Нарушены границы OHLC', 'Некорректная или нулевая цена', 'Время вне доступного окна торгов МСК',
  ]);
  expect(report.every(item => item.ticker === 'IRUS.P' && item.interval === '1m')).toBe(true);
});

test('При ошибке источника можно сохранить прежний снимок всех интервалов', async () => {
  const output = await mkdtemp(join(tmpdir(), 'pricesketch-fallback-'));
  const updatedAt = '2026-12-04T09:00:00.000Z';
  const snapshot = { updatedAt, pages: 1, dataVersion: 1, lastMinute: time, candles: [valid] };
  try {
    const lastSuccess = await preservePrevious('IRUS.P', output, 2, async path => {
      if (path.endsWith('footprint.json')) throw new Error('Лента недоступна');
      return snapshot;
    });
    const saved = JSON.parse(await readFile(join(output, 'IRUS.P/30m/0.json'), 'utf8'));
    const tail = JSON.parse(await readFile(join(output, 'IRUS.P/30m/tail.json'), 'utf8'));
    expect(lastSuccess).toBe(updatedAt);
    expect(saved.updatedAt).toBe(updatedAt);
    expect(saved.dataVersion).toBe(2);
    expect(saved.candles).toEqual([valid]);
    expect(tail.candles).toEqual([valid]);
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

test('При обрыве копирования ранее сохранённый снимок не повреждается', async () => {
  const output = await mkdtemp(join(tmpdir(), 'pricesketch-fallback-'));
  const snapshot = { updatedAt: '2026-12-04T09:00:00.000Z', pages: 1, dataVersion: 2, candles: [valid] };
  try {
    await preservePrevious('IRUS.P', output, 2, async path => {
      if (path.endsWith('footprint.json')) throw new Error('Нет ленты');
      return snapshot;
    });
    await expect(preservePrevious('IRUS.P', output, 2, async path => {
      if (path.includes('/15m/')) throw new Error('HTTP 503');
      return { ...snapshot, updatedAt: '2026-12-04T10:00:00.000Z' };
    })).rejects.toThrow('HTTP 503');
    const saved = JSON.parse(await readFile(join(output, 'IRUS.P/30m/0.json'), 'utf8'));
    expect(saved.updatedAt).toBe(snapshot.updatedAt);
    expect(saved.candles).toEqual([valid]);
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});


test('Плохой повтор минуты не заменяет ранее полученную валидную свечу', async () => {
  const originalFetch = globalThis.fetch;
  const columns = ['begin', 'open', 'high', 'low', 'close', 'volume'];
  const begin = '2026-12-04 13:00:00';
  const report: SkippedCandle[] = [];
  globalThis.fetch = (async input => {
    const start = new URL(String(input)).searchParams.get('start');
    const data = start === '0' ? [[begin, 100, 105, 95, 101, 20], [begin, 100, 90, 95, 101, 20]] : [];
    return new Response(JSON.stringify({ candles: { columns, data } }), { status: 200 });
  }) as typeof fetch;
  try {
    const candles = await getCandles('SBER', '1m', '2026-12-04', '2026-12-04', 'shares', undefined,
      candle => filterCandles([candle], 'SBER', '1m', report).length > 0);
    expect(candles).toEqual([valid]);
    expect(report).toHaveLength(1);
    expect(report[0].reason).toBe('Нарушены границы OHLC');
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('Итоговая минута индекса в 23:50 сохраняется', () => {
  const report: SkippedCandle[] = [];
  const close = { ...valid, time: Date.parse('2026-12-04T23:50:00+03:00') / 1000 };
  const afterClose = { ...valid, time: Date.parse('2026-12-04T23:51:00+03:00') / 1000 };
  expect(filterCandles([close, afterClose], 'IRUS', '1m', report)).toEqual([close]);
  expect(report).toHaveLength(1);
  expect(report[0].reason).toBe('Время вне доступного окна торгов МСК');
});
