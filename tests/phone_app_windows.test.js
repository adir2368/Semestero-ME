// In the phone app a link must never replace Semestero with another site. Capacitor is simulated, Pangea is not contacted.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-window-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));
const task = (id, title, extra) => ({ id, title, type: 'hw', source: 'manual', status: 'not_started', completed: false, dueDate: '2027-01-10', xp: 50, ...extra });

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 12900 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
    closeBrowser = () => Promise.race([command('Browser.close'), new Promise(r => setTimeout(r, 3000))]); // a browser that is already gone never answers
    const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }); const send = (method, params) => command(method, params, sessionId);
    const ev = async e => {
        const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
        if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r.failed || (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text));
        return r.result.value;
    };
    const size = async (width, height) => { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 900 }); await wait(400); };
    const picture = async name => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };

    await size(390, 844); await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*idofangbentov*'] }); await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))})`);
    await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.Capacitor = { isNativePlatform: () => true, Plugins: {} }; window.SemesteroWidgetBridge = { openExternalUrl: u => (window.sentOut = window.sentOut || []).push(u) }; window.opened = []; window.open = u => { opened.push(u); return null; };` });
    await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
    for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
    assert(ready, 'The app did not start'); await wait(2500);
    const problems = [];

    const step = async (what, fn) => { try { await fn(); console.log('✓', what); } catch (e) { problems.push(what); console.error('✗', what, '\n   ', String(e.message).slice(0, 500)); } };
    const click = sel => ev(`document.querySelector(${JSON.stringify(sel)}).click()`), out = () => ev(`JSON.stringify([window.sentOut || [], window.opened || []])`).then(JSON.parse);
    const visible = sel => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}), r = e && e.getBoundingClientRect(); return !!r && r.width > 0 && r.top >= 0 && r.bottom <= innerHeight; })()`);
    await ev(`setActiveMainTab('study')`); await wait(700);
    await ev(`[...document.querySelectorAll('.v333-study-course-card')].find(b => /114052/.test(b.textContent)).click()`); await wait(700);
    await ev(`[...document.querySelectorAll('#study-workspace [data-v331-open-url]')].find(b => /PHY2_002/.test(b.dataset.v331OpenUrl)).click()`); await wait(1200);

    await step('the separate-window button is not shown, the full screen button is', async () => { assert.equal(await visible('#v338-study-popout-btn'), false); assert(await visible('#v335-study-fullscreen-btn')); });
    await step('full screen keeps the buttons on the screen', async () => {
        if (!await ev(`document.getElementById('v335-reader-shell').classList.contains('v3312-true-fullscreen')`)) await click('#v335-study-fullscreen-btn'); await wait(500); await picture('reader-full');
        for (const b of ['#v335-study-fullscreen-btn', '#v3313-study-ext-link', '#v340-toggle-side-checklist']) assert(await visible(b), b);
    });
    await step('the outside link goes to the phone browser and Semestero stays open', async () => {
        await click('#v3313-study-ext-link'); await wait(500); const [sent, opened] = await out();
        assert.equal(sent.length, 1); assert(/^https:\/\/idofangbentov\.uk\/.*PHY2_002/.test(sent[0]), sent[0]); assert.equal(opened.length, 0); assert.equal(await ev('location.pathname'), '/index.html');
    });
    await step('Moodle links do the same, other links are left alone', async () => {
        await ev(`(() => { for (const [id, u] of [['m', 'https://moodle26.technion.ac.il/x'], ['o', 'https://example.com/'], ['f', 'https://nottechnion.ac.il/']]) { const a = document.createElement('a'); a.id = 'test-' + id; a.href = u; a.target = '_blank'; document.body.append(a); } window.addEventListener('click', e => { window.lastPrevented = e.defaultPrevented; e.preventDefault(); }); })()`);
        await click('#test-m'); assert.equal(await ev('lastPrevented'), true); await click('#test-o'); assert.equal(await ev('lastPrevented'), false); await click('#test-f'); assert.equal(await ev('lastPrevented'), false); assert.equal((await out())[0].length, 2);
    });
    await step('back goes from the page list to the chapter, the chapter list, the course list and then out of the tracker', async () => {
        const where = () => ev(`(() => { const on = s => { const e = document.querySelector(s); return !!e && !e.hidden && e.getBoundingClientRect().width > 0; }; return currentActiveTab !== 'study' ? 'other tab' : on('#v340-reader-side-checklist') ? 'page list' : on('#v331-study-iframe') ? 'chapter' : on('#v333-study-back-to-courses') ? 'chapters' : on('.v333-study-course-card') ? 'courses' : '?'; })()`);
        await click('#v340-toggle-side-checklist'); await wait(400); const seen = [await where()];
        for (let i = 0; i < 4; i++) { assert.equal(await ev('window.handleMobileBackAction()'), true); await wait(500); seen.push(await where()); }
        assert.deepEqual(seen, ['page list', 'chapter', 'chapters', 'courses', 'other tab']); assert.equal(await ev('location.pathname'), '/index.html');
    });
    console.log(problems.length ? `${problems.length} window checks failed` : 'Phone window tests passed'); await stop(problems.length ? 1 : 0);
})().catch(e => { console.error('✗', e.message); stop(1); });
