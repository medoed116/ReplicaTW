import { test, expect } from 'bun:test';
import { elderScanSignal, elderSignal } from '../src/chart/elder-signals';

function trendCandles(direction: 1 | -1) {
  const candles = Array.from({ length: 260 }, (_, index) => {
    const close = 100 + index * direction * 0.15;
    return { time: index * 3600, open: close, high: close + 0.08, low: close - 0.08, close, volume: 1000 };
  });
  const signalIndex = 258;
  const pullbackStart = candles[signalIndex - 2].close - direction * 0.2;
  candles[signalIndex - 2] = { time: (signalIndex - 2) * 3600, open: pullbackStart, high: pullbackStart + 0.06, low: pullbackStart - 0.06, close: pullbackStart, volume: 1000 };
  const pullback = pullbackStart - direction * 0.3;
  candles[signalIndex - 1] = { time: (signalIndex - 1) * 3600, open: pullback, high: pullback + 0.06, low: pullback - 0.06, close: pullback, volume: 1000 };
  const updatedPrior = candles[signalIndex - 1];
  const breakout = direction === 1 ? updatedPrior.high + 0.1 : updatedPrior.low - 0.1;
  candles[signalIndex] = { time: signalIndex * 3600, open: breakout, high: breakout + 0.08, low: breakout - 0.08, close: breakout, volume: 1000 };
  return candles;
}

test('Сигнал Элдера вычисляется по последней закрытой свече с уровнями предыдущей свечи и локальным стопом', () => {
  const buy = elderSignal(trendCandles(1), 'force');
  expect(buy.status).toBe('STRONG BUY');
  expect(buy.entry).toBeGreaterThan(0);
  expect(buy.stop).toBeLessThan(buy.entry!);

  const sell = elderSignal(trendCandles(-1), 'force');
  expect(sell.status).toBe('STRONG SELL');
  expect(sell.entry).toBeLessThan(sell.stop!);

});

test('Недостаточная история не формирует сигнал', () => {
  expect(elderSignal(trendCandles(1).slice(0, 100), 'force').status).toBe('WAIT');
});

test('Сканер сохраняет последнее историческое срабатывание и возвращает его время для перехода', () => {
  const candles = trendCandles(1);
  const lastClose = candles.at(-1)!.close;
  for (let i = 0; i < 5; i++) candles.push({ time: (260 + i) * 3600, open: lastClose, high: lastClose + 0.03, low: lastClose - 0.03, close: lastClose, volume: 1000 });
  const result = elderScanSignal(candles, 'force', false);
  expect(result.status).toBe('STRONG BUY');
  expect(result.historical).toBe(true);
  expect(result.candleTime).toBe(258 * 3600);
});
