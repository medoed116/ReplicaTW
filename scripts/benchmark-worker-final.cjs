// Изолированный Chromium на каждый case; внешние инструменты не добавляют project dependencies.
const {chromium}=require(process.env.PLAYWRIGHT_CORE_PATH||'playwright-core'),fs=require('node:fs');
function treeRss(pid){
 const all=fs.readdirSync('/proc').filter(x=>/^\d+$/.test(x)),rows=[];
 for(const id of all)try{const s=fs.readFileSync(`/proc/${id}/status`,'utf8');rows.push({id:Number(id),parent:Number(/^PPid:\s+(\d+)/m.exec(s)?.[1]),rss:Number(/^VmRSS:\s+(\d+)/m.exec(s)?.[1]||0)*1024});}catch{}
 const owned=new Set([pid]);let changed=true;while(changed){changed=false;for(const r of rows)if(!owned.has(r.id)&&owned.has(r.parent)){owned.add(r.id);changed=true;}}
 return rows.filter(r=>owned.has(r.id)).reduce((s,r)=>s+r.rss,0);
}
(async()=>{
 const server=process.env.SMOKE_URL||'http://127.0.0.1:4209/pricesketch/tests/worker-smoke/index.html',sizes=(process.env.SMOKE_SIZES||'500,5000,50000').split(',').map(Number),adapters=(process.env.SMOKE_ADAPTERS||'fvg,ifvg,bpr,displacement,pivots,structure,liquidity,dealing-range,order-block').split(','),modes=(process.env.SMOKE_MODES||'raw,compact,bounded').split(',');
 for(const adapter of adapters)for(const n of sizes)for(const mode of modes){
  const info={adapter,n,mode},browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--enable-precise-memory-info']});
  let sample,guard,page,phase='startup',peak=0,reason='',baseline=0;const peaks={};
  try{
   const browserCDP=await browser.newBrowserCDPSession(),processes=await browserCDP.send('SystemInfo.getProcessInfo'),pid=processes.processInfo.find(x=>x.type==='browser').id;
   page=await browser.newPage({viewport:{width:390,height:844}});baseline=treeRss(pid);
   sample=setInterval(()=>{const rss=treeRss(pid);peak=Math.max(peak,rss);peaks[phase]=Math.max(peaks[phase]||0,rss);if(rss>768*2**20){reason='768MiB aggregate Chromium process guard';browser.close().catch(()=>{});}},50);
   guard=setTimeout(()=>{reason='60s case guard';browser.close().catch(()=>{});},60000);
   await page.goto(server+`?acceptance=1&adapter=${adapter}&n=${n}&mode=${mode}`);
   await page.waitForFunction(()=>!!window.smoke,{},{timeout:15000});
   let polling=false;const poll=setInterval(()=>{if(polling)return;polling=true;page.evaluate(()=>window.benchmarkPhase).then(v=>{if(v)phase=v;}).catch(()=>{}).finally(()=>polling=false);},25);
   let row;try{row=await page.evaluate(()=>window.smoke);}finally{clearInterval(poll);}
   console.log(JSON.stringify({...row,runtime:browser.version(),processBaselineRssBytes:baseline,sampledPeakTreeRssBytes:peak,sampledPhaseTreeRssBytes:peaks,samplingMs:50,note:'aggregate browser tree; shared pages/Worker allocator, not exact Worker RAM or exact peak'}));
   if(row.status==='error')process.exitCode=1;
  }catch(e){console.log(JSON.stringify({...info,status:reason?'resource-skip':'error',reason:reason||String(e),sampledPeakTreeRssBytes:peak,sampledPhaseTreeRssBytes:peaks}));if(!reason)process.exitCode=1;}
  finally{clearInterval(sample);clearTimeout(guard);await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
