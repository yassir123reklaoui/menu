const path=require('node:path'),fs=require('node:fs');
const {startServer,openBrowser,sleep}=require('/workspace/menu/tests/helpers/browser.js');
const OUT='/tmp/shots9'; fs.mkdirSync(OUT,{recursive:true});
(async()=>{const server=await startServer();const o=server.origin;
try{
 for(const theme of ['light','dark']){
  const page=await openBrowser({width:390,height:844});
  await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('menu.v1.theme',JSON.stringify({schemaVersion:1,value:'${theme}'}));}catch(e){}`});
  try{await page.goto(o+'/?lang=fr',1800);
   await page.evaluate(`document.querySelector('[data-tab="menu"]').click()`); await sleep(800);
   await page.evaluate(`window.scrollTo(0,420)`); await sleep(600);
   await page.screenshot(path.join(OUT,`rail-${theme}-fr.png`));
   const r=await page.evaluate(`(()=>{
     const rail=document.querySelector('.rail'); const rb=rail.getBoundingClientRect();
     const tiles=Array.from(document.querySelectorAll('.rail-tile')).map(t=>{const b=t.getBoundingClientRect();const ico=t.querySelector('.rail-icon,.rail-photo,svg,img');const lab=t.querySelector('.rail-label');const cs=ico?getComputedStyle(ico):null;return {top:Math.round(b.top),visible:b.top>0&&b.bottom<900,icoBg:cs?cs.backgroundColor:null,icoBgi:cs?cs.backgroundImage.slice(0,40):null,labColor:lab?getComputedStyle(lab).color:null};});
     const pills=Array.from(document.querySelectorAll('a,button')).filter(x=>/commande|réserver|reserv/i.test(x.textContent)&&x.getBoundingClientRect().top>0&&x.getBoundingClientRect().top<900).slice(0,4).map(p=>{const cs=getComputedStyle(p);return{t:p.textContent.trim().slice(0,22),bg:cs.backgroundColor,color:cs.color,border:cs.borderTopColor,w:Math.round(p.getBoundingClientRect().width)};});
     return {railTop:Math.round(rb.top),tiles,pills};
   })()`);
   console.log('RAIL',theme,JSON.stringify(r));
  }finally{await page.close();}
 }
 for(const theme of ['light','dark']){
  const page=await openBrowser({width:390,height:844});
  await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('menu.v1.theme',JSON.stringify({schemaVersion:1,value:'${theme}'}));}catch(e){}`});
  try{await page.goto(o+'/admin.html?lang=en',2400);
   await page.screenshot(path.join(OUT,`console-top-${theme}.png`));
   const r=await page.evaluate(`(()=>{
     const out={header:[],profile:[]};
     for(const b of document.querySelectorAll('header button, header a, header select, header label, .topbar button, .topbar a')){const bb=b.getBoundingClientRect(); if(!bb.width) continue; const cs=getComputedStyle(b); out.header.push({t:(b.textContent||b.value||b.tagName).trim().slice(0,18), top:Math.round(bb.top), left:Math.round(bb.left), w:Math.round(bb.width), h:Math.round(bb.height), disp:cs.display});}
     const card=document.querySelector('.profile-card, #panel-settings .card, .card');
     for(const b of document.querySelectorAll('button')){const t=b.textContent.trim(); if(/delete|supprimer|eliminar|حذف/i.test(t)&&b.getBoundingClientRect().top<2000){const bb=b.getBoundingClientRect(); out.profile.push({t:t.slice(0,14), top:Math.round(bb.top), left:Math.round(bb.left), w:Math.round(bb.width)});}}
     return out;
   })()`);
   console.log('CONSOLE',theme,JSON.stringify(r));
  }finally{await page.close();}
 }
}finally{await server.close();}})();
