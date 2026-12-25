// Swipes the study list with a simulated finger on a phone-sized screen in real Chrome.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms)), withoutFix = process.argv.includes('--without-fix');
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser; const stop = code => { if (browser) browser.kill(); process.exit(code); };
(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => fs.readFile(path.join(ROOT, decodeURIComponent(q.url.split('?')[0])), (e, b) => {
        if (!e && withoutFix && q.url.startsWith('/styles.css')) b = b.toString().replace(/#study-workspace:not\(\.v337-fs-mode\)/g, '#none');
        s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(q.url.split('?')[0])] || 'application/octet-stream' }); s.end(e ? '' : b);
    }));
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const port = +process.env.TEST_PORT || 9900 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'sem-scroll-')), '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let page; for (let i = 0; i < 40 && !page; i++) { await wait(300); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); } catch {} }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) pending[d.id](d.result || d.error); };
    const send = (method, params = {}) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
    const ev = async e => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result.value;
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await send('Network.enable'); await send('Network.setBypassServiceWorker', { bypass: true }); await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source: `navigator.serviceWorker.register = () => new Promise(() => {})` }); // on a first visit it reloads the page once, back to the map
    await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/index.html` });
    // Waits for the app itself: a fixed time was too short on a slow computer
    let ready = false; for (let i = 0; i < 300 && !ready; i++) { await wait(200); ready = await ev(`document.readyState === 'complete' && typeof window.setActiveMainTab === 'function' && Object.keys(gameState?.courses || {}).length > 0`); } assert(ready, 'The app did not start'); await wait(1500);
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed','true'); localStorage.setItem('ast_onboarding_shown','true'); localStorage.setItem('ast_whats_new_seen', '99'); document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active')); document.getElementById('tab-study').click()`); await wait(1000);
    // A new visitor has few courses, so make the list taller than the screen
    const before = await ev(`(() => { const f = document.createElement('div'); f.style.cssText = 'height:1500px;flex:none'; document.getElementById('v331-study-container').appendChild(f); const w = document.getElementById('study-workspace'), hit = document.elementFromPoint(195, 600); return { screen: w.clientHeight, content: w.scrollHeight, overflow: getComputedStyle(w).overflowY, touching: hit && (hit.tagName + '#' + hit.id + '.' + hit.className), insideList: w.contains(hit) }; })()`);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 195, y: 650 }] });
    for (let y = 630; y >= 250; y -= 20) { await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 195, y }] }); await wait(16); }
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(500);
    const top = await ev(`document.getElementById('study-workspace').scrollTop`);
    if (withoutFix) { console.log('Without the fix the list moved', top, before); stop(top === 0 ? 0 : 1); }
    assert(before.insideList, 'Something covers the list: ' + JSON.stringify(before)); assert(top > 200, `The list moved only ${top}: ` + JSON.stringify(before));
    console.log('Study list phone scroll test passed, moved', Math.round(top)); stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
