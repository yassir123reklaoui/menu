const path=require('node:path'),fs=require('node:fs');
const {startServer,openBrowser,sleep}=require('/workspace/menu/tests/helpers/browser.js');
const OUT='/tmp/shots12'; fs.mkdirSync(OUT,{recursive:true});
(async()=>{const server=await startServer();const o=server.origin;
try{for(const [w,h,tag] of [[1280,900,'1280'],[1440,900,'1440'],[1024,800,'1024'],[390,844,'390']]) for(const theme of ['light','dark']){
 const page=await openBrowser({width:w,height:h});
 await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('menu.v1.theme',JSON.stringify({schemaVersion:1,value:'${theme}'}));}catch(e){}`});
 try{await page.goto(o+'/admin.html?lang=en',2400);
  const info=await page.evaluate(`(()=>{
    const s=document.getElementById('tabs'); const sb=s.getBoundingClientRect();
    const tabs=Array.from(s.querySelectorAll('.tab'));
    const clipped=tabs.filter(t=>{const b=t.getBoundingClientRect(); return b.right>sb.right+1||b.left<sb.left-1;}).map(t=>t.textContent.trim());
    return {scrolls:s.scrollWidth>s.clientWidth+1, sw:s.scrollWidth, cw:s.clientWidth, h:Math.round(sb.height), rows:new Set(tabs.map(t=>Math.round(t.getBoundingClientRect().top))).size, clipped:clipped.slice(0,6), n:tabs.length};
  })()`);
  console.log(tag,theme,JSON.stringify(info));
  await page.screenshot(path.join(OUT,`tabs-${tag}-${theme}.png`));
  if(tag==='390'){
    // select a far-right tab and check it is in view
    await page.evaluate(`(()=>{const b=document.querySelector('#tabs [data-panel="data"]'); if(b) b.click();})()`);
    await sleep(700);
    const v=await page.evaluate(`(()=>{const s=document.getElementById('tabs'); const sb=s.getBoundingClientRect(); const a=s.querySelector('.tab[aria-selected="true"]'); const ab=a.getBoundingClientRect(); return {t:a.textContent.trim(), inView: ab.left>=sb.left-1&&ab.right<=sb.right+1, scrollLeft:Math.round(s.scrollLeft)};})()`);
    console.log('390-active',theme,JSON.stringify(v));
    await page.screenshot(path.join(OUT,`tabs-390-active-${theme}.png`));
  }
 }finally{await page.close();}
}}finally{await server.close();}})();
