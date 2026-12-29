// On a phone: nothing of the timetable shows to the right of the hours while the week is scrolled sideways, and "today" makes sense on Friday and Saturday.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-timetable-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

const student = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8')); // lessons from Monday to Thursday
const homework = (id, title, dueDate, extra) => ({ id, title, dueDate, type: 'hw', source: 'manual', status: 'not_started', completed: false, xp: 50, ...extra });
student.courses['034035'].tasks = [homework('t1', 'גיליון 7', '2027-01-10'), homework('t2', 'גיליון 6', '2026-12-22'), homework('t3', 'גיליון 5', '2026-12-20', { status: 'done', completed: true }), homework('t4', 'HW 8 - Bending <b>', '2026-12-27'),
    homework('t5', 'גיליון 9', '2027-01-17'), homework('t6', 'גיליון 10', '2027-01-20'), homework('t7', 'גיליון 11', '2027-01-24')];
const withFriday = JSON.parse(JSON.stringify(student));
withFriday.timetable.days.push({ dayIndex: 5, name: 'שישי', fullName: 'יום שישי', isFree: false, classes: [{ ...student.timetable.days[1].classes[0], startTime: '09:30', endTime: '11:30' }] });

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 11500 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
    closeBrowser = () => Promise.race([command('Browser.close'), new Promise(r => setTimeout(r, 3000))]); // a browser that is already gone never answers

    // Opens the timetable in a new tab, at the given time
    const open = async (state, time, width = 390, height = 844) => {
        const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }); const send = (method, params) => command(method, params, sessionId);
        const ev = async e => {
            const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
            if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r.failed || (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text));
            return r.result.value;
        };
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true }); await send('Emulation.setTouchEmulationEnabled', { enabled: true });
        await send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Jerusalem' }); await send('Page.enable');
        await send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const Real = Date, shift = new Real('${time}').getTime() - Real.now(); window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + shift); } static now() { return Real.now() + shift; } }; }` });
        await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*', '*technion-sap-info-fetcher*'] }); await send('Network.setBypassServiceWorker', { bypass: true });
        await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
        await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))})`);
        await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
        for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
        assert(ready, 'The app did not start'); await wait(2500);
        await ev(`document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active')); setActiveMainTab('timetable')`); await wait(800);
        return {
            ev, close: () => command('Target.closeTarget', { targetId }),
            picture: async name => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); },
            look: () => ev(`(() => { const seen = s => [...document.querySelectorAll(s)].filter(e => e.offsetWidth); return {
                days: seen('#timetable-grid-container .timetable-day-col').map(c => c.dataset.date), note: seen('#timetable-weekend-note').map(e => e.textContent).join(),
                friday: seen('#tab-pill-friday').length, free: getRemainingClassesToday().isFree }; })()`)
        };
    };

    // 1. Scrolled sideways, the hours stay at the right edge and no lesson shows beside them
    let app = await open(student, '2026-12-24T09:00:00+02:00');
    assert.deepStrictEqual(await app.look(), { days: ['2026-12-24'], note: '', friday: 0, free: false }, 'Thursday');
    assert(await app.ev(`document.getElementById('timetable-weekend-tasks').hidden`), 'No task bar on Thursday');
    await app.ev(`document.querySelector('#timetable-day-selector [data-day="all"]').click()`); await wait(500);
    for (const left of [0, -150, -330, -5000]) {
        const gap = await app.ev(`(async () => { const s = document.querySelector('#timetable-grid-container .cal-timegrid-scroll-x'); s.scrollLeft = ${left}; await new Promise(r => setTimeout(r, 300));
            const edge = s.getBoundingClientRect().right; return ['.cal-timegrid-axis', '.cal-timegrid-corner'].map(c => Math.abs(edge - s.querySelector(c).getBoundingClientRect().right)); })()`);
        assert(gap.every(g => g < 0.6), `Scrolled by ${left}, the hours are ${gap} px away from the right edge`);
        if (left === -330) { await app.ev(`document.querySelector('#timetable-grid-container').scrollIntoView({ block: 'start', behavior: 'instant' })`); await wait(200); await app.picture('week'); }
    }
    await app.close();

    // 2. Friday and Saturday without lessons: Sunday, even though it is free, and a note that names the next lessons
    for (const [time, name] of [['2026-12-25T09:00:00+02:00', 'יום שישי'], ['2026-12-26T12:00:00+02:00', 'שבת']]) {
        app = await open(student, time); const seen = await app.look();
        assert.deepStrictEqual({ ...seen, note: '' }, { days: ['2026-12-27'], note: '', friday: 0, free: true }, name);
        assert(seen.note.includes(name) && seen.note.includes('מוצג יום ראשון') && seen.note.includes('יום שני, 28/12'), 'The note says: ' + seen.note);
        await app.picture(name === 'שבת' ? 'saturday' : 'friday');
        const bar = () => app.ev(`(b => b.offsetWidth ? b.textContent : '')(document.getElementById('timetable-weekend-tasks'))`);
        assert((await bar()).startsWith('6 משימות פתוחות'), 'The bar says: ' + await bar());
        await app.ev(`Object.assign(gameState.courses['034035'].tasks.find(t => t.id === 't2'), { status: 'done', completed: true }); notifyStateChanged()`); await wait(300);
        assert((await bar()).startsWith('5 משימות פתוחות'), 'After finishing a task the bar says: ' + await bar());
        await app.ev(`document.querySelector('[data-sched-sub="attendance"]').click()`); await wait(300); await app.picture('attendance');
        assert.strictEqual((await app.look()).note + await bar(), '', 'The note and the bar do not belong in attendance and office hours');
        await app.ev(`document.querySelector('[data-sched-sub="timetable"]').click()`); await wait(300);
        assert((await bar()).startsWith('5 '), 'The bar is back in the timetable');
        await app.ev(`document.querySelector('#timetable-day-selector [data-day="all"]').click()`); await wait(300);
        assert((await bar()).startsWith('5 '), 'The bar must show in the whole week too');
        await app.ev(`document.getElementById('timetable-weekend-tasks').click()`); await wait(500);
        assert.strictEqual(await app.ev(`window.currentActiveTab`), 'tasks', 'The bar opens the task board'); await app.ev(`setActiveMainTab('timetable')`); await wait(500);
        await app.ev(`document.querySelector('#timetable-day-selector [data-day="2"]').click()`); await wait(300);
        assert.strictEqual((await app.look()).note + await bar(), '', 'The note and the bar must go away when another day is chosen'); await app.close();
    }

    // A tablet on Friday: today's schedule is one line and holds the task button, and the CheeseFork line is beside the buttons
    app = await open(student, '2026-12-25T09:00:00+02:00', 876, 1185);
    const top = await app.ev(`(() => { const box = e => e.getBoundingClientRect(), card = document.getElementById('timetable-today-banner'); return { card: box(card).height, bar: box(document.getElementById('timetable-sync-bar')).height,
        tasks: [...document.querySelectorAll('.timetable-weekend-tasks')].filter(e => e.offsetWidth).map(e => card.contains(e) + e.textContent).join() }; })()`);
    assert.strictEqual(top.tasks, 'true6 משימות פתוחות ‹', 'One task button, inside the card'); assert(top.card < 70 && top.bar < 60, 'One line each: ' + JSON.stringify(top));
    await app.picture('tablet-friday'); await app.ev(`document.querySelector('#timetable-today-banner .timetable-weekend-tasks').click()`); await wait(500);
    assert.strictEqual(await app.ev(`window.currentActiveTab`), 'tasks', 'The button in the card opens the task board'); await app.close();

    // 3. A lesson on Friday: this Friday is shown, with a button of its own
    app = await open(withFriday, '2026-12-25T09:00:00+02:00');
    assert.deepStrictEqual(await app.look(), { days: ['2026-12-25'], note: '', friday: 1, free: false }, 'Friday with a lesson');
    await app.picture('friday-lesson'); await app.close();
    app = await open(withFriday, '2026-12-26T12:00:00+02:00');
    assert.deepStrictEqual((await app.look()).days, ['2026-12-27'], 'Saturday after a Friday with a lesson'); await app.close();

    // 4. The last weekend before the exams: no lessons are coming up, so nothing is promised
    app = await open(student, '2027-01-29T09:00:00+02:00');
    assert.strictEqual((await app.look()).note, '', 'Before the exams'); await app.close();

    // 5. The buttons above the timetable: five, in two rows. The rest is in a menu that is not cut off, and every item in it works
    app = await open(student, '2026-12-24T09:00:00+02:00');
    const buttons = await app.ev(`[...document.querySelectorAll('#timetable-sync-bar .btn-sync-action')].filter(e => e.offsetWidth).map(e => ({ id: e.id, top: Math.round(e.getBoundingClientRect().top) }))`);
    assert.deepStrictEqual(buttons.map(b => b.id), ['btn-add-timetable-event', 'btn-open-timetable-generator', 'btn-open-cheesefork', 'btn-toggle-timetable-view-mode', 'btn-tt-overflow-toggle'], 'The buttons above the timetable');
    assert(buttons.every(b => b.top - buttons[0].top < 60), 'The buttons take at most two rows');
    const openMenu = async () => { await app.ev(`document.getElementById('btn-tt-overflow-toggle').click()`); await wait(300); };
    await openMenu(); await app.picture('menu');
    const items = await app.ev(`[...document.querySelectorAll('#v331-tt-overflow-menu .v331-overflow-item')].filter(e => e.offsetWidth).map(e => { const r = e.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.bottom - 4);
        return { name: e.textContent, target: !!document.getElementById(e.dataset.delegateClick), onTop: e.contains(at), fits: r.left >= 0 && r.right <= innerWidth }; })`);
    assert.strictEqual(items.length, 6, 'Without an AI key the menu has 6 items'); for (const i of items) assert(i.target && i.onTop && i.fits, 'Cut off, covered or without an action: ' + i.name);
    const officeHours = () => app.ev(`document.querySelector('[data-delegate-click="btn-toggle-office-hours-timetable"]').getAttribute('aria-checked') + isOfficeHoursOverlayEnabled() + document.getElementById('v331-tt-overflow-menu').hidden`);
    const before = await officeHours(); await app.ev(`document.querySelector('[data-delegate-click="btn-toggle-office-hours-timetable"]').click()`); await wait(300);
    assert.deepStrictEqual([before, await officeHours()], ['falsefalsefalse', 'truetruetrue'], 'Office hours are switched on, the menu shows it and closes');
    await openMenu(); await app.ev(`document.querySelector('[data-delegate-click="btn-export-timetable-ics"]').click()`); await wait(300);
    assert(await app.ev(`!!document.getElementById('modal-unified-calendar-sync').offsetWidth`), 'The phone calendar window opens'); await app.close();

    // 6. The calendar, the timetable and attendance start at the same place, so switching between them doesn't make the page jump
    app = await open(student, '2026-12-24T09:00:00+02:00'); const places = [];
    for (const name of ['calendar', 'timetable', 'attendance', 'calendar']) {
        await app.ev(`[...document.querySelectorAll('[data-sched-sub="${name}"]')].find(e => e.offsetWidth).click()`); await wait(700);
        places.push(await app.ev(`(() => { const bar = [...document.querySelectorAll('.v331-schedule-subtabs')].find(e => e.offsetWidth), next = [...bar.parentElement.children].find(e => e !== bar && e.offsetWidth && e.getBoundingClientRect().top > bar.getBoundingClientRect().top);
            const r = bar.getBoundingClientRect(), n = next.getBoundingClientRect(); return [r.left, r.right, r.top, n.left, n.right].map(Math.round).join(); })()`));
        await app.picture('tab-' + name);
    }
    assert.strictEqual(new Set(places).size, 1, 'The three tabs start at different places: ' + places.join(' | '));
    // The arrows sit together at the right edge, and the length of the date beside them doesn't move them
    const arrows = await app.ev(`(async () => { const seen = [], box = id => document.getElementById(id).getBoundingClientRect(), bar = box('cal-paging-bar');
        for (const view of ['month', 'week', 'day']) { document.getElementById('btn-view-' + view).click(); for (let i = 0; i < 6; i++) { document.getElementById('cal-nav-next').click(); await new Promise(r => setTimeout(r, 60));
            const prev = box('cal-nav-prev'), next = box('cal-nav-next'), text = box('cal-current-month-title'); seen.push({ at: [prev.right, next.right].map(Math.round).join(), gap: prev.left - next.right, edge: bar.right - prev.right, text: Math.round(text.width), fits: text.left >= 0 }); } }
        document.getElementById('btn-view-month').click(); document.getElementById('cal-nav-today').click(); return seen; })()`);
    assert(new Set(arrows.map(a => a.text)).size > 1, 'The dates have different lengths');
    assert.strictEqual(new Set(arrows.map(a => a.at)).size, 1, 'The arrows moved: ' + JSON.stringify(arrows));
    assert(arrows.every(a => a.gap >= 0 && a.gap < 12 && a.edge < 1 && a.fits), 'The arrows are together at the right edge: ' + JSON.stringify(arrows[0]));
    await app.ev(`setActiveMainTab('tasks')`); await wait(500);
    assert.strictEqual(await app.ev(`document.querySelectorAll('.shows-calendar').length`), 0, 'The task board keeps its own frame'); await app.close();

    // 7. The box at the top counts every open task, like the timetable's button: electronic ones, a second sheet of the same course, and tasks due in more than two weeks.
    // The reminders keep their own rule: only the next task of each kind in a course, due within two weeks
    const moodle = (id, title, dueDate, extra) => homework(id, title, dueDate, { source: 'moodle', ...extra }), withElectronic = JSON.parse(JSON.stringify(student));
    withElectronic.courses['034035'].tasks = [moodle('w1', 'גיליון 3', '2026-12-28'), moodle('w2', 'גיליון 4', '2027-01-20'), moodle('e1', 'תרגיל אלקטרוני 3', '2026-12-30'), moodle('e2', 'תרגיל אלקטרוני 4', '2027-01-04'), moodle('e3', 'לומדה - סיווג', '2027-01-05', { type: 'webwork' }),
        moodle('e4', 'תרגיל אלקטרוני 2', '2026-12-20', { status: 'done', completed: true })];
    app = await open(withElectronic, '2026-12-25T09:00:00+02:00', 876, 1185); await app.ev(`setActiveMainTab('tasks')`); await wait(1500);
    const counts = () => app.ev(`({ top: gameState.openTasks, box: document.getElementById('stat-open-tasks').textContent.replace(/\\s/g, ''), reminders: document.querySelectorAll('#reminders-banner-body .reminder-chip').length,
        timetable: parseInt(document.querySelector('#timetable-today-banner .timetable-weekend-tasks').textContent), board: document.querySelectorAll('#notion-tasks-table-body tr[data-task-id]').length })`);
    const all = await counts(); await app.picture('electronic');
    assert.deepStrictEqual([all.top, all.box, all.reminders, all.timetable, all.board], [5, '5', 2, 5, 6], 'The top and the timetable count every open task (the board also lists the finished one): ' + JSON.stringify(all));
    await app.ev(`toggleTaskStatusInState('034035', 'w2', 'done'); saveState(); renderNotionTasksTable(); renderUI(); setActiveMainTab('timetable')`); await wait(1200);
    const after = await counts(); assert.deepStrictEqual([after.box, after.timetable], ['4', 4], 'Finishing a task lowers both: ' + JSON.stringify(after)); await app.close();

    console.log('Phone timetable test passed'); stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
