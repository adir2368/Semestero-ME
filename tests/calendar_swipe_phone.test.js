// Real swipes on the calendar: a finger (or two fingers on a trackpad) moving sideways turns the month, week or day, a week wider than the screen scrolls first, scrolling up and down and dragging an event still work, and swipes on the other screens still switch screens.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-cal-swipe-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));
const two = n => String(n).padStart(2, '0'), now = new Date(), today = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
state.customCalendarEvents = [{ id: 'e1', title: 'פגישה', icon: '🔵', date: today, endDate: today, startTime: '10:00', endTime: '12:00', time: '10:00-12:00', isAllDay: false, recurrence: 'none' }];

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
    closeBrowser = () => command('Browser.close');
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
    await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*', '*technion-sap-info-fetcher*'] }); /* the live catalogue adds exam tasks when it arrives */ await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))})`);
    await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
    for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
    assert(ready, 'The app did not start'); await wait(2500);
    const problems = [], check = (ok, text) => { if (!ok) problems.push(text + ` (the last swipe took ${lastSwipe} ms)`); }; let lastSwipe = 0;
    const picture = async name => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
    // The app ignores a finger that stays longer than 750 ms. On a busy computer a swipe can take that long, so then it is done again
    await ev(`{ let at = 0; document.addEventListener('touchstart', () => { at = Date.now(); }, true); document.addEventListener('touchend', () => { window.swipeMs = Date.now() - at; }, true); } 0`);
    const swipe = async (x, y, dx, dy = 0, steps = 8, tries = 5) => {
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (let i = 1; i <= steps; i++) { await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i / steps, y: y + dy * i / steps }] }); await wait(12); }
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(280);
        lastSwipe = await ev('window.swipeMs'); if (lastSwipe > 750 && tries > 1) await swipe(x, y, dx, dy, Math.max(2, Math.round(steps / 2)), tries - 1);
    };
    const wheel = async (x, y, steps) => { for (const [deltaX, deltaY] of steps) { await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY }); } await wait(500); };
    const title = () => ev(`document.getElementById('cal-current-month-title').textContent.trim()`), tab = () => ev(`window.currentActiveTab`);
    const view = async name => { await ev(`setActiveMainTab('calendar'); document.getElementById('cal-nav-today').click(); document.getElementById('btn-view-${name}').click(); (document.querySelector('.cal-timegrid-scroll-x') || {}).scrollLeft = 0; document.getElementById('finals-calendar-container').scrollIntoView({ block: 'start', behavior: 'instant' })`); await wait(500); };
    // A height at which a finger does not start on one's own event: that is dragged on purpose and does not turn the day. Where the event is depends on the weekday
    const free = async x => { const y = await ev(`[420, 380, 460, 340, 500, 540, 580, 620].find(y => { const e = document.elementFromPoint(${x}, y); return e && e.closest('#finals-calendar-grid') && !e.closest('.cal-timegrid-personal'); }) || 0`); assert(y, 'no free place to start a swipe at ' + x); return y; };
    // What the arrows give is what a swipe must give
    const byArrow = async (name, way) => { await view(name); await ev(`document.getElementById('cal-nav-${way}').click()`); const t = await title(); await view(name); return t; };
    const scroller = `document.querySelector('.cal-timegrid-scroll-x')`, left = () => ev(`Math.round(${scroller}.scrollLeft)`), hidden = () => ev(`${scroller}.scrollWidth - ${scroller}.clientWidth`);
    const windowOpen = () => ev(`[...document.querySelectorAll('.modal-overlay')].some(m => m.offsetWidth && getComputedStyle(m).visibility === 'visible')`);

    // 1. Phone: month and day. To the right is forward, as with the screens and the arrows
    for (const name of ['month', 'day']) {
        const next = await byArrow(name, 'next'), prev = await byArrow(name, 'prev'), start = await title();
        assert.strictEqual(new Set([next, prev, start]).size, 3);
        await swipe(120, await free(120), 160, 12); check(await title() === next && await tab() === 'calendar', `${name}: a swipe to the right gave ${await title()} on ${await tab()}, not ${next}`);
        await view(name); await swipe(280, await free(280), -160, 12); check(await title() === prev && await tab() === 'calendar', `${name}: a swipe to the left gave ${await title()} on ${await tab()}, not ${prev}`);
        await view(name); await swipe(200, 600, 20, -250); check(await title() === start && await tab() === 'calendar', `${name}: scrolling up and down turned the calendar`);
        await swipe(200, await free(200), 40); check(await title() === start, `${name}: a tiny movement turned the calendar`);
        check(!(await windowOpen()), `${name}: a swipe opened a window`); await picture(name);
    }
    // Quick swipes are not lost, and twelve of them are a year
    await view('month'); for (let i = 0; i < 12; i++) await swipe(120, 420, 160, 0, 3);
    check(await ev(`currentCalendarYear * 12 + currentCalendarMonth`) === now.getFullYear() * 12 + now.getMonth() + 12, 'twelve swipes are not twelve months: ' + await title());

    // 2. Phone: a week is wider than the screen, so it scrolls first
    for (const name of ['week', 'workweek']) {
        const next = await byArrow(name, 'next'), prev = await byArrow(name, 'prev'), start = await title(), most = await hidden(); check(most > 100, name + ' does not scroll on a phone: ' + most);
        await swipe(120, 500, 160); check(await title() === start && await left() < -50, `${name}: the first swipe did not scroll the days: ${await title()} ${await left()}`);
        await ev(`${scroller}.scrollLeft = -5000`); await wait(150); await swipe(120, 500, 160);
        check(await title() === next && await left() === 0, `${name}: after the last day comes ${await title()} at ${await left()}, not the first day of ${next}`);
        await swipe(280, 500, -160); check(await title() === start && Math.abs(-(await left()) - most) <= 1, `${name}: before the first day comes ${await title()} at ${await left()}, not the last day of ${start}`);
        await view(name); await swipe(280, 500, -160); check(await title() === prev, `${name}: a swipe to the left gave ${await title()}, not ${prev}`);
        await view(name); await swipe(200, 600, 15, -200); check(await title() === start && await ev(`${scroller}.scrollTop + document.getElementById('tasks-calendar-view-pane').scrollTop + document.getElementById('notion-tasks-workspace').scrollTop`) > 0, `${name}: scrolling up and down does not work`);
        check(!(await windowOpen()) && await tab() === 'calendar', `${name}: a swipe opened a window or left the calendar`); await picture(name);
    }

    // 3. An event of one's own is still dragged, and doesn't turn the day
    await view('day'); await ev(`document.querySelector('.cal-timegrid-personal[data-pe-id="e1"]').scrollIntoView({ block: 'center', behavior: 'instant' })`); await wait(200);
    const day = await title(), box = await ev(`(() => { const r = document.querySelector('.cal-timegrid-personal[data-pe-id="e1"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    // Only one try: a slow drag already moves the event, and a second one in the same place would find an empty hour and turn the day
    await swipe(box.x, box.y, 120, 10, 8, 1); check(await title() === day && await tab() === 'calendar', 'dragging an event turned the day');
    await ev(`document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'))`);

    // 4. Above the calendar a swipe does the same and never leaves the screen, also when a week is scrolled halfway. Rows that scroll sideways by themselves only scroll
    const top = find => ev(`(() => { const el = document.querySelector('#tasks-calendar-view-pane ${find}'); el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return r.top + r.height / 2; })()`);
    for (const name of ['month', 'week', 'day']) for (const find of ['.v331-schedule-subtabs', '#exam-gap-runway-card .runway-header', '#cal-paging-bar']) {
        const next = await byArrow(name, 'next'), prev = await byArrow(name, 'prev'); if (name === 'week') await ev(`${scroller}.scrollLeft = -200`);
        const y = await top(find); await wait(100); await swipe(120, y, 160); check(await title() === next && await tab() === 'calendar', `${name}: a swipe on ${find} gave ${await title()} on ${await tab()}, not ${next}`);
        await view(name); const y2 = await top(find); await wait(100); await swipe(280, y2, -160); check(await title() === prev && await tab() === 'calendar', `${name}: a swipe back on ${find} gave ${await title()} on ${await tab()}, not ${prev}`);
    }
    await view('month'); const same = await title(); await ev(`{ const row = document.getElementById('cal-view-mode-toggle'); row.style.cssText = 'flex-wrap: nowrap; overflow-x: auto'; const wide = document.createElement('i'); wide.id = 'wide'; wide.style.cssText = 'flex: 0 0 900px'; row.append(wide); } 0`);
    const rowY = await top('#cal-view-mode-toggle'); await wait(100); await swipe(120, rowY, 160); check(await title() === same && await tab() === 'calendar' && await ev(`Math.abs(document.getElementById('cal-view-mode-toggle').scrollLeft)`) > 50, 'a row that scrolls sideways turned the month or did not scroll');
    await ev(`document.getElementById('wide').remove(); document.getElementById('cal-view-mode-toggle').style.cssText = ''`);
    // The other screens still switch with a swipe
    await ev(`setActiveMainTab('settings')`); await wait(500); await swipe(280, 160, -160); check(await tab() === 'timetable', 'a swipe on another screen no longer switches screens: ' + await tab());

    // 5. The new month glides in from the side it comes from, unless less movement is asked for
    // Written down when a movement starts: on a busy computer it can be over before the next look at the screen
    await ev(`{ const start = Element.prototype.animate; Element.prototype.animate = function (frames, options) { const a = start.call(this, frames, options); if (this.id === 'finals-calendar-grid') (window.seen = window.seen || []).push(a); return a; }; } 0`);
    const glide = async (act, ms = 100) => { await ev('window.seen = []; 0'); await act(); await wait(ms); return ev(`[...new Set(seen.filter(a => a.id === 'screen-motion').map(a => a.effect.getKeyframes()[0].transform))].join()`); };
    await view('month'); const forward = await glide(() => swipe(120, 420, 160)), back = await glide(() => swipe(280, 420, -160));
    check(forward === 'translateX(-36px)' && back === 'translateX(36px)', `the months do not glide in from their side: ${forward} / ${back}`);
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const still = await glide(() => swipe(120, 420, 160)); check(still === '', 'something moved although less movement was asked for');

    // 6. Tablet: the week nearly fits, so one swipe is enough
    await size(876, 1185); const nextWeek = await byArrow('week', 'next'); const rest = await hidden();
    await swipe(300, await free(300), 200); check(await title() === nextWeek, `on a tablet a swipe (${rest} px of the week out of view) gave ${await title()}, not ${nextWeek}`); await picture('tablet');

    // 7. Computer: two fingers on the trackpad turn it once, however long they glide on, and scrolling down turns nothing
    await send('Emulation.setTouchEmulationEnabled', { enabled: false }); await size(1366, 768); const after = await byArrow('month', 'next'), before = await byArrow('month', 'prev'), here = await title();
    await wheel(600, 450, Array(14).fill([-30, 1])); check(await title() === after && await tab() === 'calendar', `trackpad: ${await title()} on ${await tab()}, not ${after}`);
    await view('month'); await wheel(600, 450, Array(14).fill([30, 1])); check(await title() === before, `trackpad the other way: ${await title()}, not ${before}`);
    await view('month'); await wheel(600, 450, Array(6).fill([4, 60])); check(await title() === here, 'scrolling down with the wheel turned the month');

    if (problems.length) { console.log('FAILED:\n' + problems.join('\n')); return stop(1); }
    console.log('PASS: sideways swipes turn the month, week and day, and nothing else changed'); stop(0);
})().catch(e => { console.log('FAILED: ' + (e.stack || e)); stop(1); });
