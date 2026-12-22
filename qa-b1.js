const path=require('node:path'),fs=require('node:fs');
const {startServer,openBrowser,sleep}=require('/workspace/menu/tests/helpers/browser.js');
const OUT='/tmp/shots16'; fs.mkdirSync(OUT,{recursive:true});
(async()=>{const server=await startServer();const o=server.origin;
try{for(const [w,h,tag] of [[390,844,'390'],[1280,900,'1280']]) for(const theme of ['light','dark']){
 const page=await openBrowser({width:w,height:h});
 await page.send('Page.addScriptToEvaluateOnNewDocument',{source:`try{localStorage.setItem('menu.v1.theme',JSON.stringify({schemaVersion:1,value:'${theme}'}));}catch(e){}`});
 try{await page.goto(o+'/admin.html?lang=ar',2600);
  await page.evaluate(`document.querySelector('#tabs [data-panel="data"]').click()`);
  await sleep(1200);
  const info=await page.evaluate(`(()=>{
    const p=document.getElementById('panel-data');
    const areas=Array.from(p.querySelectorAll('textarea'));
    const exp=areas[0], imp=areas[1];
    const cs=(e)=>e?getComputedStyle(e):null;
    const h2=p.querySelector('h2');
    if(imp){ imp.value='{"schemaVersion":1,"restaurant":{"id":"demo"}}'; imp.dispatchEvent(new Event('input',{bubbles:true})); }
    return {pageDir:document.documentElement.dir,
      exportDir: exp?cs(exp).direction:null, exportAlign: exp?cs(exp).textAlign:null, exportAttr: exp?exp.getAttribute('dir'):null,
      exportHead: exp?exp.value.slice(0,60):null,
      importDir: imp?cs(imp).direction:null, importAttr: imp?imp.getAttribute('dir'):null, importVal: imp?imp.value.slice(0,40):null,
      headDir: h2?cs(h2).direction:null, headText: h2?h2.textContent.trim():null};
  })()`);
  console.log(tag,theme,JSON.stringify(info));
  await page.evaluate(`(()=>{const p=document.getElementById('panel-data'); window.scrollTo(0, p.getBoundingClientRect().top+window.scrollY-16);})()`); await sleep(400);
  await page.screenshot(path.join(OUT,`data-ar-${tag}-${theme}.png`));
 }finally{await page.close();}
}}finally{await server.close();}})();
