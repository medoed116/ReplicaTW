// Требует внешне доступный playwright-core; production зависимости не добавляются.
const {chromium}=require(process.env.PLAYWRIGHT_CORE_PATH||'playwright-core');
(async()=>{
 const base=process.env.SMOKE_URL||'http://127.0.0.1:4179/pricesketch/tests/worker-smoke/index.html';
 for(const adapter of ['fvg','ifvg','bpr','displacement','pivots','structure','liquidity','dealing-range','order-block'])for(const n of (process.env.SMOKE_SIZES||'65,500,5000').split(',').map(Number)){
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
  try{
   const page=await browser.newPage();
   await page.goto(base+`?bounded=1&adapter=${adapter}&n=${n}`);
   await page.waitForFunction(()=>!!window.smoke,{},{timeout:15000});
   const rows=await page.evaluate(()=>window.smoke);
   for(const row of rows)console.log(JSON.stringify({runtime:'Chromium '+browser.version(),...row}));
  }catch(e){console.log(JSON.stringify({adapter,n,status:'error',reason:String(e)}));process.exitCode=1;}
  finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
