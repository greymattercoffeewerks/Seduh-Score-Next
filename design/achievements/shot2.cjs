const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch();
for(const n of ['story-latest','story-showcase']){
 const p=await b.newPage({viewport:{width:360,height:640},deviceScaleFactor:3});await p.goto('file:///home/user/Seduh-Score-Next/design/achievements/'+n+'.html');await p.waitForTimeout(500);
 await p.screenshot({path:n+'.png'});}
await b.close()})();
