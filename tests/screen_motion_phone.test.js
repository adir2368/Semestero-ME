// Real taps on a phone: a screen glides in from the side you go to and its cards arrive one by one, a course or task window grows out of the tapped card and returns to it, task rows glide to their new places, a finished task gets its check mark first, the days of the timetable slide, a settings group unfolds and a passed course lights up the map. Taps are never held up, and nothing moves when the device asks for less movement.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-motion-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));
const task = (id, title, extra) => ({ id, title, type: 'hw', source: 'manual', status: 'not_started', completed: false, dueDate: '2027-01-10', xp: 50, ...extra });
Object.assign(state.courses['034035'], { status: 'active', tasks: [task('c1', 'גיליון 7'), task('c2', 'HW 8 - Normal Stresses under Bending', { status: 'submitted', completed: true }),
    task('c3', 'הגשה 4 - חוק ראשון למערכות פתוחות ומחזורי קירור (עד לתאריך 4/1)', { status: 'done', completed: true, grade: 95 }), task('c4', 'מועד א', { type: 'exam' }), task('c5', 'מועד ב', { type: 'exam', status: 'done', completed: true, grade: 80 })] });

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
    const picture = async name => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };

    await size(390, 844); await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*', '*technion-sap-info-fetcher*'] }); /* the live catalogue adds exam tasks when it arrives */ await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))})`);
    await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
    for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
    assert(ready, 'The app did not start'); await wait(2500);
    const problems = [], check = (ok, text) => { if (!ok) problems.push(text); };
    // What moves is read frame by frame inside the page: [ms, left, top, opacity] of the element, and its clip
    await ev(`window.watchBox = (find, ms = 700) => { window.frames = []; const t = performance.now(); const f = () => { const el = document.querySelector(find), r = el && el.getBoundingClientRect(); if (r) frames.push({ at: performance.now() - t, left: r.left, top: r.top, width: r.width, clip: getComputedStyle(el).clipPath, seen: getComputedStyle(el).visibility === 'visible', moving: el.getAnimations().some(a => a.id === 'screen-motion') }); if (performance.now() - t < ms) requestAnimationFrame(f); }; f(); }; 0`);
    const at = async find => ev(`(() => { const r = document.querySelector(${JSON.stringify(find)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top }; })()`);
    const tap = async (x, y) => { await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); };
    const press = async find => { const p = await at(find); await tap(p.x, p.y); };
    const watch = async (find, act, ms = 700) => { await ev(`watchBox(${JSON.stringify(find)}, ${ms})`); await act(); await wait(ms + 150); return (await ev(`frames`)).filter(f => f.width); };
    const until = async e => { for (let i = 0; i < 40; i++) { if (await ev(e)) return true; await wait(50); } return false; };
    const left = () => ev(`document.querySelectorAll('.is-returning, .from-card:not(.active)').length + document.getAnimations().filter(a => a.id === 'screen-motion').length`);

    // 1. Screens: each from its own side, and they stop in place
    for (const [tab, space, side] of [['planner', 'planner-workspace', -1], ['tasks', 'notion-tasks-workspace', -1], ['timetable', 'timetable-workspace', -1], ['study', 'study-workspace', -1], ['settings', 'settings-workspace', -1], ['tasks', 'notion-tasks-workspace', 1], ['curriculum', 'curriculum-tree-workspace', 1]]) {
        const moved = (await watch('#' + space, () => press('#tab-' + tab), 900)).filter(f => f.moving), rest = await ev(`document.getElementById('${space}').getBoundingClientRect().left`);
        check(moved.length > 1 && moved.some(f => (f.left - rest) * side > 2) && moved.every(f => (f.left - rest) * side > -0.5 && Math.abs(f.left - rest) <= 37), `${tab} did not glide in from the ${side < 0 ? 'left' : 'right'}: ${JSON.stringify(moved.map(f => Math.round(f.left - rest)))}`);
    }
    for (const tab of ['planner', 'settings', 'curriculum', 'tasks']) { await press('#tab-' + tab); await wait(60); } await wait(900);
    check(await ev(`window.currentActiveTab === 'tasks' && [...document.querySelectorAll('.hud-workspace')].filter(w => w.offsetParent).map(w => w.id).join() === 'notion-tasks-workspace'`), 'quick taps did not end on the last tab');

    // 2. A task window grows out of its row and returns to it, and the list already takes taps meanwhile
    const row = id => `#notion-tasks-table-body tr[data-task-id="${id}"]`, title = id => row(id) + ' .notion-title-editable';
    await ev(`document.querySelector('${row('c1')}').scrollIntoView({ block: 'center', behavior: 'instant' })`); await wait(200);
    const card = await at(row('c1')), grow = (await watch('#task-side-peek', () => press(title('c1')))).filter(f => f.moving); await picture('task-open');
    check(await ev(`document.getElementById('task-side-peek').classList.contains('active')`), 'the task window did not open');
    check(grow.length > 3 && Math.abs(grow[0].top - card.top) < 60 && /inset/.test(grow[0].clip), 'the task window did not start at its row: ' + JSON.stringify([card.top, grow[0]]));
    const closing = await watch('#task-side-peek', () => press('#task-side-peek .peek-close-btn')), back = closing.filter(f => f.moving), last = back[back.length - 1];
    check(!closing.some(f => f.at > last.at && f.seen), 'the task window left twice');
    check(back.length > 2 && Math.abs(last.top - card.top) < 60, 'the task window did not return to its row: ' + JSON.stringify([card.top, last]));
    check(await left() === 0, 'something of the movement was left behind after the task window');
    await press(title('c1')); await until(`document.getElementById('task-side-peek').classList.contains('active')`); await wait(500);
    await press('#task-side-peek .peek-close-btn'); await until(`document.getElementById('task-side-peek').classList.contains('is-returning')`); await press('#tab-planner');
    check(await until(`window.currentActiveTab === 'planner'`), 'a tap while the window was closing was lost'); await wait(700);

    // 3. A course window, from the map
    await press('#tab-curriculum'); await wait(1200);
    const code = await ev(`(() => { const n = [...document.querySelectorAll('.fc-node-group')].find(n => { const r = n.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.left > 0 && r.right < innerWidth && r.top > 200 && hit && n.contains(hit); }); return n && n.dataset.code; })()`);
    const node = `.fc-node-group[data-code="${code}"]`; check(!!code, 'no course to tap on the map');
    await press(node); await wait(700); const place = await at(node); // the first tap marks the course
    const open = (await watch('#course-modal .modal-content', () => press(node), 900)).filter(f => f.moving); await picture('course-open');
    check(await ev(`document.getElementById('course-modal').classList.contains('active')`), 'the course window did not open');
    check(open.length > 3 && Math.abs(open[0].top - place.top) < 60, 'the course window did not start at its card: ' + JSON.stringify([place.top, open[0]]));
    await ev(`document.getElementById('course-modal-close').click()`);
    check(await until(`document.getElementById('course-modal').classList.contains('is-returning')`), 'the course window did not return to its card');
    check(!(await ev(`MobileBackNavigationManager.isElementVisible(document.getElementById('course-modal'))`)), 'the back button still sees the closed window');
    await wait(500); check(await ev(`getComputedStyle(document.getElementById('course-modal')).display`) === 'none' && await left() === 0, 'the closed course window is still there');
    await ev(`openCourseDetails('${code}')`); await wait(100); check(!(await ev(`document.getElementById('course-modal').classList.contains('from-card')`)), 'a window that was not opened from a card came out of one');
    await ev(`document.getElementById('course-modal-close').click()`); check(await ev(`getComputedStyle(document.getElementById('course-modal')).display`) === 'none', 'that window did not close at once');

    // 4. Rows that change places glide there
    await press('#tab-tasks'); await wait(900); await ev(`document.querySelector('${row('c1')}').scrollIntoView({ block: 'center', behavior: 'instant' })`); await wait(200);
    const old = (await at(row('c1'))).top, slide = await watch(row('c1'), () => ev(`gameState.courses['034035'].tasks.find(t => t.id === 'c1').dueDate = '2027-03-30'; renderNotionTasksTable(); 0`)), end = slide[slide.length - 1].top;
    const between = slide.filter(f => Math.abs(f.top - old) > 3 && Math.abs(f.top - end) > 3);
    check(Math.abs(end - old) > 30 && between.length > 2, 'the row jumped instead of gliding: ' + JSON.stringify([old, end, between.length])); check(await left() === 0, 'something of the movement was left behind after sorting');

    // 5. A finished task stays for a moment, with sparks around its circle, and then goes. The same through a second drawing of the list
    const marked = `gameState.courses['034035'].tasks.find(t => t.id === 'c1')`; await ev(`${marked}.dueDate = '2026-12-31'; renderNotionTasksTable(); 0`); await wait(600);
    await press('#tab-tasks'); await wait(900); const stood = (await at(row('c1'))).top;
    const went = await watch(row('c1'), () => ev(`toggleTaskStatusInState('034035', 'c1', 'done'); renderNotionTasksTable(); window.sparks = document.querySelectorAll('.motion-spark').length; setTimeout(() => { sparks = Math.max(sparks, document.querySelectorAll('.motion-spark').length); renderNotionTasksTable(); }, 100); 0`), 1100);
    check(await ev(`sparks`) === 10, 'no sparks around the finished task: ' + await ev(`sparks`));
    const early = went.filter(f => f.at < 220), later = went[went.length - 1].top; check(early.length && early.every(f => Math.abs(f.top - stood) < 3) && Math.abs(later - stood) > 30, 'the finished task did not wait for its check mark: ' + JSON.stringify([stood, early.map(f => Math.round(f.top)), later]));
    check(await left() === 0 && await ev(`document.querySelectorAll('.motion-spark').length`) === 0, 'sparks were left behind');

    // 6. Cards arrive after each other
    await ev(`window.waves = []; const real = Element.prototype.animate; Element.prototype.animate = function (f, o) { if (this.matches && this.matches('.settings-group')) waves.push(o.delay); return real.call(this, f, o); }; 0`);
    await press('#tab-settings'); await wait(1100); const waves = await ev(`waves`); check(waves.length > 4 && waves.every((d, i) => !i || d > waves[i - 1]) && await left() === 0, 'the settings groups did not arrive one by one: ' + waves);

    // 7. A settings group unfolds: open at once for the app, while the group below it still moves
    const below = await watch('#settings-group-alerts', () => press('#settings-group-studies > summary')), tops = [...new Set(below.map(f => Math.round(f.top)))];
    check(await ev(`document.getElementById('settings-group-studies').open`) && tops.length > 4 && tops.every((t, i) => !i || t >= tops[i - 1]), 'the settings group did not unfold: ' + tops);
    const up = [...new Set((await watch('#settings-group-alerts', () => press('#settings-group-studies > summary'))).map(f => Math.round(f.top)))]; check(up.length > 4 && up[up.length - 1] === tops[0], 'the settings group did not fold back: ' + up);

    // 8. The days of the timetable slide, and only one day is left
    await press('#tab-timetable'); await wait(1300); await ev(`document.querySelector('#timetable-day-selector [data-day="1"]').click()`); await wait(700);
    const dayCol = '#timetable-grid-container .cal-timegrid-col:not(.is-leaving):not(.is-hidden-day-col)', hours = (await at('#timetable-grid-container .cal-timegrid-axis')).x;
    for (const [to, side] of [[3, -1], [0, 1]]) {
        const slid = await watch(dayCol, () => press(`#timetable-day-selector [data-day="${to}"]`)), home = slid[slid.length - 1].left, moving = slid.filter(f => f.moving);
        check(moving.length > 3 && moving.some(f => (f.left - home) * side > 20) && moving.every(f => (f.left - home) * side > -1), `day ${to} did not slide in from the ${side < 0 ? 'left' : 'right'}: ` + JSON.stringify(moving.map(f => Math.round(f.left - home))));
    }
    const axis = await watch('#timetable-grid-container .cal-timegrid-axis', () => press('#timetable-day-selector [data-day="3"]')); check(axis.every(f => Math.abs(f.left - axis[0].left) < 1), 'the hours moved with the day: ' + [...new Set(axis.map(f => Math.round(f.left)))]);
    for (const to of [1, 2, 4]) { await press(`#timetable-day-selector [data-day="${to}"]`); await wait(50); } await wait(700);
    check(await ev(`document.querySelectorAll('#timetable-grid-container .is-leaving').length === 0 && document.querySelector('${dayCol}').dataset.dayCol === '4'`) && (await at('#timetable-grid-container .cal-timegrid-axis')).x === hours, 'quick taps on the days left something behind');

    // 9. A course that is passed in its window lights up the map once the window is closed
    await press('#tab-curriculum'); await wait(1300);
    const next = await ev(`(() => { const from = [...document.querySelectorAll('.fc-node-group.active')].find(n => document.querySelector('.fc-beam[data-from="' + n.dataset.code + '"]')); if (!from) return ''; from.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); return from.dataset.code; })()`); check(!!next, 'no course with a following one');
    await ev(`window.lights = 0; new MutationObserver(m => m.forEach(r => r.addedNodes.forEach(n => { if (n.classList && n.classList.contains('fc-light')) lights++; }))).observe(document.getElementById('flowchart-nodes'), { childList: true }); openCourseDetails('${next}'); 0`); await wait(500);
    await press('#course-modal .modal-close'); await ev(`openCourseDetails('${next}'); 0`); await wait(300);
    await ev(`gameState.courses['${next}'].status = 'mastered'; gameState.courses['${next}'].grade = 90; renderFlowchartTree(); window.counted = []; const level = document.getElementById('char-level'); level.textContent = '30.0% הושלמו'; ScreenMotion.percent(level, 20); ScreenMotion.percent(level, 30); new MutationObserver(() => counted.push(parseFloat(level.textContent))).observe(level, { childList: true, characterData: true, subtree: true }); 0`); await wait(500);
    check(await ev(`lights`) === 0, 'the map lit up behind the window'); await press('#course-modal .modal-close');
    check(await until(`lights >= 4`), 'the passed course did not light up the map: ' + await ev(`lights`)); await wait(100); await picture('passed'); await wait(1800);
    check(await ev(`document.querySelectorAll('.fc-light').length`) === 0, 'the lights stayed on');
    const counted = await ev(`counted`); check(counted.length > 4 && counted[0] < 22 && counted[counted.length - 1] === 30 && counted.every((v, i) => !i || v >= counted[i - 1]), 'the percentage did not count up: ' + counted);

    // 10. Nothing moves for those who ask for less movement
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const still = [...await watch('#planner-workspace', () => press('#tab-planner')), ...await watch('#notion-tasks-workspace', () => press('#tab-tasks')), ...await watch('#task-side-peek', () => press(title('c1')))];
    check(!still.some(f => f.moving) && await ev(`document.getElementById('task-side-peek').classList.contains('active')`), 'something moved although less movement was asked for');

    await ev(`closeTaskSidePeek()`); await press('#tab-timetable'); await wait(700); await press('#timetable-day-selector [data-day="2"]'); await press('#tab-settings'); await wait(300); await press('#settings-group-studies > summary');
    check(await ev(`!document.querySelector('.is-leaving, .unfolds') && document.getElementById('settings-group-studies').open`) && await left() === 0, 'a day or a settings group moved although less movement was asked for');

    if (problems.length) { console.log('FAILED:\n' + problems.join('\n')); return stop(1); }
    console.log('PASS: screens, windows and task rows move, and no tap waits for them'); stop(0);
})().catch(e => { console.log('FAILED: ' + (e.stack || e)); stop(1); });
