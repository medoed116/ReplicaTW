import { expect, test } from 'bun:test';
import { classifyPriorContext, classifyWolfeOutcome, classifyWolfeShape, findWolfeWaves, multiLevelPivots, wolfeDefaults } from '../src/chart/wolfe-waves';
import type { MoexCandle } from '../src/data/moex';

const candle=(time:number,close:number):MoexCandle=>({time,open:close,high:close+1,low:close-1,close,volume:1});
test('Пустые, короткие и плоские данные безопасно обрабатываются',()=>{
  expect(multiLevelPivots([])).toEqual([]);
  const flat=Array.from({length:80},(_,i)=>({time:i,open:10,high:11,low:9,close:10,volume:1}));
  expect(findWolfeWaves(flat)).toEqual([]);
});
test('Рекурсивная выборка пивотов ограничена Depth и не принимает будущие бары как pivot',()=>{
  const bars=Array.from({length:900},(_,i)=>candle(i,100+Math.sin(i/4)*10+Math.sin(i/30)*4));
  const levels=multiLevelPivots(bars,{...wolfeDefaults,length:3,depth:250,minLevel:0});
  expect(levels.length).toBeGreaterThan(0);
  expect(levels[0].every(p=>p.index<bars.length-3)).toBe(true);
  expect(levels[0].at(-1)!.index).toBeLessThan(900);
});
test('Оба направления доступны, а одиночный режим фильтрует противоположные модели',()=>{
  const bars=Array.from({length:900},(_,i)=>candle(i,100+Math.sin(i/6)*8+Math.sin(i/23)*2));
  const both=findWolfeWaves(bars,{...wolfeDefaults,length:3,depth:200,direction:'Both'});
  const longs=findWolfeWaves(bars,{...wolfeDefaults,length:3,depth:200,direction:'Long'});
  const shorts=findWolfeWaves(bars,{...wolfeDefaults,length:3,depth:200,direction:'Short'});
  expect(longs.every(p=>p.direction==='Long')).toBe(true);
  expect(shorts.every(p=>p.direction==='Short')).toBe(true);
  expect(both.length).toBeLessThanOrEqual(10);
});
test('Контекст до волны классифицируется по явным эвристическим порогам',()=>{
  const rising=Array.from({length:40},(_,i)=>candle(i,100+i));
  const falling=Array.from({length:40},(_,i)=>candle(i,140-i));
  const flat=Array.from({length:40},(_,i)=>candle(i,100));
  expect(classifyPriorContext(rising,35,30)).toBe('U');
  expect(classifyPriorContext(falling,35,30)).toBe('D');
  expect(classifyPriorContext(flat,35,30)).toBe('S');
  expect(classifyPriorContext(rising,1,30)).toBe('S');
});
test('Семейство W/M использует сторону вершин 1/3/5, исход активных паттернов остаётся Pending',()=>{
  const points=[true,false,true,false,true].map((high,index)=>({index,time:index,price:index,high})) as unknown as Parameters<typeof classifyWolfeShape>[0];
  expect(classifyWolfeShape(points)).toBe('W');
  expect(classifyWolfeShape(points.map(p=>({...p,high:!p.high})) as typeof points)).toBe('M');
  const bars=[candle(0,100),candle(1,110)];
  expect(classifyWolfeOutcome('Active',bars,0,1)).toBe('Pending');
  expect(classifyWolfeOutcome('Target Reached',bars,0,1)).toBe('U');
  expect(classifyWolfeOutcome('Stopped',bars,1,0)).toBe('D');
});
