// The choice in Settings to show the month in the calendar from left to right: its days, arrows, swipes and movements follow it. The week, the day, the timetable, the text and the other screens do not, and it is off at first.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-cal-ltr-'));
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
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 11900 + process.pid % 300;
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
    const scroller = `document.querySelector('#finals-calendar-grid .cal-timegrid-scroll-x')`, left = () => ev(`Math.round(${scroller}.scrollLeft)`);
    // Where the days are on the screen, from left to right
    const order = (find, name) => ev(`[...document.querySelectorAll('${find}')].filter(e => e.offsetWidth).map(e => [e.getBoundingClientRect().left, ${name}]).sort((a, b) => a[0] - b[0]).map(p => p[1]).join()`);
    const x = find => ev(`(() => { const r = document.querySelector('${find}').getBoundingClientRect(); return r.left + r.width / 2; })()`);
    const turn = on => ev(`{ setActiveMainTab('settings'); openSettingsGroup('display'); const box = document.getElementById('setting-calendar-ltr'); if (box.checked !== ${on}) box.click(); } 0`);
    const descending = '4,3,2,1,0';

    // 1. Off unless turned on, and turned off again everything is as before. Only the month follows it
    const arrows = async () => await x('#cal-nav-prev') < await x('#cal-nav-next');
    const look = async on => {
        const say = on ? 'turned on' : 'turned off'; await size(876, 1185);
        await view('month'); const first = await order('#finals-calendar-grid .cal-day-cell:not(.other-month):nth-child(n+15):nth-child(-n+21)', `Number(e.dataset.date.slice(8))`), numbers = first.split(',').map(Number);
        check(numbers.length === 7 && numbers.every((n, i) => !i || n === numbers[i - 1] + (on ? 1 : -1)), `calendar month, ${say}: ${first}`);
        check(await arrows() === on, `month, ${say}: the arrows are on the wrong side`);
        check(await ev(`getComputedStyle(document.querySelector('#finals-calendar-grid .cal-day-cell')).direction`) === 'rtl', `${say}: the text inside a day turned too`); await picture('month-' + on);
        for (const name of ['week', 'workweek', 'day']) {
            await view(name); const days = await order('#finals-calendar-grid .cal-timegrid-col', `e.dataset.dayCol`);
            if (name !== 'day') check(days === (name === 'week' ? '6,5,' : '') + descending, `calendar ${name}, ${say}: ${days}`);
            check(await x('#finals-calendar-grid .cal-timegrid-axis') > await x('#finals-calendar-grid .cal-timegrid-col'), `${name}, ${say}: the hours are on the wrong side`);
            check(!(await arrows()), `${name}, ${say}: the arrows turned too`); await picture(name + '-' + on);
        }
        await ev(`setActiveMainTab('timetable'); document.querySelector('#timetable-day-selector [data-day="all"]').click()`); await wait(400);
        const table = await order('#timetable-grid-container .cal-timegrid-col:not(.is-hidden-day-col)', `e.dataset.dayCol`); check(table === descending, `timetable, ${say}: ${table}`);
        check(await x('#timetable-day-selector [data-day="0"]') > await x('#timetable-day-selector [data-day="4"]'), `the days above the timetable, ${say}, turned too`);
        // From the timetable straight back to a month that was open
        await view('month'); await ev(`setActiveMainTab('timetable')`); await wait(300); await ev(`setActiveMainTab('calendar')`); await wait(300); check(await arrows() === on, `back from the timetable, ${say}: the arrows are on the wrong side`);
    };
    check(await ev(`document.getElementById('setting-calendar-ltr').checked`) === false, 'the setting is on for a new student');
    await look(false); await turn(true); await look(true); await view('week'); await turn(true);
    check(await ev(`document.getElementById('setting-calendar-ltr').checked`), 'the setting looks off while the week is open');

    // 2. The choice is saved and is there after a restart
    await wait(1500); await send('Page.navigate', { url: site + '/index.html?again' }); await wait(1000); ready = false;
    for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
    await wait(2500); check(await ev(`gameState.calendarLeftToRight === true && document.getElementById('setting-calendar-ltr').checked && document.body.classList.contains('calendar-ltr')`), 'the choice is lost after a restart');
    await ev(`{ let at = 0; document.addEventListener('touchstart', () => { at = Date.now(); }, true); document.addEventListener('touchend', () => { window.swipeMs = Date.now() - at; }, true);
        const start = Element.prototype.animate; Element.prototype.animate = function (frames, options) { const a = start.call(this, frames, options); (window.seen = window.seen || []).push([this.id || this.className, a]); return a; }; } 0`);

    // 3. Arrows, swipes and movements of the month: forward is to the left with the finger, and what is next comes in from the right
    await size(390, 844);
    for (const name of ['month', 'day']) {
        const way = name === 'month' ? 1 : -1; // the day keeps today's direction
        await view(name); const start = await title(); await ev(`document.getElementById('cal-nav-next').click()`); const next = await title(); await view(name); await ev(`document.getElementById('cal-nav-prev').click()`); const prev = await title(); await view(name);
        await ev('seen = []; 0'); await swipe(200 + 80 * way, await free(200 + 80 * way), -160 * way, 12); check(await title() === next && next !== start, `${name}: a swipe forward gave ${await title()}, not ${next}`);
        const from = await ev(`(seen.filter(s => s[0] === 'finals-calendar-grid').map(s => s[1].effect.getKeyframes()[0].transform))[0]`); check(from === `translateX(${36 * way}px)`, `${name}: the next one came in from the wrong side: ${from}`);
        await view(name); await swipe(200 - 80 * way, await free(200 - 80 * way), 160 * way, 12); check(await title() === prev, `${name}: a swipe back gave ${await title()}, not ${prev}`); await picture(name + '-ltr');
    }
    // A week wider than the screen scrolls first and then turns, as it does without the choice
    await view('week'); const week = await title(); await swipe(120, 500, 160); check(await title() === week && await left() < -50, `the first swipe did not scroll the week: ${await title()} ${await left()}`);
    await ev(`${scroller}.scrollLeft = -5000`); await wait(150); await swipe(120, 500, 160); check(await title() !== week && await left() === 0, `after the last day comes ${await title()} at ${await left()}`);
    // The screens themselves keep their order
    await ev(`setActiveMainTab('settings')`); await wait(500); await swipe(280, 160, -160); check(await tab() === 'timetable', 'a swipe on another screen turned around too: ' + await tab());
    await turn(false); await look(false);

    if (problems.length) { console.log('FAILED:\n' + problems.join('\n')); return stop(1); }
    console.log('PASS: only the month runs from left to right when chosen, with its arrows, swipes and movements'); stop(0);
})().catch(e => { console.log('FAILED: ' + (e.stack || e)); stop(1); });
