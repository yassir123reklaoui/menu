const path=require('node:path'),fs=require('node:fs');
const {startServer,openBrowser,sleep}=require('/workspace/menu/tests/helpers/browser.js');
const OUT='/tmp/shots14'; fs.mkdirSync(OUT,{recursive:true});
(async()=>{const server=await startServer();const o=server.origin;
try{for(const [theme,lang] of [['light','en'],['dark','en'],['light','ar']]){
 const page=await openBrowser({width:390,height:844});
 await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('menu.v1.theme',JSON.stringify({schemaVersion:1,value:'${theme}'}));}catch(e){}`});
 try{await page.goto(o+'/admin.html?lang='+lang,2400);
  // jump to the last tab, then bring the strip to the top of the viewport
  await page.evaluate(`(()=>{const b=document.querySelector('#tabs [data-panel="data"]'); if(b) b.click();})()`);
  await sleep(800);
  await page.evaluate(`(()=>{const s=document.getElementById('tabs'); window.scrollTo(0, s.getBoundingClientRect().top+window.scrollY-12);})()`);
  await sleep(600);
  const info=await page.evaluate(`(()=>{const s=document.getElementById('tabs'); const sb=s.getBoundingClientRect(); const a=s.querySelector('.tab[aria-selected="true"]'); const ab=a.getBoundingClientRect(); const cs=getComputedStyle(s); return {stripTop:Math.round(sb.top), stripH:Math.round(sb.height), active:a.textContent.trim(), inView: ab.left>=sb.left-1&&ab.right<=sb.right+1, mask:(cs.maskImage||cs.webkitMaskImage||'none').slice(0,60), scrollLeft:Math.round(s.scrollLeft), dir:document.documentElement.dir};})()`);
  console.log(theme,lang,JSON.stringify(info));
  await page.screenshot(path.join(OUT,`strip390-${theme}-${lang}.png`));
 }finally{await page.close();}
}}finally{await server.close();}})();
