// A first-year student stays in semester 1 when the app is opened again. Whoever was in semester 2 before the winter began goes on to semester 3, once.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-first-year-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 14000 + process.pid % 300;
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

    await size(390, 844); await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*idofangbentov*'] }); await send('Network.setBypassServiceWorker', { bypass: true });
    // 1. Every case opens the real page with a saved record: the semester, when it was saved, and the status of the third semester's courses
    const goTo = async (page, isReady) => { await send('Page.navigate', { url: site + page }); for (let i = 0; i < 150; i++) { if (await ev(isReady).catch(() => false)) return; await wait(200); } throw new Error(page + ' did not open'); };
    const open = () => goTo('/index.html?' + Math.random(), `typeof gameState !== 'undefined' && Object.keys(gameState.courses || {}).length > 0 && !window._isInitialBootLoading && document.querySelectorAll('.fc-sem-term').length > 0`).then(() => wait(300));
    const start = async (semester, savedAt, more = {}) => {
        const s = JSON.parse(JSON.stringify(state)); Object.assign(s, { currentActiveSemester: semester, lastModified: savedAt }, more);
        Object.values(s.courses).forEach(c => { c.status = c.semester <= semester ? 'active' : c.semester === 3 ? 'available' : 'locked'; c.grade = null; });
        await goTo('/blank', `location.pathname === '/blank'`);
        await send('Storage.clearDataForOrigin', { origin: site, storageTypes: 'all' }); await ev(`sessionStorage.clear(); sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(s))})`);
        await open();
    };
    const now = () => ev(`(recalculateCourseStates(), gameState.currentActiveSemester)`);
    const choose = semester => ev(`(renderSettingsPage(), document.getElementById('setting-active-semester').value = '${semester}', saveRevisionSection())`);
    const september = Date.parse('2026-09-20T10:00:00+03:00'), today = Date.now();

    // 2. First year: also when the account was made in the summer, before the semester began
    for (const [savedAt, when] of [[today, 'today'], [september, 'in September']]) {
        await start(1, savedAt); assert.strictEqual(await now(), 1, 'Semester 1, saved ' + when);
        await ev('saveState(true)'); await open(); assert.strictEqual(await now(), 1, 'Semester 1 after opening again, saved ' + when);
    }
    console.log('✓ a first-year student stays in semester 1');

    // 3. What the move was made for
    await start(2, september); assert.strictEqual(await now(), 3, 'From semester 2 to 3 when the winter begins');
    await choose(2); await open(); assert.strictEqual(await now(), 2, 'The move happens once: a semester the student chose stays');
    await start(2, september, { startedInSpring: true }); assert.strictEqual(await now(), 2, 'Started in the spring: semester 2 is the winter');
    console.log('✓ semester 2 goes on to 3 once, and not after a start in the spring');

    // 4. Whoever was already moved can go back in Settings, and it stays
    await start(3, today); assert.strictEqual(await now(), 3); await choose(1); await open(); assert.strictEqual(await now(), 1, 'Back to semester 1');
    console.log('✓ a student who was moved can go back to semester 1');

    // 5. A guest who never chose a semester sees the winter's third semester, as before, and can choose the first
    await goTo('/blank', `location.pathname === '/blank'`); await send('Storage.clearDataForOrigin', { origin: site, storageTypes: 'all' });
    await ev(`sessionStorage.clear(); sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99')`);
    await open(); assert.strictEqual(await now(), 3, 'A new guest'); await choose(1); await open(); assert.strictEqual(await now(), 1, 'A guest who chose semester 1');
    console.log('✓ a guest starts in semester 3 and can choose semester 1');
    await stop(0);
})().catch(async e => { console.log('✗', e); await stop(1); });
