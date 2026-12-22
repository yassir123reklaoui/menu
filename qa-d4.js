const path=require('node:path'),fs=require('node:fs');
const {startServer,openBrowser,sleep}=require('/workspace/menu/tests/helpers/browser.js');
const OUT='/tmp/shots10'; fs.mkdirSync(OUT,{recursive:true});
(async()=>{const server=await startServer();const o=server.origin;
try{
 for(const theme of ['light','dark']){
  const page=await openBrowser({width:390,height:844});
  await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('menu.v1.theme',JSON.stringify({schemaVersion:1,value:'${theme}'}));}catch(e){}`});
  try{await page.goto(o+'/admin.html?lang=en',2400);
   await page.screenshot(path.join(OUT,`console-${theme}.png`));
   const r=await page.evaluate(`(()=>{
     const g=id=>{const e=document.getElementById(id); if(!e) return null; const b=e.getBoundingClientRect(); return {top:Math.round(b.top),bottom:Math.round(b.bottom),left:Math.round(b.left),right:Math.round(b.right),w:Math.round(b.width),h:Math.round(b.height)};};
     const lang=document.getElementById('console-lang'); const lab=lang?lang.previousElementSibling||lang.closest('label')?.querySelector('span'):null;
     const lb=lab?lab.getBoundingClientRect():null; const sb=lang?lang.getBoundingClientRect():null;
     const btns=Array.from(document.querySelectorAll('#profile-bar .btn')).map(b=>{const r=b.getBoundingClientRect();return {t:b.textContent.trim().slice(0,10),top:Math.round(r.top),left:Math.round(r.left),w:Math.round(r.width)};});
     const note=document.querySelector('#profile-bar .profile-note');
     return {role:g('role-switch'),view:g('view-menu'),save:g('save-button'),lang:g('console-lang'),
       langLabelRow: lb&&sb?Math.abs((lb.top+lb.bottom)/2-(sb.top+sb.bottom)/2):null,
       profileBtns:btns, noteTop: note?Math.round(note.getBoundingClientRect().top):null,
       maxBtnBottom: btns.length?Math.max(...btns.map(b=>b.top)):null,
       pageScroll: document.documentElement.scrollWidth-window.innerWidth};
   })()`);
   console.log('CONSOLE',theme,JSON.stringify(r));
  }finally{await page.close();}
 }
 for(const theme of ['light','dark']){
  const page=await openBrowser({width:390,height:844});
  await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('menu.v1.theme',JSON.stringify({schemaVersion:1,value:'${theme}'}));}catch(e){}`});
  try{await page.goto(o+'/?lang=fr',1800);
   await page.evaluate(`document.querySelector('[data-tab="menu"]').click()`); await sleep(800);
   await page.evaluate(`window.scrollTo(0,420)`); await sleep(600);
   await page.screenshot(path.join(OUT,`rail-${theme}.png`));
  }finally{await page.close();}
 }
}finally{await server.close();}})();
