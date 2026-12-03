import { writeFile } from 'node:fs/promises';
import { boardPath, fetchTable } from '../src/data/moex';
import type { Instrument } from '../src/data/instruments';
import type { MinuteLevel, Tape } from '../src/data/footprint';

type Table = Awaited<ReturnType<typeof fetchTable>>;

export function tradeAccumulator() {
  const seen = new Set<string>();
  const cells = new Map<string, MinuteLevel>();
  function add({ columns, data }: Table): void {
    const names = columns.map(name => name.toUpperCase());
    const [id, time, price, qty, side, date, system] =
      ['TRADENO', 'TRADETIME', 'PRICE', 'QUANTITY', 'BUYSELL', 'TRADEDATE', 'SYSTIME'].map(name => names.indexOf(name));
    if ([id, time, price, qty].includes(-1) || (date < 0 && system < 0)) {
      throw new Error('В ленте нет номера, даты, времени, цены или объёма сделки: ' + columns.join(', '));
    }
    for (const row of data) {
      const number = String(row[id]);
      if (!number || row[id] == null) throw new Error('Пустой номер сделки: ' + JSON.stringify(row));
      if (seen.has(number)) continue;
      const sys = String(row[system] ?? '');
      const day = String(row[date] ?? sys.slice(0, 10));
      const clock = String(row[time]).slice(0, 8);
      let stamp = Date.parse(day + 'T' + clock + '+03:00') / 1000;
      // SYSTIME — время обработки. Для сделки перед полуночью обработка возможна уже на следующие сутки.
      if (!row[date] && clock > sys.slice(11, 19)) stamp -= 86400;
      const p = Number(row[price]);
      const q = Number(row[qty]);
      if (!Number.isFinite(stamp) || !Number.isFinite(p) || p <= 0 || !Number.isSafeInteger(q) || q <= 0) {
        throw new Error('Некорректная строка сделок: ' + JSON.stringify(Object.fromEntries(columns.map((name, i) => [name, row[i]]))));
      }
      seen.add(number);
      const minute = Math.floor(stamp / 60) * 60;
      const key = minute + '/' + p;
      const cell = cells.get(key) ?? [minute, p, 0, 0, 0];
      cell[row[side] === 'B' ? 3 : row[side] === 'S' ? 2 : 4] += q;
      cells.set(key, cell);
    }
  }
  return { add, count: () => seen.size, levels: () => [...cells.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]) };
}

export async function publishTape(instrument: Instrument, security: string, updatedAt: string, output: string) {
  const market = boardPath(instrument.ticker === 'SBER' ? 'shares' : 'forts');
  const url = new URL('https://iss.moex.com/iss/engines/' + market + '/securities/' + security + '/trades.json');
  url.searchParams.set('iss.meta', 'off');
  url.searchParams.set('iss.only', 'trades');
  const acc = tradeAccumulator();
  try {
    // Читаем с конца ленты; пересечения страниц при появлении новых сделок убираем по TRADENO.
    url.searchParams.set('reversed', '1');
    url.searchParams.set('limit', '5000');
    for (let start = 0; start < 20000;) {
      url.searchParams.set('start', String(start));
      const table = await fetchTable(url, 'trades');
      if (!table.data.length) break;
      if (!start) {
        const keys = table.columns.map(name => name.toUpperCase());
        const stamp = (row: unknown[]) => [row[keys.indexOf('SYSTIME')], row[keys.indexOf('TRADETIME')]].join(' / ');
        console.log(security + ': первая страница ленты ' + stamp(table.data[0]) + ' — ' + stamp(table.data.at(-1)!));
      }
      const before = acc.count();
      acc.add(table);
      if (acc.count() === before) break;
      start += table.data.length;
    }
    console.log(instrument.ticker + ': сделок в кластерах ' + acc.count());
  } catch (error) {
    console.warn(instrument.ticker + ': лента сделок недоступна: ' + error);
  }
  const tape: Tape = { security, updatedAt, levels: acc.levels() };
  await writeFile(output + '/footprint.json', JSON.stringify(tape));
}
