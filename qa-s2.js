const path=require('node:path'),fs=require('node:fs');
const {startServer,openBrowser,sleep}=require('/workspace/menu/tests/helpers/browser.js');
const OUT='/tmp/shots18'; fs.mkdirSync(OUT,{recursive:true});
(async()=>{const server=await startServer();const o=server.origin;
try{for(const [w,h,tag] of [[1280,900,'1280'],[1024,800,'1024'],[390,844,'390']]) for(const lang of ['ar','en']) for(const theme of ['light','dark']){
 const page=await openBrowser({width:w,height:h});
 await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('menu.v1.theme',JSON.stringify({schemaVersion:1,value:'${theme}'}));}catch(e){}`});
 try{await page.goto(o+'/admin.html?lang='+lang,2600);
  await page.evaluate(`document.querySelector('#tabs [data-panel="data"]').click()`); await sleep(900);
  const info=await page.evaluate(`(()=>{
    const s=document.getElementById('tabs'); const sb=s.getBoundingClientRect(); const cs=getComputedStyle(s);
    const padB=parseFloat(cs.paddingBottom), padT=parseFloat(cs.paddingTop), padL=parseFloat(cs.paddingLeft), padR=parseFloat(cs.paddingRight);
    const tabs=Array.from(s.querySelectorAll('.tab'));
    const outside=tabs.filter(t=>{const b=t.getBoundingClientRect(); return b.bottom>sb.bottom-padB+1||b.top<sb.top+padT-1||b.right>sb.right-padR+1||b.left<sb.left+padL-1;}).map(t=>t.textContent.trim().slice(0,12));
    const a=s.querySelector('.tab[aria-selected="true"]'); const ab=a.getBoundingClientRect();
    return {overflow:cs.overflow, pad:cs.padding, rows:new Set(tabs.map(t=>Math.round(t.getBoundingClientRect().top))).size,
      outside:outside.slice(0,5), activeInsetBottom:Math.round(sb.bottom-padB-ab.bottom), activeInsetRight:Math.round(sb.right-padR-ab.right), activePos:getComputedStyle(a).position};
  })()`);
  console.log(tag,lang,theme,JSON.stringify(info));
  if(tag!=='390'){ await page.evaluate(`(()=>{const s=document.getElementById('tabs'); window.scrollTo(0, s.getBoundingClientRect().top+window.scrollY-16);})()`); await sleep(400);
   await page.screenshot(path.join(OUT,`strip-${tag}-${lang}-${theme}.png`)); }
 }finally{await page.close();}
}}finally{await server.close();}})();
