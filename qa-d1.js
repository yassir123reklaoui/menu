const path=require('node:path'),fs=require('node:fs');
const {startServer,openBrowser,sleep}=require('/workspace/menu/tests/helpers/browser.js');
const OUT='/tmp/shots7'; fs.mkdirSync(OUT,{recursive:true});
(async()=>{const server=await startServer();const o=server.origin;
try{for(const theme of ['light','dark']){
 const page=await openBrowser({width:390,height:844});
 await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('menu.v1.theme',JSON.stringify({schemaVersion:1,value:'${theme}'}));}catch(e){}`});
 try{await page.goto(o+'/?lang=en',1800);
  await page.evaluate(`document.querySelector('[data-tab="menu"]').click()`); await sleep(900);
  const r = await page.evaluate(`(()=>{
    const out={theme:document.documentElement.dataset.theme, rail:null, tiles:[], pills:[]};
    const rail=document.querySelector('.cat-rail, .rail, #cat-rail, [class*="rail"]');
    if(rail){const rb=rail.getBoundingClientRect(); const cs=getComputedStyle(rail); out.rail={cls:rail.className, w:Math.round(rb.width), h:Math.round(rb.height), display:cs.display, overflow:cs.overflowX, bg:cs.backgroundColor, color:cs.color};}
    for(const t of document.querySelectorAll('.rail-tile')){const b=t.getBoundingClientRect(); const cs=getComputedStyle(t); const lab=t.querySelector('.rail-label'); const ico=t.querySelector('.rail-icon, .rail-photo, svg, img');
      out.tiles.push({pressed:t.getAttribute('aria-pressed'), w:Math.round(b.width), h:Math.round(b.height), bg:cs.backgroundColor, bgi:cs.backgroundImage.slice(0,60), color:cs.color, border:cs.borderTopColor, shadow:cs.boxShadow.slice(0,50), opacity:cs.opacity, vis:cs.visibility, labColor: lab?getComputedStyle(lab).color:null, icoBg: ico?getComputedStyle(ico).backgroundColor:null, icoFill: ico?getComputedStyle(ico).fill:null, icoColor: ico?getComputedStyle(ico).color:null});
      if(out.tiles.length>=3) break;}
    for(const p of document.querySelectorAll('.home-actions a, .home-actions button, .quick-actions a, .quick-actions button, .is-home .chip')){const cs=getComputedStyle(p); out.pills.push({t:p.textContent.trim().slice(0,20), bg:cs.backgroundColor, color:cs.color, border:cs.borderTopColor}); if(out.pills.length>=4) break;}
    return out;
  })()`);
  console.log(JSON.stringify(r));
  await page.screenshot(path.join(OUT,`menu-${theme}.png`));
 }finally{await page.close();}
}}finally{await server.close();}})();
