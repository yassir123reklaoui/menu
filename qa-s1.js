const path=require('node:path'),fs=require('node:fs');
const {startServer,openBrowser,sleep}=require('/workspace/menu/tests/helpers/browser.js');
const OUT='/tmp/shots17'; fs.mkdirSync(OUT,{recursive:true});
(async()=>{const server=await startServer();const o=server.origin;
try{for(const [w,h,tag] of [[1280,900,'1280'],[1024,800,'1024']]) for(const lang of ['ar','en']){
 const page=await openBrowser({width:w,height:h});
 try{await page.goto(o+'/admin.html?lang='+lang,2600);
  await page.evaluate(`document.querySelector('#tabs [data-panel="data"]').click()`); await sleep(900);
  const info=await page.evaluate(`(()=>{
    const s=document.getElementById('tabs'); const sb=s.getBoundingClientRect(); const cs=getComputedStyle(s);
    const a=s.querySelector('.tab[aria-selected="true"]'); const ab=a.getBoundingClientRect(); const acs=getComputedStyle(a);
    const rows={}; for(const t of s.querySelectorAll('.tab')){const b=t.getBoundingClientRect(); const k=Math.round(b.top); rows[k]=(rows[k]||0)+1;}
    return {strip:{top:Math.round(sb.top),bottom:Math.round(sb.bottom),h:Math.round(sb.height),sh:Math.round(s.scrollHeight),pad:cs.padding,align:cs.alignItems,overflow:cs.overflow},
      active:{top:Math.round(ab.top),bottom:Math.round(ab.bottom),h:Math.round(ab.height),pos:acs.position,transform:acs.transform,margin:acs.margin,alignSelf:acs.alignSelf,lineH:acs.lineHeight,padding:acs.padding,fontSize:acs.fontSize},
      rows};
  })()`);
  console.log(tag,lang,JSON.stringify(info));
  await page.evaluate(`(()=>{const s=document.getElementById('tabs'); window.scrollTo(0, s.getBoundingClientRect().top+window.scrollY-16);})()`); await sleep(400);
  await page.screenshot(path.join(OUT,`strip-${tag}-${lang}.png`));
 }finally{await page.close();}
}}finally{await server.close();}})();
