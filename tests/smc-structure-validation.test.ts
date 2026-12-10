import { expect, test } from 'bun:test';
import { pivots, structure, type SmcInput } from '../src/trading-intelligence/smc';
import { candles, prices, pivotOptions, structureEvents, structureStates, protectedEvents } from './fixtures/smc-validation/structure';

function summary(input: SmcInput, changeLevel: 'last' | 'protected' = 'last') {
  return structure(input, pivotOptions, { changeLevel }).events.map(event => {
    const pivotIndex = input.bars.findIndex(bar => bar.time === event.pivotTime);
    return [event.kind, pivotIndex, event.index, event.price, event.direction];
  });
}
function stateSummary(input: SmcInput) {
  return structure(input, pivotOptions).states.map(state => [state.trend, state.high?.index ?? null,
    state.low?.index ?? null, state.protectedHigh?.index ?? null, state.protectedLow?.index ?? null]);
}
for (const received of [undefined, 10000]) {
  test(`Полная независимая таблица событий и защищённых уровней, received=${received}`, () => {
    const input = candles(prices, received), output = structure(input, pivotOptions);
    expect(summary(input)).toEqual(structureEvents);
    expect(stateSummary(input)).toEqual(structureStates);
    output.events.forEach((event, i) => {
      const [kind, origin, index, price] = structureEvents[i];
      const pivotKind = ['HH', 'LH', 'EH'].includes(kind) || event.direction === 'bullish' ? 'high' : 'low';
      const pivotId = `SYNTH/1m/fixture-1/${JSON.stringify(pivotOptions)}/${pivotKind}/${origin * 60}`;
      const config = { pivotOptions, equalToleranceTicks: 1, breakTicks: 1, breakComparison: 'at-least', changeLevel: 'last', tickSize: .1 };
      const scope = `SYNTH/1m/fixture-1/${JSON.stringify(config)}`;
      // В режиме last каждое break-событие ссылается на обычную активацию,
      // созданную на подтверждении pivot origin+1 для окна 1/1.
      const levelId = kind === 'BOS' || kind === 'CHoCH' ? `${scope}/level/structural/${pivotId}/${origin+1}` : undefined;
      expect(event).toEqual({ id: `${scope}/${levelId ?? pivotId}/${kind}`, kind,
        direction: structureEvents[i][4], index, price, pivotId, pivotTime: origin * 60,
        confirmedAt: (index + 1) * 60, availableAt: received ?? (index + 1) * 60,
        ...(levelId ? {levelId} : {}) });
    });
    // Каждый префикс проверяется против заранее заданной таблицы, включая состояние protected.
    for (let n = 0; n <= prices.length; n++) {
      const prefix = { ...input, bars: input.bars.slice(0, n) };
      expect(summary(prefix)).toEqual(structureEvents.filter(event => event[2] < n));
      expect(stateSummary(prefix)).toEqual(structureStates.slice(0, n));
      expect(structure(prefix, pivotOptions).events).toEqual(output.events.filter(event => event.index < n));
      expect(structure(prefix, pivotOptions).states).toEqual(output.states.slice(0, n));
    }
  });
}
test('Зеркальный нисходящий ряд: LL, LH, EL, HL, HH, bearish BOS и оба CHoCH', () => {
  const input = candles(prices.map(price => -price));
  const reverse = { HH: 'LL', HL: 'LH', LH: 'HL', LL: 'HH', EH: 'EL', EL: 'EH', BOS: 'BOS', CHoCH: 'CHoCH' };
  expect(summary(input)).toEqual(structureEvents.map(([kind, origin, index, price, direction]) => [reverse[kind], origin, index, -price,
    direction === 'neutral' ? 'neutral' : direction === 'bullish' ? 'bearish' : 'bullish']));
  expect(stateSummary(input)).toEqual(structureStates.map(([trend, high, low, protectedHigh, protectedLow]) => [
    trend === 'unknown' ? trend : trend === 'bullish' ? 'bearish' : 'bullish', low, high, protectedLow, protectedHigh]));
});
test('Соглашения A и B различаются на пробое latest low=12 при protected low=10', () => {
  const input = candles(prices);
  expect(summary(input, 'protected')).toEqual(protectedEvents);
  const protectedResult = structure(input, pivotOptions, { changeLevel: 'protected' });
  expect(protectedResult.states.map(state => state.trend)).toEqual([
    'unknown','unknown','unknown','unknown','unknown','bullish','bullish','bullish','bullish','bullish','bullish','bullish','bullish']);
  expect(protectedResult.states.slice(5).map(state => state.protectedLow?.index)).toEqual([4,4,4,4,4,4,4,10]);
  // Пробой защищённого 10 вниз, затем возврат наверх очищает устаревший protected high.
  const extended = candles([...prices.slice(0, 10), 9.9, 11, 14.2]);
  const breaks = structure(extended, pivotOptions, { changeLevel: 'protected' }).events.filter(event => event.kind === 'CHoCH');
  expect(breaks.map(event => [event.index, event.price, event.direction])).toEqual([[10,10,'bearish'],[12,13,'bullish']]);
  expect(structure(extended, pivotOptions, { changeLevel: 'protected' }).protectedHigh).toBeUndefined();
});
test('Равные экстремумы сохраняют unknown; разные масштабы независимы', () => {
  const input = candles([10,12,8,12,8,10]);
  expect(summary(input)).toEqual([['EH',3,4,12,'neutral'],['EL',4,5,8,'neutral']]);
  expect(structure(input,pivotOptions).trend).toBe('unknown');
  const internal = pivots(input,{...pivotOptions,scale:'internal'});
  const swing = pivots(input,{...pivotOptions,left:2,right:2});
  expect(internal.filter(p=>p.status==='confirmed').map(p=>[p.kind,p.index])).toEqual([['high',1],['low',2],['high',3],['low',4]]);
  expect(swing.filter(p=>p.status==='confirmed')).toEqual([]);
  expect(internal[0].id).not.toBe(pivots(input,pivotOptions)[0].id);
});
test('Касание и тень не пробивают; ровно тик подтверждает, старый numeric режим требует больше', () => {
  for (const [price, expected] of [[14, false],[14.05,false],[14.1,true],[14.2,true]] as const) {
    const input = candles([...prices.slice(0,6),price]);
    input.bars[6].high = 15; // Прокол тенью остаётся при всех четырёх закрытиях.
    const bos = structure(input,pivotOptions).events.filter(e=>e.kind==='BOS');
    expect(bos.length).toBe(expected?1:0);
  }
  expect(structure(candles(prices.slice(0,7)),pivotOptions,1).events.filter(e=>e.kind==='BOS')).toEqual([]);
  const repeated = candles([...prices.slice(0,7),14,14.2]);
  repeated.bars[7].high=15; repeated.bars[8].high=15;
  expect(structure(repeated,pivotOptions).events.filter(e=>e.kind==='BOS').map(e=>e.index)).toEqual([6]);
});
test('Подтверждение нового low и BOS на одном баре: сначала pivot, затем break', () => {
  const input = candles([...prices.slice(0,5),14.1]);
  expect(summary(input)).toEqual([['HH',3,4,14,'neutral'],['HL',4,5,10,'neutral'],['BOS',3,5,14,'bullish']]);
  expect(structure(input,pivotOptions).protectedLow?.index).toBe(4);
});
test('Открытая, задержанная, исправленная история и изменения последнего бара', () => {
  const input = candles(prices);
  const closed = structure({...input,bars:input.bars.slice(0,-1)},pivotOptions);
  input.bars[12].closed=false;
  expect(structure(input,pivotOptions)).toEqual(closed);
  input.bars[12].close=100;input.bars[12].high=100;
  expect(structure(input,pivotOptions)).toEqual(closed);
  const delayed=candles(prices);
  delayed.bars[4].availableAt=9000;
  expect(structure({...delayed,asOf:8000},pivotOptions).states.length).toBe(4);
  const loaded=structure({...delayed,asOf:10000},pivotOptions);
  expect(loaded.events.map(e=>[e.kind,e.index])).toEqual(structureEvents.map(e=>[e[0],e[2]]));
  expect(loaded.events.every(e=>e.availableAt>=9000)).toBe(true);
  const revised={...candles(prices),version:'revision-2'};
  revised.bars[3]={...revised.bars[3],open:13.5,high:13.5,low:13.5,close:13.5};
  expect(structure(revised,pivotOptions).events[0].id).not.toBe(structure(candles(prices),pivotOptions).events[0].id);
  expect(structure(revised,pivotOptions).events[0].price).toBe(13.5);
});

test('Каждый префикс режима protected и настройки событий проверяются независимо',()=>{
 const input=candles(prices,10000);
 const expectedProtected=[null,null,null,null,null,4,4,4,4,4,4,4,10];
 for(let n=0;n<=prices.length;n++){
  const prefix={...input,bars:input.bars.slice(0,n)};
  expect(summary(prefix,'protected')).toEqual(protectedEvents.filter(e=>e[2]<n));
  const state=structure(prefix,pivotOptions,{changeLevel:'protected'});
  expect(state.protectedLow?.index??null).toBe(n?expectedProtected[n-1]:null);
  expect(state.protectedHigh).toBeUndefined();
 }
 const a=structure(input,pivotOptions),b=structure(input,pivotOptions,{changeLevel:'protected'});
 expect(a.events[0].id).not.toBe(b.events[0].id);
 expect(structure({...input,tickSize:.01},pivotOptions).events[0].id).not.toBe(a.events[0].id);
 expect(pivots(input,{scale:'swing',right:1,left:1,equalPolicy:'reject'})).toEqual(pivots(input,pivotOptions));
});

test('Повтор снимка идемпотентен отдельно от математического oracle',()=>{
 const input=candles(prices,10000);
 expect(structure(structuredClone(input),pivotOptions)).toEqual(structure(input,pivotOptions));
});
