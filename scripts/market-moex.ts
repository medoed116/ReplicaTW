import { fetchTable, getCandles, getMarketClosed } from '../src/data/moex';
import type { MoexCandle, MoexInterval } from '../src/data/moex';
import { getMoscowDate } from '../src/data/moscow-time';
import type { PublishedInstrument } from '../src/data/instruments';

export function shiftDate(date: string, days: number): string {
  const result = new Date(date + 'T00:00:00Z');
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

interface Contract {
  code: string;
  first: string;
  last: string;
}

export async function findContracts(instrument: PublishedInstrument): Promise<Contract[]> {
  if (!('series' in instrument)) return [];
  const url = new URL('https://iss.moex.com/iss/statistics/engines/futures/markets/forts/series.json');
  url.search = new URLSearchParams({
    'iss.meta': 'off',
    asset_code: instrument.series,
    show_expired: '1',
  }).toString();

  const contracts = new Map<string, Contract>();
  const tickerPattern = new RegExp(`^${instrument.contract}[FGHJKMNQUVXZ]\\d{1,2}$`);
  let start = 0;
  while (true) {
    url.searchParams.set('start', String(start));
    const { columns, data } = await fetchTable(url, 'series');
    if (data.length === 0) break;
    const keys = columns.map(column => column.toLowerCase());
    const codeIndex = keys.indexOf('secid');
    const firstIndex = keys.indexOf('start_date');
    const lastIndex = keys.indexOf('expiration_date');
    if ([codeIndex, firstIndex, lastIndex].includes(-1)) {
      throw new Error(`Поля списка контрактов ${instrument.ticker}: ${columns.join(', ')}`);
    }

    const previous = contracts.size;
    for (const row of data) {
      const [code, first, last] = [row[codeIndex], row[firstIndex], row[lastIndex]];
      if (typeof code === 'string' && tickerPattern.test(code)
        && typeof first === 'string' && typeof last === 'string') {
        contracts.set(code, { code, first: first.slice(0, 10), last: last.slice(0, 10) });
      }
    }
    if (previous === contracts.size) break;
    start += data.length;
  }
  if (contracts.size === 0) throw new Error(`MOEX не вернула срочные контракты ${instrument.ticker}`);
  return [...contracts.values()].sort((a, b) => a.last.localeCompare(b.last));
}

export async function loadMoexHistory(
  instrument: PublishedInstrument, contracts: Contract[], interval: MoexInterval, from: string, till: string,
): Promise<MoexCandle[]> {
  if (!('series' in instrument)) {
    return getCandles(instrument.contract, interval, from, till, instrument.ticker === 'SBER' ? 'shares' : 'forts');
  }

  const candles: MoexCandle[] = [];
  let next = from;
  for (const contract of contracts) {
    if (contract.last < next || contract.first > till) continue;
    const begin = next > contract.first ? next : contract.first;
    const end = till < contract.last ? till : contract.last;
    if (begin > end) continue;
    const page = await getCandles(contract.code, interval, begin, end, 'forts');
    candles.push(...page.filter(candle => {
      const date = getMoscowDate(new Date(candle.time * 1000));
      return date >= begin && date <= end;
    }));
    if (end === till) break;
    next = shiftDate(end, 1);
  }
  return candles;
}

export function loadMoexSession(
  instrument: PublishedInstrument, contracts: Contract[], date: string,
): Promise<boolean | undefined> | undefined {
  const code = 'series' in instrument ? contracts.find(contract => contract.first <= date && contract.last >= date)?.code
    : instrument.contract;
  if (!code) return undefined;
  return getMarketClosed(code, instrument.ticker === 'SBER' ? 'shares' : 'forts').catch(error => {
    console.warn(`${instrument.ticker}: статус торгов недоступен (${error})`);
    return undefined;
  });
}
