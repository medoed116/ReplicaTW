import type { CandlestickData, UTCTimestamp } from 'lightweight-charts';

const prices = [
  89.4, 91.7, 90.3, 92.5, 94.8, 93.0, 91.6, 92.8, 90.0, 88.2, 86.9, 88.7,
  91.4, 90.8, 94.3, 97.2, 96.4, 99.3, 102.7, 101.1, 99.5, 103.4, 105.2, 103.6,
  104.8, 101.9, 100.1, 101.5, 98.6, 96.9, 99.7, 100.8, 103.5, 105.0, 104.2, 107.6,
  110.9, 108.7, 111.4, 113.8, 112.6, 115.2, 117.1, 114.9, 116.3, 119.5, 118.1, 120.8,
];
const startTime = Date.UTC(2026, 8, 1) / 1000;

export const demoCandles: CandlestickData<UTCTimestamp>[] = prices.map((close, index) => {
  const open = prices[index - 1] ?? 88.8;
  return {
    time: (startTime + index * 86400) as UTCTimestamp,
    open,
    high: Math.max(open, close) + 0.6 + (index % 4) * 0.32,
    low: Math.min(open, close) - 0.5 - ((index * 3) % 5) * 0.24,
    close,
  };
});
