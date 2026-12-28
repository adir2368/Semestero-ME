// On a phone, in "נוכחות ושעות קבלה": marking a class must show at once, also after another tap, another week or closing the window.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-attendance-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 13300 + process.pid % 300;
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
    await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
    for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
    assert(ready, 'The app did not start'); await wait(2500);
    const problems = [];

    const step = async (what, fn) => { try { await fn(); console.log('✓', what); } catch (e) { problems.push(what); console.error('✗', what, '\n   ', String(e.message).slice(0, 500)); } };
    const row = `document.querySelector('#v331-attendance-inline-host .btn-att-quick-attended')`, hub = 'window.AttendanceHub';
    // Taps the way a finger does, at the middle of the button
    const tap = async button => {
        await ev(`${button}.scrollIntoView({ block: 'center', behavior: 'instant' })`); await wait(150);
        const [x, y] = await ev(`(() => { const r = ${button}.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(500);
    };
    const missedButton = `${row}.nextElementSibling`, colour = button => ev(`${button}.style.background`), saved = () => ev(`Object.values(${hub}.records).map(r => r.status).join()`);
    const scrolled = () => ev(`JSON.stringify([scrollY, ...[...document.querySelectorAll('main, #timetable-workspace, .main-content')].map(e => e.scrollTop)])`);

    await ev(`setActiveMainTab('timetable'); document.querySelector('[data-sched-sub="attendance"]').click(); ${hub}.switchTab('stats')`); await wait(700);
    assert(await ev(`!!${row}`), 'No class to mark in the sample timetable');
    const plain = await colour(row), plainMissed = await colour(missedButton);

    // Everything the app keeps, apart from attendance itself and save times: study tracking, tasks, grades
    const others = () => ev(`(() => { const skip = /attendance|catchup|quota|last_change|lastModified|updatedAt|timestamp/i, clean = v => { try { return JSON.stringify(JSON.parse(v, (k, x) => skip.test(k) ? undefined : x)); } catch { return v; } }; return JSON.stringify([clean(JSON.stringify(gameState)), ...Object.keys(localStorage).filter(k => !skip.test(k)).sort().map(k => k + '=' + clean(localStorage.getItem(k)))]); })()`);
    await ev(`gameState.studyTracking = { progress: { '034035': { 'chapter-1': true } }, notes: { '034035': 'note' }, bookmarks: ['chapter-1'] }; saveState(true)`); await wait(600);
    const rest = await others(); assert.match(rest, /chapter-1/);

    await step('"attended" is saved and shown, and the page stays in place', async () => {
        await ev(`${row}.scrollIntoView({ block: 'center', behavior: 'instant' })`); await wait(200); const place = await scrolled();
        await tap(row); await picture('attended');
        assert.equal(await saved(), 'attended'); assert.notEqual(await colour(row), plain, 'the button looks the same after the tap'); assert.equal(await scrolled(), place, 'the page jumped');
    });
    await step('"missed" replaces it, and the count on the catch-up tab follows', async () => {
        await tap(missedButton); await picture('missed');
        assert.equal(await saved(), 'missed'); assert.equal(await colour(row), plain); assert.notEqual(await colour(missedButton), plainMissed);
        assert.match(await ev(`document.querySelector('#v331-attendance-inline-host [data-att-tab="catchup"]').textContent`), /\(1\)/);
    });
    await step('a second tap removes the mark', async () => {
        await tap(missedButton); assert.equal(await saved(), ''); assert.equal(await colour(missedButton), plainMissed);
    });
    await step('a mark made in the attendance window shows here after closing it', async () => {
        await ev(`${hub}.openModal('stats')`); await wait(300); await ev(`document.querySelector('#modal-attendance-hub .btn-att-quick-attended').click()`); await wait(300);
        await ev(`${hub}.close()`); await wait(300); assert.equal(await saved(), 'attended'); assert.notEqual(await colour(row), plain);
    });
    await step('marking changed nothing but attendance', async () => assert.equal(await others(), rest));
    await step('choosing another week shows that week', async () => {
        const week = await ev(`${hub}.getSelectedWeek()`), other = week > 1 ? week - 1 : 2;
        await ev(`${hub}.setSelectedWeek(${other})`); await wait(300);
        assert.match(await ev(`document.querySelector('#attendance-hub-inline-body').textContent`), new RegExp('סימון מהיר לשבוע ' + other + '\\D')); assert.equal(await colour(row), plain);
    });

    await step('classes waiting to be made up are listed by date, or by course, and the choice is kept', async () => {
        const item = (id, courseId, courseName, date, startTime, slotKey) => ({ id, slotKey: slotKey || id, courseId, courseName, type: 'הרצאה', date, startTime, topic: 'פרק-' + id, status: 'pending' });
        const items = [item('d', '034035', 'תרמודינמיקה', '2026-12-20', '08:30'), item('a', '034035', 'תרמודינמיקה', '2026-11-02', '08:30'), item('c', '034010', 'דינמיקה', '2026-12-01', '14:30'),
            item('b', '034010', 'דינמיקה', '2026-12-01', '9:30'), item('e', '00340010', '034010 דינמיקה', '2026-12-25', undefined, 'manual_e')];
        const list = '#attendance-hub-inline-body', button = sort => `document.querySelector('${list} [data-catchup-sort="${sort}"]')`;
        const order = () => ev(`[...document.querySelector('${list}').textContent.matchAll(/פרק-([a-e])/g)].map(m => m[1]).join('')`);
        await ev(`${hub}.catchupQueue = ${JSON.stringify(items)}; ${hub}._pendingCatchupCollapsed = false; ${hub}.switchTab('catchup')`); await wait(400);
        await ev(`${button('date')}.scrollIntoView({ block: 'start', behavior: 'instant' })`); await picture('by_date');
        assert.equal(await order(), 'abcde'); assert.equal(await ev(`${button('date')}.getAttribute('aria-pressed')`), 'true');
        await tap(button('course')); await picture('by_course');
        assert.equal(await order(), 'bcead'); assert.equal(await ev(`${button('course')}.getAttribute('aria-pressed')`), 'true');
        await ev(`${hub}._catchupSort = null; ${hub}.renderModalBody()`); assert.equal(await order(), 'bcead', 'the choice was not kept');
        await tap(button('date')); assert.equal(await order(), 'abcde');
        assert.equal(await ev(`${hub}.catchupQueue.map(i => i.id).join('')`), 'dacbe', 'sorting must not change the saved list');
    });

    console.log(problems.length ? `${problems.length} attendance checks failed` : 'Phone attendance tests passed'); await stop(problems.length ? 1 : 0);
})().catch(e => { console.error('✗', e.message); stop(1); });
