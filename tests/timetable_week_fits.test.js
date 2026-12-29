// On a computer the whole week of the timetable fits in the window without scrolling, and no line of a lesson covers another one. Phones and tablets keep the tall hours.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-week-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

const student = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8')); // lessons from 07:30 to 17:30
const longDay = JSON.parse(JSON.stringify(student)), tuesday = longDay.timetable.days.find(d => d.dayIndex === 2).classes;
tuesday.push({ ...tuesday[1], type: 'מעבדה 11', startTime: '17:30', endTime: '20:30' });
const clash = JSON.parse(JSON.stringify(student)), wednesday = clash.timetable.days.find(d => d.dayIndex === 3).classes;
wednesday.push({ ...wednesday[2], courseId: '034053', courseName: 'מכניקת מוצקים 2מ', startTime: '08:30', endTime: '09:30' });
clash.customCalendarEvents = [{ id: 'trip', title: 'טיול', date: '2026-12-29', startDate: '2026-12-29', endDate: '2026-12-30', startTime: '06:00', endTime: '23:00', isAllDay: false }];

// Runs in the page: where the week ends, and every line of a lesson that is cut off or lies on another line
const LOOK = `(() => {
    const box = e => e.getBoundingClientRect(), shown = e => e && e.offsetHeight > 0, workspace = document.getElementById('timetable-workspace'), wrong = [];
    const cards = [...document.querySelectorAll('#timetable-grid-container .timetable-card')].filter(shown);
    for (const card of cards) {
        const lines = [...card.querySelectorAll('.timetable-tag, .timetable-card-title, .timetable-card-time, div.timetable-card-room-bar, .timetable-fit-type, .timetable-lecturer')].filter(shown), name = card.querySelector('.timetable-card-title').textContent;
        lines.forEach((a, i) => {
            if (a.scrollHeight > a.clientHeight + 3) wrong.push(name + ': a line is squeezed: ' + a.className);
            if (box(a).bottom > box(card).bottom + 0.5) wrong.push(name + ': a line is outside the lesson: ' + a.className);
            lines.slice(i + 1).forEach(b => { if (Math.min(box(a).bottom, box(b).bottom) - Math.max(box(a).top, box(b).top) > 1 && Math.min(box(a).right, box(b).right) - Math.max(box(a).left, box(b).left) > 1) wrong.push(name + ': ' + a.className + ' is on ' + b.className); });
        });
        const actions = card.querySelector('.attendance-card-actions');
        if (box(actions).bottom > box(card).bottom + 0.5 || [...actions.children].length !== 2) wrong.push(name + ': the buttons do not fit');
        if (getComputedStyle(actions).opacity !== '0') lines.forEach(a => { if (Math.min(box(a).bottom, box(actions).bottom) - Math.max(box(a).top, box(actions).top) > 1 && a.className === 'timetable-card-title' && box(a).left < box(actions).right - 1) wrong.push(name + ': the buttons cover the name'); });
        if (parseFloat(getComputedStyle(card.querySelector('.timetable-card-title')).fontSize) < 12 && workspace.classList.contains('fits-week')) wrong.push(name + ': small text');
    }
    const body = document.querySelector('#timetable-grid-container .cal-timegrid-body');
    return { cards: cards.length, wrong, fits: workspace.classList.contains('fits-week'), left: Math.round(box(workspace).bottom - box(body).bottom), hour: Math.round(body.offsetHeight / (body.closest('.cal-timegrid-inner').dataset.endHour - body.closest('.cal-timegrid-inner').dataset.startHour)),
        banner: shown(document.getElementById('timetable-today-banner')), hours: [...document.querySelectorAll('.cal-timegrid-hour-label')].map(e => e.textContent), scrolled: workspace.scrollTop };
})()`;

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 11900 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
    closeBrowser = () => command('Browser.close');

    // Opens the whole week in a new tab. A computer has a mouse; the test machine may have none, so the page is told so
    const open = async (state, time, width, height, touch) => {
        const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }); const send = (method, params) => command(method, params, sessionId);
        const ev = async e => {
            const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
            if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r.failed || (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text));
            return r.result.value;
        };
        const size = async (w, h) => { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: !!touch }); await wait(500); };
        await size(width, height); if (touch) await send('Emulation.setTouchEmulationEnabled', { enabled: true });
        await send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Jerusalem' }); await send('Page.enable');
        await send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const Real = Date, shift = new Real('${time}').getTime() - Real.now(); window.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + shift); } static now() { return Real.now() + shift; } }; }
            { const real = window.matchMedia.bind(window); window.matchMedia = q => real(${!touch} ? q.replace(' and (hover: hover) and (pointer: fine)', '') : q); }` });
        await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*', '*technion-sap-info-fetcher*'] }); await send('Network.setBypassServiceWorker', { bypass: true });
        await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
        await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))})`);
        await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
        for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
        assert(ready, 'The app did not start'); await wait(2500);
        await ev(`document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active')); setActiveMainTab('timetable')`); await wait(800);
        const day = async d => { await ev(`document.querySelector('#timetable-day-selector [data-day="${d}"]').click()`); await wait(500); }; await day('all');
        return { ev, size, day, look: () => ev(LOOK), close: () => command('Target.closeTarget', { targetId }),
            picture: async name => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } };
    };
    const whole = (seen, name, cards) => {
        assert.deepStrictEqual(seen.wrong, [], name); assert.strictEqual(seen.cards, cards, name + ': lessons'); assert(seen.fits && !seen.banner, name + ': the fitted week, without the card of today');
        assert(seen.left >= 0 && seen.left < 24, `${name}: the week ends ${seen.left} px above the end of the window`);
    };
    const MONDAY = '2026-12-28T10:00:00+02:00';

    // 1. A computer: windows of different sizes, and changing the size of an open window
    let app = await open(student, MONDAY, 1396, 710);
    let seen = await app.look(); await app.picture('week-1396'); whole(seen, '1396 x 710', 12);
    assert.deepStrictEqual([seen.hours[0], seen.hours[seen.hours.length - 1]], ['08:00', '17:00'], 'Only the hours that have lessons');
    await app.size(1920, 950); seen = await app.look(); whole(seen, '1920 x 950', 12); assert(seen.hour > 55, 'A larger window has taller hours: ' + seen.hour); await app.picture('week-1920');
    await app.size(1366, 630); whole(await app.look(), '1366 x 630', 12);
    await app.size(1366, 400); seen = await app.look(); assert(seen.hour === 24 && seen.left < 0, 'In a tiny window the text stays readable and the page scrolls'); await app.size(1396, 710);

    // The small buttons mark a lesson, the tooltip has what a short card leaves out, and an empty place opens the right hour
    const monday = `document.querySelector('#timetable-grid-container [data-day-col="1"] .timetable-card .btn-attendance-action')`;
    await app.ev(`${monday}.click()`); await wait(400);
    assert(await app.ev(`${monday}.classList.contains('is-attended') && ${monday}.getAttribute('aria-pressed') === 'true'`), 'The lesson is marked');
    assert(/114052[^]*08:30 - 10:30[^]*מרצה/.test(await app.ev(`${monday}.closest('.timetable-card').title`)), 'The tooltip');
    const opened = await app.ev(`(() => { let got; const real = openCalendarDayModal; openCalendarDayModal = (d, o) => { got = o.startTime; }; const c = document.querySelector('#timetable-grid-container [data-day-col="0"]'), r = c.getBoundingClientRect();
        c.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + 20, clientY: r.top + r.height * 0.56 })); openCalendarDayModal = real; return got; })()`);
    assert.strictEqual(opened, '13:00', 'A click at 13:06 opens 13:00');

    // לו״ז ויומן has no top bar, only the row of screens. Every other screen keeps the bar
    const top = async tab => { await app.ev(`setActiveMainTab('${tab}')`); await wait(700); return app.ev(`(() => { const box = e => e.getBoundingClientRect(), pill = box(document.querySelector('.nav-sliding-pill')), tab = box(document.querySelector('.nav-tab.active'));
        return { bar: document.querySelector('.hud-header').offsetHeight, end: Math.round(box(document.querySelector('.hud-nav-tabs')).bottom), tabs: [...document.querySelectorAll('.nav-tab')].filter(e => e.offsetWidth).length, pill: Math.abs(pill.top - tab.top) < 2 && Math.abs(pill.height - tab.height) < 2 }; })()`); };
    for (const width of [1030, 1396]) {
        await app.size(width, 710); const tasks = await top('tasks'), calendar = await top('calendar'), timetable = await top('timetable');
        assert(timetable.bar === 0 && timetable.end < 60 && calendar.end === timetable.end && tasks.bar > 40, 'No top bar, only here: ' + JSON.stringify({ width, tasks, calendar, timetable }));
        assert(timetable.pill && timetable.tabs === tasks.tabs, 'All the screens are in the row: ' + JSON.stringify({ width, tasks, timetable })); await app.picture('no-bar-' + width);
    }
    whole(await app.look(), 'Without the top bar', 12);

    // The line of the current hour is behind the text: over the color of the lesson that is on now, at the same height as the line of the column
    const line = await app.ev(`(() => { const top = e => e.getBoundingClientRect().top, inside = [...document.querySelectorAll('.cal-now-in-event')], column = document.querySelector('.cal-now-indicator-line'), z = e => Number(getComputedStyle(e).zIndex);
        return { lessons: inside.map(e => e.parentElement.dataset.courseCode), apart: Math.abs(top(inside[0]) - top(column)), behind: z(inside[0]) < 0 && z(column) < z(inside[0].parentElement) }; })()`);
    assert(line.lessons.join() === '114052' && line.apart < 2.5 && line.behind, 'The line of the current hour: ' + JSON.stringify(line));

    // One day, the cards and the attendance screen are as before
    await app.day('1'); seen = await app.look(); assert(!seen.fits && seen.banner && seen.hour === 104, 'One day keeps the card of today and the tall hours'); assert.deepStrictEqual(seen.wrong, [], 'One day');
    await app.day('3'); assert.deepStrictEqual((await app.look()).wrong, [], 'One-hour lessons in one day'); await app.picture('one-day'); await app.day('all');
    await app.ev(`document.querySelector('[data-sched-sub="attendance"]').click()`); await wait(400);
    assert(await app.ev(`document.getElementById('v331-attendance-inline-host').offsetHeight > 200 && !document.getElementById('timetable-grid-container').offsetHeight`), 'The attendance screen'); await app.picture('attendance');
    await app.ev(`document.querySelector('[data-sched-sub="timetable"]').click()`); await wait(400); whole(await app.look(), 'Back from attendance', 12);
    await app.ev(`toggleTimetableViewMode('cards')`); await wait(300); assert(await app.ev(`!document.getElementById('timetable-workspace').classList.contains('fits-week')`), 'The cards view'); await app.ev(`toggleTimetableViewMode('timegrid')`); await app.close();

    // 2. A long day in a small window, two lessons at once, and an event of two days that must not stretch the week
    app = await open(longDay, MONDAY, 1366, 630); whole(await app.look(), 'A long day', 13); await app.picture('week-long'); await app.close();
    app = await open(clash, MONDAY, 1396, 710); seen = await app.look(); whole(seen, 'Two lessons at once', 13); await app.picture('week-clash');
    assert.strictEqual(seen.hours[0], '08:00', 'The event of two days does not stretch the week'); await app.close();

    // 3. On Friday the button of the open tasks is beside the days, because the card that holds it is hidden
    const homework = JSON.parse(JSON.stringify(student)); homework.courses['034035'].tasks = [{ id: 't1', title: 'גיליון 7', dueDate: '2027-01-10', type: 'hw', source: 'manual', status: 'not_started', completed: false, xp: 50 }];
    app = await open(homework, '2026-12-25T09:00:00+02:00', 1396, 710); whole(await app.look(), 'Friday', 12); await app.picture('week-friday');
    assert.strictEqual(await app.ev(`[...document.querySelectorAll('.timetable-weekend-tasks')].filter(e => e.offsetHeight).length`), 1, 'One button of open tasks'); await app.close();

    // 4. A tablet and a phone keep the tall hours, and the time does not cover the name of a one-hour lesson there either
    for (const [name, width, height] of [['tablet', 876, 1185], ['wide tablet', 1280, 800], ['phone', 390, 844]]) {
        app = await open(student, MONDAY, width, height, true); seen = await app.look();
        assert(!seen.fits && seen.hour === 104 && await app.ev(`!document.documentElement.classList.contains('is-computer-window')`), name + ' keeps the tall hours and its top'); assert.deepStrictEqual(seen.wrong, [], name);
        await app.ev(`document.querySelector('[data-day-col="3"] .timetable-card').scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })`); await wait(300); await app.picture('touch-' + name.replace(' ', '-'));
        // The tall hours begin half an hour before the first event and end half an hour after the last one: in the week, in one day and on a free day
        const range = () => app.ev(`(() => { const inner = document.querySelector('#timetable-grid-container .cal-timegrid-inner'), body = inner.querySelector('.cal-timegrid-body').getBoundingClientRect(), cards = [...inner.querySelectorAll('.timetable-card')].filter(e => e.offsetHeight).map(e => e.getBoundingClientRect());
            return { from: +inner.dataset.startHour, to: +inner.dataset.endHour, above: Math.round(Math.min(...cards.map(c => c.top)) - body.top), below: Math.round(body.bottom - Math.max(...cards.map(c => c.bottom))), height: Math.round(body.height) }; })()`);
        let hours = await range(); assert(hours.from === 7 && hours.to === 18 && Math.abs(hours.above - 52) < 3 && Math.abs(hours.below - 54) < 3, name + ', the week: ' + JSON.stringify(hours));
        await app.day('1'); hours = await range(); assert(hours.from === 8 && hours.to === 15 && Math.abs(hours.below - 54) < 3, name + ', one day: ' + JSON.stringify(hours));
        await app.day('0'); hours = await range(); assert(hours.height < 600, name + ', a free day: ' + JSON.stringify(hours)); await app.picture('touch-free-' + name.replace(' ', '-')); await app.close();
    }
    // 5. Something later or earlier than the lessons makes the week longer, also when it goes on for several days
    const late = JSON.parse(JSON.stringify(student)); late.customCalendarEvents = [{ id: 'e', title: 'הופעה', date: '2026-12-29', startTime: '20:00', endTime: '22:15', isAllDay: false }, { id: 't', title: 'טיסה', date: '2026-12-30', startDate: '2026-12-30', endDate: '2026-12-31', startTime: '23:00', endTime: '05:00', isAllDay: false }];
    app = await open(late, MONDAY, 876, 1185, true);
    const ends = () => app.ev(`(() => { const d = document.querySelector('#timetable-grid-container .cal-timegrid-inner').dataset; return [+d.startHour, +d.endHour]; })()`);
    assert.deepStrictEqual(await ends(), [3.5, 24], 'A flight at night'); await app.day('2'); assert.deepStrictEqual(await ends(), [8, 22.75], 'An event in the evening');
    assert(await app.ev(`[...document.querySelectorAll('#timetable-grid-container .cal-timegrid-event')].filter(e => e.offsetHeight).every(e => e.getBoundingClientRect().bottom <= e.closest('.cal-timegrid-body').getBoundingClientRect().bottom)`), 'Every event ends inside the timetable'); await app.close();
    console.log('The whole week fits on a computer: OK'); await stop(0);
})().catch(async e => { console.error('FAILED: ' + (e.stack || e)); await stop(1); });
