const path=require('node:path'),fs=require('node:fs');
const {startServer,openBrowser,sleep}=require('/workspace/menu/tests/helpers/browser.js');
const OUT='/tmp/shots15'; fs.mkdirSync(OUT,{recursive:true});
(async()=>{const server=await startServer();const o=server.origin;
try{for(const [theme,lang,panel,tag] of [['light','en','data','end'],['light','en','orders','mid'],['dark','en','data','end'],['light','ar','data','end']]){
 const page=await openBrowser({width:390,height:844});
 await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('menu.v1.theme',JSON.stringify({schemaVersion:1,value:'${theme}'}));}catch(e){}`});
 try{await page.goto(o+'/admin.html?lang='+lang,2400);
  await page.evaluate(`(()=>{const b=document.querySelector('#tabs [data-panel="${panel}"]'); if(b) b.click();})()`);
  await sleep(900);
  await page.evaluate(`(()=>{const s=document.getElementById('tabs'); window.scrollTo(0, s.getBoundingClientRect().top+window.scrollY-12);})()`);
  await sleep(600);
  const info=await page.evaluate(`(()=>{const s=document.getElementById('tabs'); const sb=s.getBoundingClientRect(); const a=s.querySelector('.tab[aria-selected="true"]'); const ab=a.getBoundingClientRect(); const cs=getComputedStyle(s); const vis=[]; for(const t of s.querySelectorAll('.tab')){const b=t.getBoundingClientRect(); if(b.right>sb.left&&b.left<sb.right) vis.push(t.textContent.trim().slice(0,14));} return {active:a.textContent.trim().slice(0,16), inView: ab.left>=sb.left-1&&ab.right<=sb.right+1, atEnd:s.classList.contains('at-end'), mask:(cs.maskImage||'none').slice(0,30), scrollLeft:Math.round(s.scrollLeft), stripTop:Math.round(sb.top), visible:vis};})()`);
  console.log(theme,lang,panel,tag,JSON.stringify(info));
  await page.screenshot(path.join(OUT,`strip-${tag}-${theme}-${lang}.png`));
 }finally{await page.close();}
}}finally{await server.close();}})();
