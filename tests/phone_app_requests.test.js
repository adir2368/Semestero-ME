// In the phone app all outside requests share one address and differ only after the "?". Each must get its own answer, never a
// saved one from another request. Runs the real sw.js in Chrome, against a server that answers like the phone app does.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms)), SW = process.env.SW_FILE || path.join(ROOT, 'sw.js');
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-requests-'));
const stop = async code => { if (browser) browser.kill(); await wait(800); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };
(async () => {
    let iconRequests = 0;
    const server = http.createServer((q, s) => {
        const url = new URL(q.url, 'http://x'), send = (type, body) => { s.writeHead(200, { 'content-type': type }); s.end(body); };
        if (url.pathname === '/_capacitor_http_interceptor_') return send('text/plain', 'answer for ' + url.searchParams.get('u'));
        if (url.pathname === '/sw.js') return send('text/javascript', fs.readFileSync(SW));
        if (url.pathname === '/icon-test.png') { iconRequests++; return send('image/png', 'icon'); }
        send('text/html', '<title>app</title>');
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 13300 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', site + '/'], { stdio: 'ignore' });
    let page; for (let i = 0; i < 60 && !page; i++) { await wait(300); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page' && x.url.startsWith(site)); } catch {} }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) pending[d.id](d.result || d.error); };
    const ev = async e => { const r = await new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: e, awaitPromise: true, returnByValue: true } })); }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception)); return r.result.value; };
    for (let i = 0; i < 600 && !(await ev(`document.readyState === 'complete' && !!navigator.serviceWorker`).catch(() => false)); i++) await wait(100); // up to a minute: a busy computer can need more than ten seconds
    await ev(`navigator.serviceWorker.register('/sw.js')`); let active = false;
    for (let i = 0; i < 300 && !active; i++) { await wait(200); active = await ev('!!navigator.serviceWorker.controller'); } assert(active, 'sw.js did not start');
    const ask = u => ev(`fetch('/_capacitor_http_interceptor_?u=' + encodeURIComponent(${JSON.stringify(u)})).then(r => r.text())`);
    for (const u of ['https://sap.cheesefork.cf/last_semesters.json', 'https://idofangbentov.uk/Technion/PHY2/PHY2_001', 'https://idofangbentov.uk/Technion/PHY2/PHY2_002', 'https://moodle26.technion.ac.il/calendar/export_execute.php']) { assert.equal(await ask(u), 'answer for ' + u); await wait(300); }
    console.log('✓ every outside request gets its own answer');
    const icon = () => ev(`fetch('/icon-test.png?v=' + Math.random()).then(r => r.text())`); await icon(); await wait(500); await icon(); assert.equal(iconRequests, 1); console.log('✓ icons are still saved for offline use');
    await stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
