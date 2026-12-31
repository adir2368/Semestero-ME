const {chromium}=require('playwright'),fs=require('fs'),http=require('http'),path=require('path');const ROOT=path.join(__dirname,'../..');
const T={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png'};
http.createServer((q,s)=>{const f=decodeURIComponent(q.url.split('?')[0]);fs.readFile(path.join(ROOT,f),(e,b)=>{s.writeHead(e?404:200,{'content-type':T[path.extname(f)]||'application/octet-stream'});s.end(e?'':b)})}).listen(8124);
(async()=>{const b=await chromium.launch();
const sizes=[['phone',412,915,1],['small',360,640,1],['tablet',876,1180,1],['pc',1440,820,0],['light',412,915,1]];
await Promise.all(sizes.map(async([name,w,h,t])=>{const c=await b.newContext({viewport:{width:w,height:h},deviceScaleFactor:2,serviceWorkers:'block',hasTouch:!!t,isMobile:!!t});const p=await c.newPage();
p.on('pageerror',e=>/campus/i.test(e.stack||'')&&console.log(name,'ERR',e.stack));
await p.route('**/*',r=>/localhost|fonts\.g/.test(r.request().url())?r.continue():r.abort());
await p.addInitScript(()=>{sessionStorage.setItem('ast_auth_prompt_dismissed','true');localStorage.setItem('ast_onboarding_shown','true');localStorage.setItem('ast_whats_new_seen','99')});
await p.goto('http://localhost:8124/index.html');await p.waitForTimeout(6000);
await p.evaluate(l=>{document.querySelectorAll('.modal-overlay.active').forEach(m=>m.classList.remove('active'));if(l){document.documentElement.classList.add('a11y-light-mode');document.body.classList.add('a11y-light-mode')}CampusMap.open()},name==='light');await p.waitForTimeout(900);
for(const k of ['','study','dorms','services','transport','gardens']){await p.evaluate(k=>document.querySelector('.campus-kind[data-kind="'+k+'"]').click(),k);await p.waitForTimeout(300);
await p.screenshot({path:`campus_${name}_${k||'all'}.png`});
console.log(name,k||'all',await p.evaluate(k=>{const n=new Set([...document.querySelectorAll('.campus-labels [data-name]')].map(e=>e.dataset.name));const all=[...CampusMap.BUILDINGS,...CampusMap.MORE].filter(b=>!b.away&&(k?b.kind===k:b.main));return n.size+' named; missing '+all.filter(b=>!n.has(b.id)).map(b=>b.id)},k));}
await p.evaluate(()=>document.querySelector('.campus-kind').click());
const m=await p.locator('.campus-map').boundingBox();await p.mouse.move(m.x+m.width/2,m.y+m.height/2);for(let i=0;i<6;i++)await p.mouse.wheel(0,-60);await p.waitForTimeout(300);await p.screenshot({path:`campus_${name}_zoom.png`});
await p.evaluate(()=>{document.querySelector('.campus-row[data-building="dorm-canada"]').click()});await p.waitForTimeout(500);await p.screenshot({path:`campus_${name}_dorm.png`});
await c.close()}));await b.close();process.exit()})()
