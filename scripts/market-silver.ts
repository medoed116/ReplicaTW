import type { MoexCandle } from '../src/data/moex';

export async function loadSilverSample(): Promise<MoexCandle[]> {
  const url = 'https://raw.githubusercontent.com/getdata-finance/xagusd-1m-ohlcv-metals-historical-data/main/XAGUSD_1m.csv';
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`GetData вернула HTTP ${response.status}`);

  const [header, ...rows] = (await response.text()).trim().split(/\r?\n/);
  if (header !== 'datetime,open,high,low,close,volume') {
    throw new Error('Неизвестный формат архива XAGUSD');
  }

  const candles = new Map<number, MoexCandle>();
  for (const row of rows) {
    const [date, ...fields] = row.split(',');
    const time = Date.parse(date) / 1000;
    const [open, high, low, close, volume] = fields.map(field => field ? Number(field) : NaN);
    if (![time, open, high, low, close, volume].every(Number.isFinite)) {
      throw new Error('В архиве XAGUSD есть некорректное значение');
    }
    candles.set(time, { time, open, high, low, close, volume });
  }
  return [...candles.values()].sort((a, b) => a.time - b.time);
}
