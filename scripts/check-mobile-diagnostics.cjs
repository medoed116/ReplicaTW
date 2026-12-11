const {chromium}=require(process.env.PLAYWRIGHT_CORE_PATH||'playwright-core'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},permissions:['clipboard-read','clipboard-write']}),page=await context.newPage();let active=0,created=0;
  page.on('worker',worker=>{active++;created++;worker.on('close',()=>active--);});
  await page.goto(process.env.DIAGNOSTIC_URL||'http://127.0.0.1:4210/pricesketch/diagnostics/');await page.waitForTimeout(300);assert.equal(created,0);assert.deepEqual(await page.locator('#size option').allTextContents(),['65','500']);assert.equal(await page.locator('#report').inputValue(),'');
  await page.evaluate(()=>localStorage.setItem('pricesketch-diagnostic-sentinel','unchanged'));
  const storage=await page.evaluate(()=>JSON.stringify(localStorage));
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.selectOption('#adapter','fvg');await page.click('#start');await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('Готово'),{},{timeout:30000});
  let report=JSON.parse(await page.locator('#report').inputValue());assert.equal(report.results[0].status,'ok');assert.equal(report.physicalPhoneConfirmed,false);
  await page.click('#copy');assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),await page.locator('#report').inputValue());
  await page.selectOption('#adapter','all');await page.selectOption('#size','500');await page.click('#start');await page.click('#cancel');await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('Остановлено'),{},{timeout:15000});
  await page.selectOption('#size','65');await page.click('#start');await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('Готово'),{},{timeout:60000});report=JSON.parse(await page.locator('#report').inputValue());assert.equal(report.results.length,9);assert(report.results.every(x=>x.status==='ok'));
  await page.waitForTimeout(100);assert.equal(active,0);assert.equal(await page.evaluate(()=>JSON.stringify(localStorage)),storage);
  await page.screenshot({path:'work/mobile-diagnostics.png',fullPage:true});
  console.log(JSON.stringify({test:'mobile diagnostic page',runtime:browser.version(),viewport:{width:390,height:844},onDemand:true,copy:true,cancellation:true,allNine:true,activeWorkersAfterCleanup:active,storageUnchanged:true,noHorizontalOverflow:true,physicalPhone:false,results:report.results}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
