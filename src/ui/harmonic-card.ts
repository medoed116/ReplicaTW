import type { Pattern } from '../harmonic/patterns';
import type { Instrument } from '../data/instruments';
import { createPriceLabelFormatter } from '../drawings/price-labels';

export const patternStatus = {
  forming: 'Формируется', in_prz: 'В зоне PRZ', completed: 'Отработан', invalidated: 'Сломан',
};

export function harmonicCard(choose: (pattern: Pattern) => void) {
  const card=document.createElement('section');
  card.className='hunter-card';card.hidden=true;
  card.innerHTML='<button class="hunter-summary" aria-expanded="false"></button><button aria-label="Предыдущий паттерн">‹</button><span></span><button aria-label="Следующий паттерн">›</button><small hidden></small>';
  document.querySelector('.chart-toolbar')!.before(card);
  const [summary,prev,next]=card.querySelectorAll('button');
  const count=card.querySelector('span')!;
  const detail=card.querySelector('small')!;
  let models:Pattern[]=[];
  let index=0;
  function move(by:number) {
    if (models.length) choose(models[(index+by+models.length)%models.length]);
  }
  prev.onclick=()=>move(-1);next.onclick=()=>move(1);
  summary.onclick=()=>{
    detail.hidden=!detail.hidden;
    summary.setAttribute('aria-expanded',String(!detail.hidden));
  };
  return (all:Pattern[],p?:Pattern,ticker?:Instrument['ticker'])=>{
    models=all;
    card.hidden=!p;
    if (!p) return;
    index=models.indexOf(p);
    const format=createPriceLabelFormatter(ticker);
    summary.textContent=(p.bull?'▲ ':'▼ ')+p.name+' · '+patternStatus[p.status];
    summary.style.color=p.bull?'#76e0c1':'#ffa4b2';
    count.textContent=(index+1)+' / '+models.length;
    prev.disabled=next.disabled=models.length<2;
    detail.textContent=`PRZ ${format(p.low)}–${format(p.high)} · SL ${format(p.sl)} · TP1 ${format(p.tp1)} · TP2 ${format(p.tp2)} · Глубина ${p.depth}`;
  };
}
