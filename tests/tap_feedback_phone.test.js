// Every button must answer a tap: it presses in, shows a check mark when something was saved, and goes back with a message when saving failed.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-taps-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));
state.courses['114052'].tasks = [{ id: 'tap-1', title: 'גיליון 1', type: 'hw', status: 'not_started', completed: false, xp: 50, dueDate: new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10) }];

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 13700 + process.pid % 300;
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
    await send('Page.navigate', { url: site + '/index.html' });
    const started = async () => {
        let ready = false;
        for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`!window.beforeReload && location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
        assert(ready, 'The app did not start'); await wait(2500);
        // A check mark stays for less than a second. On a slow machine it can be gone before the test looks, so the page counts them.
        await ev(`window.checkMarks = 0; new MutationObserver(all => all.forEach(m => m.addedNodes.forEach(n => { if (n.classList?.contains('tap-saved-check')) checkMarks++; }))).observe(document.body, { childList: true }); 0`);
    };
    await started();
    const problems = [];

    const step = async (what, fn) => { try { await fn(); console.log('✓', what); } catch (e) { problems.push(what); console.error('✗', what, '\n   ', String(e.message).slice(0, 500)); } };
    const find = selector => `document.querySelector('${selector}')`, hub = 'window.AttendanceHub';
    const place = async element => {
        await ev(`${element}.scrollIntoView({ block: 'center', behavior: 'instant' })`); await wait(200);
        const [x, y] = await ev(`(() => { const r = ${element}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`); return { x, y };
    };
    const touch = (type, at) => send('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });
    const tap = async (element, pause = 60) => { const at = await place(element); await ev('checkMarks = 0'); await touch('touchStart', at); await wait(60); await touch('touchEnd'); await wait(pause); };
    const widthNow = element => ev(`Math.round(${element}.getBoundingClientRect().width / ${element}.offsetWidth * 100) / 100`);
    const until = async e => { for (let i = 0; i < 50 && !(await ev(e)); i++) await wait(100); };
    const marks = () => ev('checkMarks'), oneMark = async () => { await until('checkMarks > 0'); assert.equal(await marks(), 1, 'check marks after one tap'); };
    const quiet = async () => { await until(`!document.querySelector('.tap-saved-check')`); assert.equal(await ev(`document.querySelectorAll('.tap-saved-check').length`), 0); await wait(600); };
    const messages = () => ev(`[...document.querySelectorAll('.ast-toast:not(.is-exiting) .ast-toast-text')].map(e => e.textContent).join(' | ')`);
    const clearMessages = () => ev(`document.querySelectorAll('.ast-toast').forEach(e => e.remove())`);
    const saved = () => ev(`Object.values(${hub}.records).map(r => r.status).join()`), taskStatus = () => ev(`gameState.courses['114052'].tasks.find(t => t.id === 'tap-1').status`);
    // A full browser: the student's record can't be stored
    const fill = full => ev(`(() => { const p = Storage.prototype; window._setItem = window._setItem || p.setItem; p.setItem = ${full} ? function(k, v) { if (/^ast_user_state|attendance/.test(k)) throw new DOMException('full', 'QuotaExceededError'); return window._setItem.call(this, k, v); } : window._setItem; })()`);
    const attended = find('#v331-attendance-inline-host .btn-att-quick-attended');
    const openAttendance = async () => { await ev(`setActiveMainTab('timetable'); document.querySelector('[data-sched-sub="attendance"]').click(); ${hub}.switchTab('stats')`); await wait(700); };

    await step('a button presses in under the finger and comes back', async () => {
        await openAttendance(); const at = await place(attended);
        await touch('touchStart', at); await wait(150); const pressed = await widthNow(attended); await picture('pressed');
        await touch('touchCancel'); await wait(400);
        assert(pressed < 0.98, 'width while pressed: ' + pressed); assert((await widthNow(attended)) > 0.99);
    });
    await step('so does a tab at the bottom of the screen', async () => {
        const tab = find('#tab-tasks'), at = await place(tab); await touch('touchStart', at); await wait(150); const pressed = await widthNow(tab);
        await touch('touchCancel'); await wait(400); assert(pressed < 0.98, 'width while pressed: ' + pressed); assert((await widthNow(tab)) > 0.99);
    });
    await step('with animations switched off the button only gets darker', async () => {
        await ev(`document.documentElement.classList.add('a11y-stop-animations')`); const at = await place(attended);
        await touch('touchStart', at); await wait(150); const width = await widthNow(attended), filter = await ev(`getComputedStyle(${attended}).filter`);
        await touch('touchCancel'); await ev(`document.documentElement.classList.remove('a11y-stop-animations')`); await wait(300); assert(width > 0.99); assert.match(filter, /brightness/);
    });
    await step('a tap that saves shows one check mark, which goes away', async () => {
        await tap(attended, 250); await picture('saved'); await oneMark(); assert.equal(await saved(), 'attended'); await quiet(); assert.equal(await marks(), 1);
    });
    await step('a tap that saves nothing shows no check mark', async () => {
        await tap(find('#tab-tasks'), 600); assert.equal(await ev('currentActiveTab'), 'tasks'); assert.equal(await marks(), 0);
        await tap(find('#btn-toggle-task-filters'), 400); assert.equal(await marks(), 0); await ev('window.beforeReload = true'); await send('Page.reload'); await started();
    });

    await step('full storage: the attendance mark goes back, and the message says so', async () => {
        await openAttendance(); assert.equal(await saved(), 'attended'); const colour = () => ev(`${attended}.style.background`), before = await colour();
        await fill(true); await clearMessages(); await tap(attended, 700); await picture('gone_back');
        assert.equal(await saved(), 'attended'); assert.equal(await colour(), before); assert.equal(await marks(), 0);
        assert.match(await messages(), /לא נשמר ולכן בוטל/); assert.equal(await ev(`document.querySelectorAll('.ast-toast[data-toast-type="success"]').length`), 0);
        assert.equal(await ev(`gameState.attendance.records[Object.keys(gameState.attendance.records)[0]].status`), 'attended');
    });
    await step('full storage: a task marked as done in its panel goes back', async () => {
        await ev(`setActiveMainTab('tasks'); openTaskSidePeek('114052', 'tap-1')`); await wait(600); await clearMessages();
        await tap(find('#task-side-peek [data-status="done"]'), 700);
        assert.equal(await taskStatus(), 'not_started'); assert.match(await messages(), /ולכן בוטל/);
        assert.equal(await ev(`${find('#task-side-peek [data-status="done"]')}.classList.contains('active')`), false);
    });
    await step('with room again, the same tap is saved', async () => {
        await fill(false); await clearMessages(); await tap(find('#task-side-peek [data-status="done"]'), 300);
        await oneMark(); assert.equal(await taskStatus(), 'done'); assert.doesNotMatch(await messages(), /לא נשמר/);
        assert.match(await ev(`localStorage.getItem('ast_user_state_guest')`), /"id":"tap-1"[^}]*"status":"done"/); await quiet();
    });
    await step('full storage: typed text is never thrown away', async () => {
        await ev(`document.getElementById('task-side-peek').classList.remove('active'); document.getElementById('peek-overlay').classList.remove('active'); openAddCustomTaskModal()`); await wait(600);
        await ev(`document.getElementById('new-task-title-input').focus()`); await send('Input.insertText', { text: 'typed by hand' });
        await fill(true); await clearMessages(); await tap(find('#btn-submit-add-task'), 700); await picture('typed');
        assert.match(await ev(`JSON.stringify(gameState)`), /typed by hand/); assert.match(await messages(), /לא נשמר/); assert.doesNotMatch(await messages(), /ולכן בוטל/);
    });
    await step('nor by a later tap, until everything is saved', async () => {
        await openAttendance(); await clearMessages(); await tap(attended, 700); assert.match(await ev(`JSON.stringify(gameState)`), /typed by hand/);
        await fill(false); await tap(attended, 700); assert.match(await ev(`localStorage.getItem('ast_user_state_guest')`), /typed by hand/);
    });

    console.log(problems.length ? `${problems.length} tap checks failed` : 'Tap tests passed'); await stop(problems.length ? 1 : 0);
})().catch(e => { console.error('✗', e.message); stop(1); });
