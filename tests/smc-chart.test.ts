import {test,expect} from 'bun:test';
import {smcChartInput,smcShapes} from '../src/chart/smc-view';
import {workload,allAdapters} from '../scripts/helpers/memory-workloads';
import {adapters} from '../src/trading-intelligence/workers/adapters';
test('Chart contract excludes unconfirmed tail, preserves prices and snapshot availability',()=>{const w=workload('fvg',20,'ordinary'),now=w.input.asOf;const r=smcChartInput(w.input.bars,'X','D',.1,2,now);expect(r.bars.length).toBe(19);expect(r.bars[0].closeTime).toBe(w.input.bars[1].time);expect(r.bars.every(b=>b.availableAt===now)).toBe(true);expect(w.input.bars.length).toBe(20);});
test('All nine chart projections use finite source geometry and deterministic source times',()=>{for(const a of allAdapters){const w=workload(a,70,'ordinary'),r=adapters[a].create(w.input,w.command as any).snapshot(),shapes=smcShapes(a,r,w.input.bars);expect(shapes.every(s=>Number.isFinite(s.time)&&Number.isFinite(s.low)&&Number.isFinite(s.high))).toBe(true);expect(smcShapes(a,r,w.input.bars)).toEqual(shapes);}});
