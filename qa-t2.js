const path=require('node:path'),fs=require('node:fs');
const {startServer,openBrowser,sleep}=require('/workspace/menu/tests/helpers/browser.js');
const OUT='/tmp/shots13'; fs.mkdirSync(OUT,{recursive:true});
(async()=>{const server=await startServer();const o=server.origin;
try{for(const [w,h,tag] of [[1280,900,'1280'],[1024,800,'1024']]){
 const page=await openBrowser({width:w,height:h});
 await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('menu.v1.theme',JSON.stringify({schemaVersion:1,value:'light'}));}catch(e){}`});
 try{await page.goto(o+'/admin.html?lang=en',2400);
  await page.evaluate(`(()=>{const s=document.getElementById('tabs'); const y=s.getBoundingClientRect().top+window.scrollY-20; window.scrollTo(0,y);})()`);
  await sleep(600);
  await page.screenshot(path.join(OUT,`strip-${tag}.png`));
 }finally{await page.close();}
}}finally{await server.close();}})();
