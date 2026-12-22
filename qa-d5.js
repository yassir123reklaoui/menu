const path=require('node:path'),fs=require('node:fs');
const {startServer,openBrowser,sleep}=require('/workspace/menu/tests/helpers/browser.js');
const OUT='/tmp/shots11'; fs.mkdirSync(OUT,{recursive:true});
(async()=>{const server=await startServer();const o=server.origin;
try{for(const [w,h,tag] of [[1280,900,'1280'],[390,844,'390']]) for(const theme of ['light','dark']){
 const page=await openBrowser({width:w,height:h});
 await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('menu.v1.theme',JSON.stringify({schemaVersion:1,value:'${theme}'}));}catch(e){}`});
 try{await page.goto(o+'/admin.html?lang=en',2600);
  const ok=await page.evaluate(`(()=>{const b=document.querySelector('#tabs [data-panel="items"]'); if(!b) return 'no-tab'; b.click(); return 'clicked';})()`);
  await sleep(1200);
  const info=await page.evaluate(`(()=>{const p=document.getElementById('panel-items'); const act=document.querySelector('.panel.is-active'); const rows=p?p.querySelectorAll('tr, .row, li').length:0; const h=p?p.querySelector('h2,h3'):null; return {clicked:'${ok}', active:act?act.id:null, hidden:p?p.hidden:null, display:p?getComputedStyle(p).display:null, rows, head:h?h.textContent.trim().slice(0,40):null, top: p?Math.round(p.getBoundingClientRect().top):null};})()`);
  console.log(tag,theme,JSON.stringify(info));
  await page.evaluate(`(()=>{const p=document.getElementById('panel-items'); if(p) p.scrollIntoView({block:'start'});})()`); await sleep(400);
  await page.screenshot(path.join(OUT,`items-${theme}-${tag}.png`));
 }finally{await page.close();}
}}finally{await server.close();}})();
