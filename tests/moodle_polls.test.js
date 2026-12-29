// Polls and office hours from Moodle must never become tasks. The student keeps or ignores each poll, and the choice stays after a sync and a restart.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-polls-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));
const task = (id, title, extra) => ({ id, title, type: 'hw', source: 'manual', status: 'not_started', completed: false, dueDate: '2027-01-10', xp: 50, ...extra });
const DAY = 86400000, moodle = (id, title, extra) => task('task_moodle_' + id, title, { source: 'moodle', moodleUid: id + '@moodle26.technion.ac.il', moodleEventId: String(id), dueDate: new Date(Date.now() + 9 * DAY).toISOString().slice(0, 10), ...extra });
// Saved by an older version as tasks: one open poll, one finished poll, office hours. The last one was typed by the student.
Object.assign(state.courses['034035'], { status: 'active', tasks: [task('c1', 'גיליון 7'), moodle(700, 'הצבעה על שינוי שעת קבלה'), moodle(701, 'הצבעה ישנה', { status: 'done', completed: true }), moodle(702, 'שעות קבלה'), task('mine', 'שעת קבלה עם המרצה')] });

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 12500 + process.pid % 300;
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
    await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*cheesefork.cf*', '*technion-sap-info-fetcher*', '*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*'] }); await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))})`);
    await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
    for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
    assert(ready, 'The app did not start'); await wait(2500);
    const problems = [];

    const step = async (what, fn) => { try { await fn(); console.log('✓', what); } catch (e) { problems.push(what); console.error('✗', what, '\n   ', String(e.message).slice(0, 500)); } };
    const stamp = days => new Date(Date.now() + days * DAY).toISOString().replace(/[-:]|\.\d+/g, '');
    const event = (n, title, days = 5) => `BEGIN:VEVENT\r\nUID:${n}@moodle26.technion.ac.il\r\nSUMMARY:${title}\r\nCATEGORIES:00340035.200\r\nDTSTART:${stamp(days)}\r\nDTEND:${stamp(days)}\r\nEND:VEVENT\r\n`;
    const feed = 'BEGIN:VCALENDAR\r\n' + event(800, 'הצבעה לגבי הגשת תרגיל 3 נסגרת') + event(801, 'הצבעה לגבי הגשת תרגיל 3 נפתחת', 1) + event(802, 'סקר מועד בוחן אמצע', 6) + event(803, 'שעות קבלה') + event(804, 'הצבעה שנגמרה', -3) + event(805, 'גיליון 9') + 'END:VCALENDAR';
    const sync = () => ev(`JSON.stringify(MoodleSync.parseAndApplyIcs(${JSON.stringify(feed)}))`).then(JSON.parse);
    const tasks = () => ev(`gameState.courses['034035'].tasks.filter(t => t.type !== 'exam').map(t => t.title).sort()`), shown = () => ev(`[...document.querySelectorAll('.moodle-poll strong')].map(e => e.textContent)`);
    const counters = () => ev(`JSON.stringify([getCourseHomeworkStatus('034035'), getActiveOpenTasksList(Object.values(gameState.courses)).length, gameState.xp])`);
    const press = async (title, choice) => {
        const at = await ev(`(() => { const b = [...document.querySelectorAll('.moodle-poll')].find(p => p.querySelector('strong').textContent === ${JSON.stringify(title)}).querySelector('[data-choice="${choice}"]'); b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return { x, y, h: r.height, free: document.elementFromPoint(x, y) === b }; })()`);
        assert(at.free && at.h >= 40, 'button is covered or too small: ' + JSON.stringify(at));
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y }] }); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(500);
    };

    await step('what counts as a poll, office hours or a real task', async () => {
        const kind = t => ev(`MoodleSync.isPollItem(${JSON.stringify(t)}) ? 'poll' : MoodleSync.isNonActionableTaskItem(${JSON.stringify(t)}) ? 'hidden' : 'task'`);
        const expected = { poll: ['הצבעה לגבי מועד בוחן אמצע', 'הצבעה לגבי הגשת תרגיל 3', 'סקר מועד בוחן אמצע', 'סקר בנוגע למועד הבוחן', 'משאל: מתי נוח לכם?', 'Poll: midterm date', 'הצבעה על שינוי שעת קבלה'],
            hidden: ['שעות קבלה', 'שעת קבלה - ד"ר כהן', 'מטלה: שעות קבלה', 'Office hours', 'שאלונים מותנים סקר סדנאות נסגרו', 'סקר הוראה'],
            task: ['תרגיל בית 3', 'בוחן אמצע', 'תרגיל בית 4 - אלגוריתם הצבעה', 'תרגיל 5 - מצביעים', 'הגשת סקר ספרות', 'סקר ספרות', 'שאלון מילואימניקים (תאריך סגירת שאלון)', 'הרשמה לקבוצות מעבדה', 'סקר הרשמה למעבדה', 'מועד א', 'שאלון HW 2'] };
        for (const [want, titles] of Object.entries(expected)) for (const t of titles) assert.equal(await kind(t), want, t);
        const byLink = t => ev(`MoodleSync.isPollItem(${JSON.stringify(t)}, 'https://moodle26.technion.ac.il/mod/choice/view.php?id=1')`);
        assert.equal(await byLink('מתי נוח לכם להיפגש?'), true); assert.equal(await byLink('בחירת קבוצת מעבדה'), false); assert.equal(await byLink('בוחן אמצע'), false);
    });
    await step('polls saved as tasks by an older version are moved, the student\'s own task stays', async () => {
        assert.deepEqual(await tasks(), ['גיליון 7', 'שעת קבלה עם המרצה']); await ev(`setActiveMainTab('tasks')`); await wait(700); assert.deepEqual(await shown(), ['הצבעה על שינוי שעת קבלה']);
    });
    await step('a sync adds only the real homework, and lists each open poll once', async () => {
        const r = await sync(); assert.equal(r.newCount, 1); assert.equal(r.syncedTotal, 1); assert.deepEqual(await tasks(), ['גיליון 7', 'גיליון 9', 'שעת קבלה עם המרצה']);
        assert.deepEqual(await shown(), ['הצבעה לגבי הגשת תרגיל 3', 'סקר מועד בוחן אמצע', 'הצבעה על שינוי שעת קבלה']);
    });
    await step('polls change neither the homework tracker, the open tasks nor XP', async () => {
        const withPolls = await counters(); const without = await ev(`(() => { const p = gameState.moodlePolls; gameState.moodlePolls = {}; const r = JSON.stringify([getCourseHomeworkStatus('034035'), getActiveOpenTasksList(Object.values(gameState.courses)).length, gameState.xp]); gameState.moodlePolls = p; return r; })()`);
        assert.equal(withPolls, without); await press('הצבעה לגבי הגשת תרגיל 3', 'keep'); assert.equal(await counters(), withPolls); assert(!/תרגיל 3/.test(withPolls));
    });
    await ev(`document.getElementById('moodle-polls').scrollIntoView({ block: 'center' })`); await picture('polls-phone'); await size(1280, 850); await ev(`document.getElementById('moodle-polls').scrollIntoView({ block: 'center' })`); await picture('polls-desktop'); await size(390, 844);
    await step('ignore can be undone', async () => {
        await press('סקר מועד בוחן אמצע', 'ignore'); assert(!(await shown()).includes('סקר מועד בוחן אמצע'));
        await ev(`[...document.querySelectorAll('.ast-toast button')].find(b => b.textContent.trim() === 'ביטול').click()`); await wait(400); assert((await shown()).includes('סקר מועד בוחן אמצע'));
    });
    await step('the choice stays after a sync and a restart', async () => {
        await press('סקר מועד בוחן אמצע', 'ignore'); await sync(); const expected = ['הצבעה על שינוי שעת קבלה', 'הצבעה לגבי הגשת תרגיל 3']; assert.deepEqual(await shown(), expected); await wait(1500);
        await ev('window.beforeRestart = true'); await send('Page.navigate', { url: site + '/index.html?again' }); let up = false;
        for (let i = 0; i < 200 && !up; i++) { await wait(200); up = await ev(`!window.beforeRestart && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
        await wait(2500); await sync(); await ev(`setActiveMainTab('tasks')`); await wait(700); assert.deepEqual(await shown(), expected); assert.deepEqual(await tasks(), ['גיליון 7', 'גיליון 9', 'שעת קבלה עם המרצה']);
    });
    console.log(problems.length ? `${problems.length} poll checks failed` : 'Poll tests passed'); await stop(problems.length ? 1 : 0);
})().catch(e => { console.error('✗', e.message); stop(1); });
