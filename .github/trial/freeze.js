// Temporary: how long does the page freeze at the first opening, and in which function? node freeze.js <app folder> <port>
const http=require('http'),fs=require('fs'),os=require('os'),path=require('path'),{spawn}=require('child_process');
const ROOT=path.resolve(process.argv[2]),port=+process.argv[3],wait=ms=>new Promise(r=>setTimeout(r,ms));
const chrome=[process.env.CHROME_PATH,'C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome'].find(p=>p&&fs.existsSync(p));
const state=fs.readFileSync(path.join(ROOT,'tests/fixtures/sample_student_state.json'),'utf8');
(async()=>{
 const T={'.js':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.svg':'image/svg+xml'};
 const srv=http.createServer((q,s)=>{const f=decodeURIComponent(q.url.split('?')[0]);if(f==='/blank'){s.writeHead(200,{'content-type':'text/html'});return s.end('<title>b</title>')}fs.readFile(path.join(ROOT,f),(e,b)=>{s.writeHead(e?404:200,{'content-type':T[path.extname(f)]||'application/octet-stream'});s.end(e?'':b)})});
 await new Promise(r=>srv.listen(0,'127.0.0.1',r));const site='http://127.0.0.1:'+srv.address().port,dir=fs.mkdtempSync(path.join(os.tmpdir(),'fz-'));
 const b=spawn(chrome,['--headless=new','--remote-debugging-port='+port,'--user-data-dir='+dir,'--no-first-run','about:blank'],{stdio:'ignore'});
 let page;for(let i=0;i<60&&!page;i++){await wait(300);try{page=(await(await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t=>t.type==='page')}catch{}}
 const ws=new WebSocket(page.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);let id=0;const P={},net=[];
 ws.onmessage=m=>{const d=JSON.parse(m.data);if(d.id){P[d.id](d.result||{failed:d.error});delete P[d.id]}else if(d.method==='Network.loadingFinished')net.push([d.params.requestId,d.params.encodedDataLength]);else if(d.method==='Network.requestWillBeSent'&&!d.params.request.url.startsWith(site))console.log('  request',d.params.request.url.slice(0,120))};
 const send=(method,params={})=>new Promise(r=>{P[++id]=r;ws.send(JSON.stringify({id,method,params}))}),ev=async e=>((await send('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true})).result||{}).value;
 await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await send('Network.enable');await send('Network.setBypassServiceWorker',{bypass:true});
 await send('Network.setBlockedURLs',{urls:['*supabase.co*','*ntfy.sh*','*sentry.io*','*api.github.com*','*gist.github*',...(process.argv[4]==='blocked'?['*cheesefork.cf*','*technion-sap-info-fetcher*']:[])]});
 await send('Page.navigate',{url:site+'/blank'});await wait(1500);
 await ev(`localStorage.setItem('ast_onboarding_shown','true');sessionStorage.setItem('ast_auth_prompt_dismissed','true');localStorage.setItem('ast_user_state_guest',${JSON.stringify(state)})`);
 await send('Profiler.enable');await send('Profiler.setSamplingInterval',{interval:5000});await send('Profiler.start');
 const start=Date.now();await send('Page.navigate',{url:site+'/index.html'});let worst=0,at=0;
 while(Date.now()-start<70000){const t=Date.now();await ev('1');const d=Date.now()-t;if(d>worst){worst=d;at=t-start}await wait(100)}
 const {profile}=await send('Profiler.stop');const N=new Map(profile.nodes.map(n=>[n.id,n])),par=new Map();profile.nodes.forEach(n=>(n.children||[]).forEach(c=>par.set(c,n.id)));
 const self={},total={};profile.samples.forEach((s,i)=>{const dt=(profile.timeDeltas[i]||0)/1000,seen=new Set();let n=s,first=true;while(n){const c=N.get(n).callFrame,k=`${c.functionName||'(anonymous)'} ${c.url.split('/').pop().split('?')[0]}:${c.lineNumber+1}`;if(first){self[k]=(self[k]||0)+dt;first=false}if(!seen.has(k)){seen.add(k);total[k]=(total[k]||0)+dt}n=par.get(n)}});
 const top=(o,n)=>Object.entries(o).sort((a,b)=>b[1]-a[1]).slice(0,n).map(([k,v])=>`${Math.round(v)} ms  ${k}`).join('\n    ');
 console.log(`RESULT ${process.argv[2]} ${process.argv[4]||'live'}: longest freeze ${worst} ms, at ${at} ms; window open: ${await ev(`document.getElementById('whats-new-modal').classList.contains('active')`)}; courses ${await ev('Object.keys(gameState.courses).length')}\n  self\n    ${top(self,12)}\n  total\n    ${top(total,40)}`);
 b.kill();process.exit(0)})().catch(e=>{console.error(e);process.exit(1)});
