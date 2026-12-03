import { boardPath, fetchTable, getCandles } from '../src/data/moex';
const day = '2026-12-03';
const time = 1796322240;
const ticker = 'NGZ6';
const candles = await getCandles(ticker, '1m', day, day, 'forts');
console.log('Свечи NGZ6', candles.filter(c => Math.abs(c.time - time) <= 120));
console.log('Некорректные свечи', candles.filter(c => c.high < Math.max(c.open, c.close) || c.low > Math.min(c.open, c.close) || c.volume < 0));
const url = new URL('https://iss.moex.com/iss/engines/' + boardPath('forts') + '/securities/' + ticker + '/trades.json?iss.only=trades&iss.meta=off&limit=5000&reversed=1');
const byId = new Map<string, {clock: string; price: number; quantity: number}>();
let from: string | undefined, to: string | undefined;
for (let start = 0; start < 40000;) {
  url.searchParams.set('start', String(start));
  const { columns, data } = await fetchTable(url, 'trades');
  if (!data.length) break;
  const [id, clock, price, quantity] = ['TRADENO','TRADETIME','PRICE','QUANTITY'].map(key => columns.indexOf(key));
  from = String(data.at(-1)![clock]); to ??= String(data[0][clock]);
  for (const row of data) if (String(row[clock]).startsWith('21:24:')) byId.set(String(row[id]), {clock:String(row[clock]), price:Number(row[price]), quantity:Number(row[quantity])});
  if (from < '21:24:00') break;
  start += data.length;
}
const trades = [...byId.entries()].sort(([a], [b]) => BigInt(a) < BigInt(b) ? -1 : 1).map(([,trade]) => trade);
console.log('Диапазон ленты', from, to);
const prices = trades.map(trade => trade.price);
if (trades.length) console.log('OHLCV по сделкам', {count:trades.length, open:prices[0],high:Math.max(...prices),low:Math.min(...prices),close:prices.at(-1),volume:trades.reduce((sum,trade) => sum + trade.quantity, 0)});
