// The course map in study tracking: its sideways scrollbar is on the screen, and the mouse wheel moves the map or the page.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser; const stop = code => { if (browser) browser.kill(); process.exit(code); };
(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => fs.readFile(path.join(ROOT, decodeURIComponent(q.url.split('?')[0])), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(q.url.split('?')[0])] || 'application/octet-stream' }); s.end(e ? '' : b); }));
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const port = +process.env.TEST_PORT || 9900 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'sem-kmap-')), '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let page; for (let i = 0; i < 40 && !page; i++) { await wait(300); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); } catch {} }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) pending[d.id](d.result || d.error); };
    const send = (method, params = {}) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
    const ev = async e => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result.value;
    const size = async (width, height) => { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await wait(300); };
    await size(1384, 710);
    await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source: `navigator.serviceWorker.register = () => new Promise(() => {})` }); // on a first visit it reloads the page once
    await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/index.html` });
    let ready = false; for (let i = 0; i < 300 && !ready; i++) { await wait(200); ready = await ev(`document.readyState === 'complete' && typeof window.setActiveMainTab === 'function' && Object.keys(gameState?.courses || {}).length > 0`); } assert(ready, 'The app did not start'); await wait(1500);
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed','true'); localStorage.setItem('ast_onboarding_shown','true'); localStorage.setItem('ast_whats_new_seen', '99'); document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active')); document.getElementById('tab-study').click()`); await wait(800);
    // Opens the whole map again at a size, scrolled to its start
    const open = async (w, h) => { await size(w, h); await ev(`document.querySelector('[data-v331-study-sub=knowledge]').click(); document.querySelector('[data-v340-kscope=all]').click(); document.querySelector('.v340-kmap-canvas').scrollTo(0, 0); document.getElementById('study-workspace').scrollTo(0, 0)`); await wait(300); return look(); };
    const look = () => ev(`(() => { const c = document.querySelector('.v340-kmap-canvas'), w = document.getElementById('study-workspace'), r = c.getBoundingClientRect(); return { height: Math.round(r.height), below: Math.round(r.bottom - Math.min(innerHeight, w.getBoundingClientRect().bottom)), hiddenX: c.scrollWidth - c.clientWidth, hiddenY: c.scrollHeight - c.clientHeight, pageHidden: w.scrollHeight - w.clientHeight, left: Math.round(c.scrollLeft), page: Math.round(w.scrollTop), x: r.left + r.width / 2, y: r.top + 60 }; })()`);
    const wheel = async at => { await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: 120 }); await wait(400); return look(); };

    for (const [w, h] of [[1920, 1080], [1384, 710], [1280, 560], [1000, 700]]) { const m = await open(w, h); assert(m.hiddenX > 0 && m.below <= 0 && m.height > 200, `At ${w}x${h} the scrollbar of the map is not on the screen: ` + JSON.stringify(m)); }
    const low = await open(1100, 420); assert(low.height > 150 && low.pageHidden > 0, 'In a low window the map became a strip: ' + JSON.stringify(low));
    const upright = await open(876, 1300); assert(upright.hiddenY <= 1 && upright.below <= 0, 'On an upright tablet the map should fit in height: ' + JSON.stringify(upright));
    const big = await wheel(await open(1920, 1080)); assert(big.left > 50, 'The wheel should move the map sideways when nothing moves up or down: ' + JSON.stringify(big));
    // A long list beside or under the map makes the page scroll; then the wheel belongs to the page
    await open(876, 1300); await ev(`document.querySelector('.v340-kmap-inspector').insertAdjacentHTML('afterend', '<div style="height:900px"></div>')`);
    const long = await wheel(await look()); assert(long.left === 0 && long.page > 50, 'The wheel should scroll the page: ' + JSON.stringify(long));
    console.log('Course map scroll test passed'); stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
