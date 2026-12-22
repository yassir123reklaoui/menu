const path=require('node:path'),fs=require('node:fs');
const {startServer,openBrowser,sleep}=require('/workspace/menu/tests/helpers/browser.js');
const OUT='/tmp/shots8'; fs.mkdirSync(OUT,{recursive:true});
(async()=>{const server=await startServer();const o=server.origin;
try{for(const theme of ['light','dark']) for(const lang of ['en','fr']){
 const page=await openBrowser({width:390,height:844});
 await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('menu.v1.theme',JSON.stringify({schemaVersion:1,value:'${theme}'}));}catch(e){}`});
 try{await page.goto(o+'/?lang='+lang,1800);
  await page.evaluate(`document.querySelector('[data-tab="menu"]').click()`); await sleep(900);
  await page.evaluate(`window.scrollTo(0,0)`); await sleep(500);
  await page.screenshot(path.join(OUT,`top-${theme}-${lang}.png`));
  const info = await page.evaluate(`(()=>{
    const y=window.scrollY;
    const rail=document.querySelector('.rail'); const rb=rail?rail.getBoundingClientRect():null;
    const pills=Array.from(document.querySelectorAll('.is-home .pill, .is-home .chip, .home-pill, .hero-actions a, .hero-actions button')).slice(0,4).map(p=>{const cs=getComputedStyle(p);const b=p.getBoundingClientRect();return {t:p.textContent.trim().slice(0,18),bg:cs.backgroundColor,color:cs.color,border:cs.borderTopColor,w:Math.round(b.width),h:Math.round(b.height),top:Math.round(b.top)};});
    const tiles=Array.from(document.querySelectorAll('.rail-tile')).slice(0,3).map(t=>{const b=t.getBoundingClientRect();const ico=t.querySelector('.rail-icon,.rail-photo,svg,img');return {top:Math.round(b.top),h:Math.round(b.height),icoBg:ico?getComputedStyle(ico).backgroundColor:null};});
    return {scrollY:y, railTop: rb?Math.round(rb.top):null, railH: rb?Math.round(rb.height):null, tiles, pills};
  })()`);
  console.log(theme, lang, JSON.stringify(info));
 }finally{await page.close();}
}}finally{await server.close();}})();
