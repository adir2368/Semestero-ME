// Opening the app and moving from the course map to the study tracker must not freeze a phone. Slow steps are recognised by what
// they do, not by milliseconds, so the result does not depend on how fast this computer is.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-start-'));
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
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 13600 + process.pid % 300;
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
    const setup = `window.early = []; const inStart = () => document.readyState !== 'complete' && window.starting;
        document.addEventListener('DOMContentLoaded', () => { window.starting = true; }, true); window.addEventListener('DOMContentLoaded', () => { window.starting = false; });
        const w = Object.getOwnPropertyDescriptor(window, 'innerWidth'); Object.defineProperty(window, 'innerWidth', { configurable: true, get() { if (window.starting) early.push('innerWidth ' + (new Error().stack.split('\\n')[2] || '').trim()); return w.get.call(window); } });
        for (const [proto, name] of [[Element.prototype, 'clientWidth'], [HTMLElement.prototype, 'offsetWidth']]) { const d = Object.getOwnPropertyDescriptor(proto, name); Object.defineProperty(proto, name, { configurable: true, get() { if (window.starting) early.push(name + ' of ' + (this.id || this.className) + ' ' + (new Error().stack.split('\\n')[2] || '').trim()); return d.get.call(this); } }); }`;
    await send('Page.addScriptToEvaluateOnNewDocument', { source: setup });
    await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
    for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
    assert(ready, 'The app did not start'); await wait(2500);
    const problems = [];

    const step = async (what, fn) => { try { await fn(); console.log('✓', what); } catch (e) { problems.push(what); console.error('✗', what, '\n   ', String(e.message).slice(0, 500)); } };
    const click = sel => ev(`document.querySelector(${JSON.stringify(sel)}).click()`), out = () => ev(`JSON.stringify([window.sentOut || [], window.opened || []])`).then(JSON.parse);
    const visible = sel => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}), r = e && e.getBoundingClientRect(); return !!r && r.width > 0 && r.top >= 0 && r.bottom <= innerHeight; })()`);
    await step('opening the app does not measure the page before it is on the screen', async () => { const early = await ev('window.early'); assert(Array.isArray(early)); assert.deepEqual(early, []); });
    await step('the course map gets its normal zoom, at its start', async () => { assert.equal(await ev('Math.round(flowchartZoom * 100)'), 80); assert.equal(await ev(`document.getElementById('flowchart-scroll-wrapper').scrollTop`), 0); });
    await step('a tap marks the study tab first and then opens the page', async () => {
        const [first, open] = JSON.parse(await ev(`(() => { const t = document.getElementById('tab-study'); t.click(); return JSON.stringify([t.classList.contains('active') && !document.getElementById('tab-curriculum').classList.contains('active'), currentActiveTab]); })()`));
        assert.equal(first, true); assert.equal(open, 'curriculum'); await wait(700); assert.equal(await ev('currentActiveTab'), 'study'); assert(await ev(`document.querySelector('.v333-study-course-card').getBoundingClientRect().height > 0`)); await picture('study-open');
    });
    await step('a second tap on another tab wins', async () => {
        await ev(`setActiveMainTab('curriculum'); document.getElementById('tab-study').click(); document.getElementById('tab-tasks').click()`); await wait(700);
        assert.equal(await ev('currentActiveTab'), 'tasks'); assert.equal(await ev(`document.getElementById('tab-study').classList.contains('active')`), false);
    });
    await step('a finger tap marks every main tab before its screen is built', async () => {
        await ev(`setActiveMainTab('settings'); window.order = []; new MutationObserver(() => { const t = document.querySelector('.nav-tab.active'); if (t) order.push([t.id, currentActiveTab]); }).observe(document.querySelector('.nav-tabs-left'), { subtree: true, attributes: true, attributeFilter: ['class'] })`); await wait(400);
        const screens = { study: 'study-workspace', tasks: 'notion-tasks-workspace', timetable: 'timetable-workspace', planner: 'planner-workspace', curriculum: 'curriculum-tree-workspace', settings: 'settings-workspace' }; let before = 'settings';
        for (const [name, screen] of Object.entries(screens)) {
            const at = JSON.parse(await ev(`(() => { order.length = 0; const b = document.getElementById('tab-${name}'), r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return JSON.stringify({ x, y, free: b.contains(document.elementFromPoint(x, y)) }); })()`));
            assert(at.free, `something covers the ${name} tab`);
            await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y }] }); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            for (let i = 0; i < 100 && await ev('currentActiveTab') !== name; i++) await wait(100); await wait(300);
            assert.deepEqual(await ev('order[0]'), ['tab-' + name, before], `${name} was not marked first`);
            assert(await ev(`currentActiveTab === '${name}' && document.getElementById('${screen}').offsetHeight > 0`), `${name} did not open`); before = name;
        }
    });
    await step('the timetable is ready when it is opened', async () => { await ev(`document.getElementById('tab-timetable').click()`); await wait(700); assert(await ev(`document.querySelectorAll('#timetable-grid-container [data-date]').length > 0`)); });
    await step('the symbols have a named font, so the phone does not search for each one', async () => { for (const name of ['--font-body', '--font-header', '--font-mono']) assert.match(await ev(`getComputedStyle(document.documentElement).getPropertyValue('${name}')`), /Noto Color Emoji/); });
    console.log(problems.length ? `${problems.length} start checks failed` : 'Phone start tests passed'); await stop(problems.length ? 1 : 0);
})().catch(e => { console.error('✗', e.message); stop(1); });
