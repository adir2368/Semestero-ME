// Short messages leave quickly, long ones stay long enough to read, and errors stay until they are closed. Real Chrome, phone and desktop.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms)), shots = process.argv[2];
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
const browsers = []; let failed = 0; const stop = code => { browsers.forEach(b => b.kill()); process.exit(code); };
const LONG = 'הענן של Semestero לא זמין כרגע. אפשר להמשיך כרגיל: השינויים נשמרים במכשיר הזה ויעלו כשהענן יחזור. עד אז, אל תתנתק ואל תמחק את נתוני הדפדפן.';

async function onDevice(origin, number, width, height, touch) {
    const name = touch ? 'phone' : 'desktop', port = (+process.env.TEST_PORT || 11300 + process.pid % 300 * 2) + number;
    const browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'sem-toast-')), '--no-first-run', 'about:blank'], { stdio: 'ignore' }); browsers.push(browser);
    let page; for (let i = 0; i < 60 && !page; i++) { await wait(300); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); } catch {} }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) pending[d.id](d.result || d.error); };
    const send = (method, params = {}) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
    const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'error in page'); return r.result.value; };
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: touch }); await send('Emulation.setTouchEmulationEnabled', { enabled: touch }); await send('Page.navigate', { url: origin });
    for (let i = 0; i < 150 && !await ev(`document.readyState === 'complete' && typeof showToastNotification === 'function' && !!window.AuthSync && Object.keys(gameState?.courses || {}).length > 0`).catch(() => false); i++) await wait(200);
    await wait(2500); await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed','true'); document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'))`);
    const clear = () => ev(`document.querySelectorAll('.ast-toast').forEach(t => { clearTimeout(t._toastHideTimer); t.remove(); }); document.body.classList.remove('ast-toast-stack-expanded')`);
    const shown = () => ev(`[...document.querySelectorAll('.ast-toast:not(.is-exiting) .ast-toast-text')].map(t => t.textContent).sort().join()`);
    const press = async (x, y) => { if (touch) { await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); } else { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, ...(type === 'mouseMoved' ? {} : { button: 'left', clickCount: 1 }) }); } await wait(600); };
    const x = sel => ev(`(() => { const b = document.querySelector(${JSON.stringify(sel)}), r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return { x, y, w: r.width, h: r.height, free: document.elementFromPoint(x, y) === b }; })()`);
    const ok = async (what, fn) => { try { await clear(); await fn(); console.log(`✓ ${name}: ${what}`); } catch (e) { failed++; console.error(`✗ ${name}: ${what}\n   `, String(e.message).slice(0, 400)); } };

    await ok('a short message leaves, an error stays until × is pressed', async () => {
        await ev(`showToastNotification('תקלה', 'error'); showToastNotification('נשמר', 'success')`); assert.equal(await shown(), 'נשמר,תקלה'); await wait(4300); assert.equal(await shown(), 'תקלה');
        if (shots) fs.writeFileSync(path.join(shots, `toast_error_${name}.png`), Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
        const b = await x('.ast-toast-close'); assert(b.free && b.w >= 40 && b.h >= 40, JSON.stringify(b)); await press(b.x, b.y); assert.equal(await shown(), ''); assert.equal(await ev(`document.querySelectorAll('.ast-toast').length`), 0);
    });
    await ok('a long message stays longer, up to 10 seconds', async () => { await ev(`showToastNotification(${JSON.stringify(LONG)}, 'warning')`); assert.equal(await ev(`Number(document.querySelector('.ast-toast').dataset.durationMs)`), 1500 + LONG.length * 60); await wait(4300); assert.equal(await shown(), LONG); await clear(); assert.equal(await ev(`showToastNotification('א'.repeat(400)).dataset.durationMs`), '10000'); });
    await ok('new messages do not push an error out, and never more than 3 are shown', async () => { await ev(`showToastNotification('תקלה', 'error'); ['א', 'ב', 'ג', 'ד'].forEach(t => showToastNotification(t))`); assert.equal(await shown(), 'ג,ד,תקלה'); await ev(`['1', '2', '3', '4'].forEach(t => showToastNotification(t, 'error'))`); assert.equal(await shown(), '2,3,4'); });
    if (!touch) await ok('closing an error with the mouse lets the other message finish', async () => { await ev(`showToastNotification('נשמר', 'success'); showToastNotification('תקלה', 'error')`); await wait(500); const b = await x('.ast-toast-close'); await press(b.x, b.y); await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 300 }); assert.equal(await shown(), 'נשמר'); await wait(4300); assert.equal(await shown(), ''); });
}

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => fs.readFile(path.join(ROOT, decodeURIComponent(q.url.split('?')[0])), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(q.url.split('?')[0])] || 'application/octet-stream' }); s.end(e ? '' : b); }));
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const origin = `http://127.0.0.1:${server.address().port}/index.html`;
    await Promise.all([onDevice(origin, 0, 390, 844, true), onDevice(origin, 1, 1280, 850, false)]);
    if (!failed) console.log('Message tests passed'); stop(failed ? 1 : 0);
})().catch(e => { console.error('✗', e.message); stop(1); });
