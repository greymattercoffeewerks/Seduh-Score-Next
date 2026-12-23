const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch();
for(const [n,w,h] of [['page-360',360,900],['page-desk',1280,820]]){
 const p=await b.newPage({viewport:{width:w,height:h}});await p.goto('file:///home/user/Seduh-Score-Next/design/achievements/page.html');await p.waitForTimeout(500);
 await p.screenshot({path:n+'.png',fullPage:true});}
await b.close()})();
