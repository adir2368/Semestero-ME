// Study progress that arrives from another device must be shown, and opening the tab must not erase it. Real Chrome, phone size.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser; const stop = code => { if (browser) browser.kill(); process.exit(code); };
(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => fs.readFile(path.join(ROOT, decodeURIComponent(q.url.split('?')[0])), (e, b) => {
        s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(q.url.split('?')[0])] || 'application/octet-stream' }); s.end(e ? '' : b);
    }));
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const port = +process.env.TEST_PORT || 9900 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'sem-study-')), '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let page; for (let i = 0; i < 40 && !page; i++) { await wait(300); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); } catch {} }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) pending[d.id](d.result || d.error); };
    const send = (method, params = {}) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
    const ev = async e => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result.value;
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }); await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*'] }); await send('Network.setBypassServiceWorker', { bypass: true }); await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source: `navigator.serviceWorker.register = () => new Promise(() => {})` }); // on a first visit it reloads the page once, back to the map
    await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/index.html` });
    // Waits for the app itself: a fixed time was too short on a slow computer
    let ready = false; for (let i = 0; i < 300 && !ready; i++) { await wait(200); ready = await ev(`document.readyState === 'complete' && typeof window.setActiveMainTab === 'function' && Object.keys(gameState?.courses || {}).length > 0`); } assert(ready, 'The app did not start'); await wait(1500);
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed','true'); localStorage.setItem('ast_onboarding_shown','true'); localStorage.setItem('ast_whats_new_seen', '99'); document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active')); document.getElementById('tab-study').click()`); await wait(1000);
    // Each step sets what the device and the account hold, opens the tab again and reads the result
    const CODE = await ev(`document.querySelector('[data-v333-enter-course]').dataset.v333EnterCourse`);
    const setUp = (device, account) => ev(`(() => { const key = getSemesteroStudyStoreKey(), mine = ${JSON.stringify(device)}, theirs = ${JSON.stringify(account)};
        const prog = done => ({ '${CODE}': { resume: 1, done, pangea: [], review: [] } });
        localStorage.setItem(key, JSON.stringify({ subTab: 'tracker', viewMode: 'courses', progress: mine.done ? prog(mine.done) : {}, notes: {}, bookmarks: [], updatedAt: mine.at }));
        gameState.studyTracking = { progress: prog(theirs.done), notes: { '${CODE}': theirs.note || '' }, bookmarks: [], updatedAt: theirs.at }; })()`);
    const open = () => ev(`(() => { renderV331StudyWorkspace({ resetToCourses: true }); const st = JSON.parse(localStorage.getItem(getSemesteroStudyStoreKey()));
        return { device: (st.progress['${CODE}'] || { done: [] }).done.slice().sort(), account: ((gameState.studyTracking.progress || {})['${CODE}'] || { done: [] }).done.slice().sort(), note: st.notes['${CODE}'] || '', shown: document.querySelector('[data-v333-enter-course="${CODE}"]').innerText.match(/\\d+\\/\\d+/)[0].split('/')[0] }; })()`);
    const now = Date.now();
    await setUp({}, { done: [1, 2, 3], at: now, note: 'from the computer' }); let r = await open();
    assert.deepStrictEqual([r.device, r.account, r.shown, r.note], [[1, 2, 3], [1, 2, 3], '3', 'from the computer'], 'An empty older record hid the account progress: ' + JSON.stringify(r));
    await setUp({ done: [4] }, { done: [1, 2], at: now }); r = await open();
    assert.deepStrictEqual(r.account, [1, 2, 4], 'An older record without a time must be joined with the account: ' + JSON.stringify(r));
    await setUp({ done: [1], at: now }, { done: [1, 2], at: now }); r = await open(); // the cloud merge keeps the newer of the two times
    assert.deepStrictEqual(r.device, [1, 2], 'Progress merged from another device is missing: ' + JSON.stringify(r));
    await setUp({ done: [1], at: now }, { done: [1, 2], at: now - 5000 }); r = await open();
    assert.deepStrictEqual(r.device, [1], 'A removed mark came back from an older copy: ' + JSON.stringify(r));
    // Removing a mark by tapping it stays removed
    await setUp({ done: [1, 2], at: now }, { done: [1, 2], at: now }); await open();
    await ev(`document.querySelector('[data-v333-enter-course="${CODE}"]').click()`); await wait(400);
    await ev(`document.querySelector('[data-v331-lec-done="2"]').click()`); await wait(200); r = await open();
    assert.deepStrictEqual([r.device, r.account], [[1], [1]], 'A removed mark came back: ' + JSON.stringify(r));
    // Only lectures count, and the place to continue from moves with the marks. PDE has lectures 0 to 7, then homework and exams.
    const CARD = `document.querySelector('[data-v333-enter-course="104228"]')`;
    const cardWith = p => ev(`(() => { const key = getSemesteroStudyStoreKey(), progress = { '104228': ${JSON.stringify({ pangea: [], review: [], ...p })} };
        localStorage.setItem(key, JSON.stringify({ subTab: 'tracker', viewMode: 'courses', progress, notes: {}, bookmarks: [], updatedAt: ${now} })); gameState.studyTracking = null;
        renderV331StudyWorkspace({ resetToCourses: true }); const text = ${CARD}.innerText; return [text.match(/\\d+\\/\\d+/)[0], text.match(/המשך מפרק \\d+|כל ההרצאות סומנו/)[0]]; })()`);
    for (const [p, want] of [
        [{ resume: 0, done: [] }, ['0/8', 'המשך מפרק 0']],
        [{ resume: 0, done: [0, 1, 2] }, ['3/8', 'המשך מפרק 3']],
        [{ resume: 0, done: [0, 1, 10, 11] }, ['2/8', 'המשך מפרק 2']], // 10 and 11 are an exercise and an exam
        [{ resume: 5, done: [0, 1] }, ['2/8', 'המשך מפרק 5']], // pinned before pins were marked as such
        [{ resume: 1, resumePinned: true, done: [0, 1, 2] }, ['3/8', 'המשך מפרק 1']],
        [{ resume: 0, done: [0, 1, 2, 3, 4, 5, 6, 7] }, ['8/8', 'כל ההרצאות סומנו']]
    ]) assert.deepStrictEqual(await cardWith(p), want, JSON.stringify(p));
    await cardWith({ resume: 2, resumePinned: true, done: [0, 1] }); await ev(`${CARD}.click()`); await wait(400);
    const boxes = await ev(`document.querySelectorAll('[data-v331-lec-done]').length`); assert.strictEqual(boxes, 8, 'Only lectures can be marked, found ' + boxes);
    await ev(`document.querySelector('[data-v331-lec-done="2"]').click()`); await wait(200);
    const next = await ev(`document.querySelector('.v331-lec-row.is-resume [data-v331-lec-done]').dataset.v331LecDone`); assert.strictEqual(next, '3', 'Marking the pinned lecture must move the pin on');
    // The same in the open reader, which is updated without drawing it again
    await ev(`document.querySelector('[data-v331-open-url]').click()`); await wait(400);
    await ev(`document.querySelector('#v340-reader-side-checklist [data-v331-lec-done="3"]').click()`); await wait(200);
    const side = await ev(`[document.getElementById('v340-side-progress-badge').textContent, document.querySelector('#v340-reader-side-checklist .is-resume').dataset.v340LecRow, document.querySelectorAll('#v340-reader-side-checklist .is-resume').length]`);
    assert.deepStrictEqual(side, ['4/8 (50%)', '4', 1]);
    // The writer of the summaries is named, with a link
    await ev(`renderV331StudyWorkspace({ resetToCourses: true })`);
    const credit = await ev(`(() => { const c = document.querySelector('#v331-study-container .pangea-credit'); return [c.innerText, c.querySelector('a').href]; })()`);
    assert.deepStrictEqual(credit, ['הסיכומים מתוך פנגייה, מאת עידו פנג בנטוב', 'https://idofangbentov.uk/']);
    console.log('Study progress from another device test passed'); stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
