import { harmonicCard,patternStatus } from './harmonic-card';
import { instruments, intradaySeconds, timeframes } from '../data/instruments';
import type { Instrument,Timeframe } from '../data/instruments';
import { loadDataVersion,loadMarketPage } from '../data/market';
import type { MarketPage } from '../data/market';
import type { harmonicOverlay } from '../chart/harmonic-overlay';
import { priceStep } from '../drawings/price-labels';
import { defaults,detect,historyLimit,rules } from '../harmonic/patterns';
import type { Pattern } from '../harmonic/patterns';
import './harmonic.css';

const hunterFrames = timeframes.filter(frame => (intradaySeconds[frame] ?? Infinity) >= 3600);

export function installHunter(draw: ReturnType<typeof harmonicOverlay>,select:(instrument:Instrument,frame:Timeframe)=>Promise<void>) {
  const enabled=document.querySelector<HTMLInputElement>('#hunter-enabled')!;
  const open=document.querySelector<HTMLButtonElement>('#hunter-open')!;
  const settings=document.createElement('details');
  settings.innerHTML=`<summary>Настройки Harmonic Hunter</summary>
    <label>Начальная глубина <input name="minDepth" type="number" min="1" max="45" value="5"></label>
    <label>Конечная глубина <input name="maxDepth" type="number" min="1" max="45" value="30"></label>
    <label>Шаг глубины <input name="step" type="number" min="1" max="45" value="5"></label>
    <label>Допуск коэффициентов <input name="tolerance" type="number" min="0" max="0.05" step="0.01" value="0.04"></label>
    <label>Буфер SL, шагов цены <input name="bufferTicks" type="number" min="1" max="100" value="1"></label>
    <label>Цели по ноге <select name="basis"><option>CD</option><option>AD</option></select></label>
    <label>Направление <select name="direction"><option>Все</option><option>Long</option><option>Short</option></select></label>
    ${Object.keys(rules).map(name=>`<label><input name="${name}" type="checkbox" checked> ${name}</label>`).join('')}
    <label><input name="ratios" type="checkbox" checked> Коэффициенты</label>
    <label><input name="fill" type="checkbox" checked> Заливка</label>
    <label><input name="broken" type="checkbox" checked> Сломанные модели</label>`;
  document.getElementById('hunter-card')!.append(settings);
  const controls=Array.from(settings.querySelectorAll<HTMLInputElement|HTMLSelectElement>('input,select'));
  const values = new Map(controls.map(input=>[input.name,input]));
  const checked=(name:string)=>(values.get(name) as HTMLInputElement).checked;
  const key='replicatw.harmonic.preferences';
  try {
    const stored=JSON.parse(localStorage.getItem(key)??'{}');
    enabled.checked=stored.enabled===true;
    for (const input of controls) {
      if (input instanceof HTMLInputElement && input.type==='checkbox') input.checked=stored[input.name]!==false;
      else if (typeof stored[input.name]==='string') {
        const initial=input.value;
        input.value=stored[input.name];
        if (!input.value || !input.checkValidity()) input.value=initial;
      }
    }
  } catch { /* Используем начальные настройки. */ }
  function save() {
    try { localStorage.setItem(key,JSON.stringify(Object.fromEntries([
      ['enabled',enabled.checked],...controls.map(input=>[input.name,input.type==='checkbox'?checked(input.name):input.value])
    ]))); } catch { /* Настройки действуют до закрытия страницы. */ }
  }

  const dialog=document.createElement('dialog');
  dialog.className='drawing-style hunter-sheet';
  dialog.setAttribute('aria-label','Паттерны');
  dialog.innerHTML='<header class="debug-heading"><h2>Паттерны</h2><form method="dialog"><button class="debug-close" aria-label="Закрыть">×</button></form></header><nav></nav><div class="hunter-scroll"><table></table></div>';
  document.body.append(dialog);
  const nav=dialog.querySelector('nav')!;
  const table=dialog.querySelector('table')!;
  const cells= new Map<string,HTMLTableCellElement>();
  const mkKey=(i:Instrument,f:Timeframe)=>i.ticker+'/'+f;
  const header=table.createTHead().insertRow();
  for (const label of ['Тикер',...hunterFrames]) header.appendChild(document.createElement('th')).textContent=label;
  const body=table.createTBody();
  for (const instrument of instruments) {
    const row=body.insertRow();row.appendChild(document.createElement('th')).textContent=instrument.ticker;
    for (const frame of hunterFrames) cells.set(mkKey(instrument,frame),row.insertCell());
  }
  let tab=0;
  const cache=new Map<string,{stamp:string;models:Pattern[]}>();
  const failures=new Set<string>();
  let active:{i:Instrument;f:Timeframe;page:MarketPage}|undefined;
  let pending:{key:string;id:string;focus:boolean}|undefined;
  let scan:AbortController|undefined;
  function visible(p:Pattern) {
    const direction=values.get('direction')!.value;
    return checked(p.name) && (direction==='Все' || p.bull===(direction==='Long')) &&
      (checked('broken') || p.status!=='invalidated');
  }
  function calculate(i:Instrument,f:Timeframe,page:MarketPage) {
    const k=mkKey(i,f);
    const stamp=page.dataVersion+'/'+page.updatedAt+'/'+page.candles.at(-1)?.time;
    let result=cache.get(k);
    if (result?.stamp!==stamp) {
      const config={...defaults};
      for (const field of ['minDepth','maxDepth','step','bufferTicks','tolerance'] as const) config[field]=Number(values.get(field)!.value);
      config.basis=values.get('basis')!.value==='AD'?'AD':'CD';
      result={stamp,models:detect(page.candles.slice(-500),priceStep(i.ticker)!,config,visible)};
      cache.set(k,result);
    }
    return result.models;
  }
  const card=harmonicCard(p=>{
    if (!active) return;
    pending={key:mkKey(active.i,active.f),id:p.id,focus:true};
    showActive();
  });
  function showActive() {
    if (!enabled.checked || !active) { draw();card([]);return; }
    const {i,f,page}=active;
    const models=calculate(i,f,page).filter(visible);
    const selection=pending?.key===mkKey(i,f)?pending:undefined;
    const p=selection ? models.find(m=>m.id===selection.id) : undefined;
    card(models.filter(m=>m===p || m.status==='forming' || m.status==='in_prz'),p,i.ticker);
    draw(p,i.ticker,Boolean(selection?.focus),checked('ratios'),checked('fill'));
    if (selection && p) selection.focus=false;
  }
  let recentHistory = new Set<Pattern>();
  function renderCell(i:Instrument,f:Timeframe) {
    const k=mkKey(i,f),cell=cells.get(k)!;
    cell.replaceChildren();
    if (failures.has(k)) { cell.textContent='н/д';return; }
    const result=cache.get(k);
    if (!result) {cell.textContent='…';return;}
    for (const p of result.models) {
      if (tab===2 && !recentHistory.has(p)) continue;
      if (!visible(p) || tab!==(p.status==='in_prz'?0:p.status==='forming'?1:2)) continue;
      const btn=document.createElement('button');
      btn.className=(p.bull?'hunter-up':'hunter-down')+(p.status==='completed'?' outcome-profit':p.status==='invalidated'&&p.touch!==undefined?' outcome-stop':'');btn.textContent=(p.bull?'▲ ':'▼ ')+p.name;
      btn.title=i.ticker+' · '+f+' · '+patternStatus[p.status];
      btn.onclick=async ()=>{
        pending={key:k,id:p.id,focus:true};
        enabled.checked=true;save();dialog.close();
        await select(i,f);
        showActive();
      };
      cell.append(btn);
    }
  }
  function render() {
    if (tab===2) {
      const history = [...cache.entries()].filter(([key])=>!failures.has(key))
        .flatMap(([,result])=>result.models.filter(p=>p.endedAt!==undefined));
      recentHistory = new Set(history.sort((a,b)=>b.endedAt!-a.endedAt!).slice(0,historyLimit));
    }
    Array.from(nav.children).forEach((button,n)=>button.setAttribute('aria-pressed',String(n===tab)));
    for (const i of instruments) for (const f of hunterFrames) renderCell(i,f);
  }
  for (const [n,label] of ['В зоне PRZ','Формируются','История'].entries()) {
    const btn=document.createElement('button');btn.textContent=label;btn.onclick=()=>{tab=n;render();};nav.append(btn);
  }
  let scheduledRender = 0;
  function scheduleRender() {
    if (scheduledRender) return;
    scheduledRender = requestAnimationFrame(()=>{
      scheduledRender = 0;
      if (dialog.open) render();
    });
  }
  function validateDepths() {
    const maximum=values.get('maxDepth')!;
    maximum.setCustomValidity(Number(maximum.value)<Number(values.get('minDepth')!.value)?
      'Конечная глубина должна быть не меньше начальной.':'');
  }
  enabled.onchange=()=>{save();showActive();};
  settings.onchange=()=>{
    validateDepths();
    if (controls.some(input=>!input.value || !input.reportValidity())) return;
    save();cache.clear();showActive();
  };
  dialog.onclose=()=>scan?.abort();
  open.onclick=async event=>{
    event.preventDefault();
    document.querySelector<HTMLDialogElement>('#strategies')!.close();
    dialog.showModal();scan?.abort();scan=new AbortController();
    const signal=scan.signal;
    failures.clear();render();
    const jobs=instruments.flatMap(i=>hunterFrames.map(f=>({i,f})));
    try {
      const version=await loadDataVersion(signal);
      let next=0;
      async function worker() {
        while (!signal.aborted && next<jobs.length) {
          const {i,f}=jobs[next++];
          try {
            const page=await loadMarketPage(i,f,0,signal,'no-cache',version);
            if (signal.aborted) return;
            calculate(i,f,page);
          } catch { if (signal.aborted) return; failures.add(mkKey(i,f)); }
          if (tab===2) scheduleRender(); else renderCell(i,f);
        }
      }
      await Promise.all([worker(),worker(),worker()]);
    } catch {
      if (!signal.aborted) { for (const k of cells.keys()) failures.add(k);render(); }
    }
  };
  return (i:Instrument,f:Timeframe,page:MarketPage)=>{
    if (!hunterFrames.includes(f)) {
      if (active) {
        active = undefined;
        draw();
        card([]);
      }
      return;
    }
    active={i,f,page};
    showActive();
    if (dialog.open) {
      calculate(i,f,page);
      failures.delete(mkKey(i,f));
      scheduleRender();
    }
  };
}
