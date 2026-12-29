// The filter menus of the task list (semester, course, status, type) open fully inside the screen, also near its left edge, and the page cannot be dragged sideways.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-filter-menus-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };
const student = fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8');

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 12100 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', ...(process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
    closeBrowser = () => Promise.race([command('Browser.close'), wait(3000)]);

    for (const [name, width, height, mobile] of [['phone', 384, 800, true], ['narrow phone', 340, 700, true], ['phone on its side', 800, 384, true], ['tablet', 876, 1300, true], ['computer', 1440, 900, false], ['small window', 780, 800, false]]) {
        const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }); const send = (method, params) => command(method, params, sessionId);
        const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r)); return r.result.value; };
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
        if (mobile) await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' });
        await send('Page.enable'); await send('Network.enable'); await send('Network.setBypassServiceWorker', { bypass: true });
        await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*', '*technion-sap-info-fetcher*'] });
        await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
        await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(student)})`);
        await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
        for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`document.readyState === 'complete' && document.getElementById('stat-credits').textContent === '38.5'`).catch(() => false); }
        assert(ready, name + ': the app did not start'); await wait(800);
        await ev(`setActiveMainTab('tasks')`); await wait(800);
        await ev(`document.getElementById('notion-filters-toolbar').classList.contains('is-open') || document.getElementById('btn-toggle-task-filters').click()`); await wait(400);
        const sideways = () => ev(`document.documentElement.scrollWidth - document.documentElement.clientWidth`), before = await sideways();
        for (const menu of ['semester', 'course', 'status', 'type']) {
            const button = `document.getElementById('notion-${menu}-filter-btn')`;
            await ev(`${button}.scrollIntoView({ block: 'center', behavior: 'instant' }); ${button}.click()`); await wait(300);
            const seen = await ev(`(() => { const m = document.getElementById('notion-${menu}-filter-popover'), parts = [m, ...m.querySelectorAll('input, .notion-filter-popover-header span')].map(e => e.getBoundingClientRect()); return { open: m.offsetWidth > 0, boxes: m.querySelectorAll('input').length, left: Math.min(...parts.map(b => b.left)), right: Math.max(...parts.map(b => b.right)), wide: innerWidth, words: m.querySelector('.notion-filter-popover-header').textContent }; })()`);
            assert(seen.open && seen.boxes, `${name}: the ${menu} menu did not open`);
            assert(seen.left >= 0 && seen.right <= width && seen.wide === width, `${name}: the ${menu} menu leaves the screen: ${JSON.stringify(seen)}`);
            assert(await sideways() <= before, `${name}: the ${menu} menu lets the page move sideways`);
            assert(!/[a-z]/i.test(seen.words), `${name}: the ${menu} menu has an English heading`);
            if (process.env.SHOTS && (name === 'phone' || name === 'tablet')) fs.writeFileSync(path.join(process.env.SHOTS, `${name}_${menu}.png`), Buffer.from((await send('Page.captureScreenshot', {})).data, 'base64'));
            await ev(`${button}.click()`); assert(!(await ev(`document.getElementById('notion-${menu}-filter-popover').offsetWidth`)), `${name}: the ${menu} menu did not close`);
        }
        console.log(name + ': ok');
        await command('Target.closeTarget', { targetId });
    }
    await stop(0);
})().catch(async e => { console.error('FAILED', e); await stop(1); });
