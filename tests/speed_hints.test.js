// The sync says which step it is on, a wrong Moodle link is explained under its field, and Pangea offers the last searches again.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-hints-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));
Object.assign(state.courses['034035'], { status: 'active' });

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 12900 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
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
    await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*'] }); await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))})`);
    await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
    for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
    assert(ready, 'The app did not start'); await wait(2500);
    const problems = [];

    const step = async (what, fn) => { try { await fn(); console.log('✓', what); } catch (e) { problems.push(what); console.error('✗', what, '\n   ', String(e.message).slice(0, 500)); } };
    const LINK = 'https://moodle26.technion.ac.il/calendar/export_execute.php?userid=1&authtoken=abc&preset_what=all&preset_time=custom';
    const stamp = days => new Date(Date.now() + days * 86400000).toISOString().replace(/[-:]|\.\d+/g, '');
    const feed = count => 'BEGIN:VCALENDAR\r\n' + Array.from({ length: count }, (_, i) => `BEGIN:VEVENT\r\nUID:${900 + i}@moodle26.technion.ac.il\r\nSUMMARY:תרגיל בית ${i + 20}\r\nCATEGORIES:00340035.200\r\nDTSTART:${stamp(i % 90 + 1)}\r\nDTEND:${stamp(i % 90 + 1)}\r\nEND:VEVENT\r\n`).join('') + 'END:VCALENDAR';
    const type = async (field, value) => { await ev(`(() => { const e = document.getElementById('${field}'); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`); await wait(700); };
    const hint = field => ev(`(() => { const h = document.getElementById('${field}-check'), e = document.getElementById('${field}'); return h ? { state: h.dataset.state, text: h.textContent, invalid: e.getAttribute('aria-invalid') } : null; })()`);

    await step('each kind of wrong link gets its own explanation', async () => {
        const check = t => ev(`MoodleSync.checkCalendarUrl(${JSON.stringify(t)})`);
        for (const good of [LINK, LINK.replace('https', 'webcal'), LINK.replace('26', ''), ' ' + LINK + ' ', LINK + LINK, LINK.replace(/&/g, '&amp;')]) assert.equal((await check(good)).state, 'good', good);
        assert.equal((await check('')).state, 'empty');
        for (const [bad, words] of [['שלום', 'לא נראה כמו קישור'], ['https://example.com/calendar/export_execute.php?userid=1&authtoken=a', 'לא מהמודל'], ['https://moodle26.technion.ac.il.example.com/calendar/export_execute.php?userid=1&authtoken=a', 'לא מהמודל'], ['https://moodle26.technion.ac.il/calendar/export.php', 'לא ליומן עצמו'], [LINK.split('&')[0], 'חסר חלק']]) {
            const r = await check(bad); assert.equal(r.state, 'bad', bad); assert(r.message.includes(words), bad + ': ' + r.message);
        }
    });
    await step('the explanation shows under the field and goes away when the link is right', async () => {
        await ev(`MoodleSync.openModal()`); assert.equal(await hint('modal-moodle-calendar-url'), null);
        await type('modal-moodle-calendar-url', 'https://moodle26.technion.ac.il/calendar/export.php'); const bad = await hint('modal-moodle-calendar-url');
        assert.equal(bad.state, 'bad'); assert.equal(bad.invalid, 'true'); await ev(`document.getElementById('modal-moodle-calendar-url').scrollIntoView({ block: 'center' })`); await picture('link');
        await type('modal-moodle-calendar-url', LINK); const good = await hint('modal-moodle-calendar-url'); assert.equal(good.state, 'good'); assert.equal(good.invalid, null);
        await type('modal-moodle-calendar-url', ''); assert.equal((await hint('modal-moodle-calendar-url')).text, ''); await ev(`MoodleSync.closeModal()`);
        await type('setting-moodle-calendar-url', 'abc'); assert.equal((await hint('setting-moodle-calendar-url')).state, 'bad'); await type('setting-moodle-calendar-url', '');
    });
    const refresh = async answer => {
        await ev(`(() => { MoodleSync.config.url = ${JSON.stringify(LINK)}; setActiveMainTab('tasks'); window.seen = []; const b = document.getElementById('btn-refresh-tasks');
            MoodleSync.fetchIcsFeed = async () => { window.seen.push(b.innerText.trim()); window.grey = document.querySelectorAll('.skeleton-task-tr').length; await new Promise(r => setTimeout(r, 600)); ${answer} };
            new MutationObserver(() => window.seen.push(b.innerText.trim())).observe(b, { childList: true, subtree: true }); refreshTasks(); })()`);
        await wait(400); await ev(`document.getElementById('btn-refresh-tasks').scrollIntoView({ block: 'center', behavior: 'instant' })`); await picture('sync'); await wait(3500);
        return ev(`({ seen: window.seen, grey: window.grey, left: document.querySelectorAll('.skeleton-task-tr').length, off: document.getElementById('btn-refresh-tasks').disabled })`);
    };
    await step('the refresh button names each step, with the real number of events', async () => {
        const r = await refresh(`return ${JSON.stringify(feed(38))}`);
        assert(r.seen.some(t => t.includes('1/2') && t.includes('מוריד')), JSON.stringify(r.seen)); assert(r.seen.some(t => t.includes('2/2') && t.includes('38')), JSON.stringify(r.seen));
        assert(r.seen.at(-1).includes('רענן משימות')); assert.equal(r.off, false); assert(r.grey > 0); assert.equal(r.left, 0);
        console.log('  time to check 150 events, ms:', await ev(`(() => { const t = performance.now(); MoodleSync.parseAndApplyIcs(${JSON.stringify(feed(150))}); return Math.round(performance.now() - t); })()`));
    });
    await step('the task list comes back when nothing is new or the sync fails', async () => {
        await refresh(`return ${JSON.stringify(feed(38))}`); // the 150 above are already saved
        for (const answer of [`return 'BEGIN:VCALENDAR\\r\\nEND:VCALENDAR'`, `throw new Error('CORS_RESTRICTION')`]) { const r = await refresh(answer); assert(r.grey > 0); assert.equal(r.left, 0, 'grey rows stayed after: ' + answer); assert.equal(r.off, false); }
    });
    await step('Pangea offers the last five searches, and only those that found something', async () => {
        const recent = () => ev(`[...document.querySelectorAll('.pangea-recent-item bdi')].map(e => e.textContent)`);
        await ev(`PangeaHub.openGlobalSearch()`); assert.deepEqual(await recent(), []);
        for (const q of ['ברנולי', 'זזזזקקק', 'מור', 'לפלס', 'קרנו', 'שטיינר', 'מאמצים', 'מור']) { await type('pangea-global-search-input', q); await ev(`PangeaHub.closeGlobalSearch(); PangeaHub.openGlobalSearch()`); }
        assert.deepEqual(await recent(), ['מור', 'מאמצים', 'שטיינר', 'קרנו', 'לפלס']); await wait(300); await picture('recent');
        await ev(`document.querySelectorAll('.pangea-recent-item')[1].click()`); assert.equal(await ev(`document.getElementById('pangea-global-search-input').value`), 'מאמצים'); assert(await ev(`document.querySelectorAll('.pangea-search-result-card').length`) > 0);
        await type('pangea-global-search-input', ''); await ev(`document.querySelector('.pangea-recent-clear').click()`); assert.deepEqual(await recent(), []);
        await ev(`localStorage.setItem('ast_pangea_recent_searches_v1', JSON.stringify(['<img src=x onerror="window.hacked=1">', 5])); PangeaHub.renderGlobalSearchResults('')`); await wait(300);
        assert.equal(await ev(`window.hacked`), undefined); assert.equal((await recent()).length, 1); await ev(`localStorage.removeItem('ast_pangea_recent_searches_v1'); PangeaHub.closeGlobalSearch()`);
    });
    console.log(problems.length ? `${problems.length} failed` : 'All passed'); await stop(problems.length ? 1 : 0);
})().catch(e => { console.error(e); stop(1); });
