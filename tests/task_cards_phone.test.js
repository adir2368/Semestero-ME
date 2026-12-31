// On a phone: the task list is grouped by due date and fits the screen, a tap opens the details, and a long swipe marks a task as done or started, with undo. It never deletes. The course window must show every task's title.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-cards-'));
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
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 11100 + process.pid % 300;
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
    await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*', '*technion-sap-info-fetcher*'] }); /* the live catalogue adds exam tasks when it arrives */ await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))})`);
    await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
    for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
    assert(ready, 'The app did not start'); await wait(2500);
    const problems = [];

    // 1. Swipe a task sideways: a short swipe or a scroll changes nothing, a long one marks it and can be undone
    await ev(`setActiveMainTab('tasks')`); await wait(700);
    await ev(`window.pulses = []; navigator.vibrate = ms => { pulses.push(ms); return true; }; 0`);
    const tasks = () => ev(`JSON.stringify(Object.values(gameState.courses).flatMap(c => (c.tasks || []).map(t => c.code + ' ' + t.id + ' ' + t.status)).sort())`), before = await tasks();
    const status = id => ev(`gameState.courses['034035'].tasks.find(t => t.id === '${id}').status`);
    const swipe = async (id, dx, dy = 0, startX = 195 - dx / 2) => {
        await ev(`pulses.length = 0; document.querySelector('#notion-tasks-table-body tr[data-task-id="${id}"]').scrollIntoView({ block: 'center', behavior: 'instant' })`); await wait(100);
        const y = await ev(`(() => { const r = document.querySelector('#notion-tasks-table-body tr[data-task-id="${id}"]').getBoundingClientRect(); return r.top + r.height / 2; })()`);
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: startX, y }] });
        for (let i = 1; i <= 10; i++) { await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: startX + dx * i / 10, y: y + dy * i / 10 }] }); await wait(20); }
        await picture(`swipe-${id}-${dx}-${dy}`); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(500);
        if (await ev(`window.currentActiveTab`) !== 'tasks') { problems.push(`swiping ${dx} px also switched tabs`); await ev(`setActiveMainTab('tasks')`); await wait(500); }
        return ev(`pulses.slice()`);
    };
    const undo = async () => { await ev(`[...document.querySelectorAll('button')].filter(b => b.textContent.trim() === 'ביטול' && b.offsetParent).pop().click()`); await wait(400); };
    for (const [what, ...how] of [['a short swipe', 'c1', 60], ['a slanted scroll', 'c1', 110, 110], ['a swipe from the edge of the screen', 'c1', 200, 0, 10], ['swiping a finished exam', 'c5', 180]]) { await swipe(...how); if (await tasks() !== before) problems.push(`${what} changed the tasks`); }
    for (const [id, dx, want] of [['c1', 180, 'done'], ['c1', -180, 'in_progress'], ['c3', 180, 'not_started']]) {
        const pulses = await swipe(id, dx); if (await status(id) !== want) problems.push(`swiping ${id} by ${dx} px gave ${await status(id)}, not ${want}`);
        const growing = pulses.slice(0, pulses.indexOf(60)); // 60 is the first pulse at the far end
        if (growing.length < 3 || growing.some((p, i) => i && p <= growing[i - 1])) problems.push('the vibration does not grow with the swipe: ' + pulses);
        await undo(); if (await tasks() !== before) problems.push(`undo did not bring back ${id}`);
    }
    // At the far end it keeps buzzing until the finger goes back, lifts, or the list is redrawn under it
    const touch = (type, x, y) => send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    const pulsesIn = async ms => { await ev(`pulses.length = 0`); await wait(ms); return (await ev(`pulses.slice()`)).filter(Boolean).length; };
    for (const [what, end] of [['going back', (x, y) => touch('touchMove', x + 40, y)], ['letting go', () => touch('touchEnd')], ['a redrawn list', () => ev(`renderNotionTasksTable()`)]]) {
        const y = await ev(`(() => { const r = document.querySelector('tr[data-task-id="c1"]').getBoundingClientRect(); return r.top + r.height / 2; })()`);
        await touch('touchStart', 100, y); for (const x of [130, 170, 210, 250]) await touch('touchMove', x, y);
        const held = await pulsesIn(900); if (held < 6) problems.push(`holding a task at the far end gives only ${held} pulses`);
        await end(100, y); await wait(150); const after = await pulsesIn(500); if (after) problems.push(`it still vibrates after ${what}`);
        await touch('touchEnd'); await wait(400); if (await tasks() !== before) await undo();
        if (await tasks() !== before) problems.push(`${what} left the tasks changed`);
    }
    await ev(`localStorage.setItem('semestero_swipe_vibration', 'off')`); if ((await swipe('c1', 180)).filter(Boolean).length) problems.push('it vibrates although the setting is off'); await undo(); await ev(`localStorage.removeItem('semestero_swipe_vibration')`);

    // Marking a task as done without a swipe gives one light vibration. Removing the mark, or the setting off, gives none. A swipe adds none of its own.
    const felt = async action => { await ev(`pulses.length = 0; ${action}; 0`); await wait(150); return (await ev(`pulses.slice()`)).filter(Boolean).length; };
    const mark = to => `toggleTaskStatusInState('034035', 'c1', '${to}')`;
    for (const [what, action, want] of [['starting a task', mark('in_progress'), 0], ['marking a task as done', mark('done'), 1], ['removing the mark', mark('not_started'), 0],
        ['marking several tasks as done', `window.selectedTasksMap = new Map([['a', { courseCode: '034035', taskId: 'c1' }], ['b', { courseCode: '034035', taskId: 'c4' }]]); bulkSetTasksStatus('done')`, 1],
        ['removing several marks', `for (const id of ['c1', 'c4']) toggleTaskStatusInState('034035', id, 'not_started')`, 0], ['marking with the setting off', `localStorage.setItem('semestero_swipe_vibration', 'off'); ${mark('done')}`, 0]]) {
        const got = await felt(action); if (got !== want) problems.push(`${what} gives ${got} vibrations, not ${want}`);
    }
    await ev(`localStorage.removeItem('semestero_swipe_vibration'); ${mark('not_started')}; notifyStateChanged({ tab: 'tasks' }); 0`); await wait(300);
    await ev(`window.realDone = window.vibrateForDone; window.dones = 0; window.vibrateForDone = () => { dones++; }; 0`); await swipe('c1', 180);
    if (await ev(`dones`)) problems.push('a swipe to done vibrates a second time'); await undo(); await ev(`window.vibrateForDone = window.realDone; 0`);
    if (await tasks() !== before) problems.push('the vibration checks left the tasks changed');

    // Pulling the screen down from its top refreshes once. A short pull, a scroll from lower down, a swipe or a larger screen doesn't.
    await ev(`window.refreshes = 0; window.realRefresh = window.refreshTasks; window.refreshTasks = () => { refreshes++; }; 0`);
    const pull = async (dy, { scroll = 0, dx = 0 } = {}) => {
        await ev(`refreshes = 0; pulses.length = 0; document.getElementById('notion-tasks-workspace').style.maxHeight = '500px'; document.getElementById('notion-tasks-workspace').scrollTo({ top: ${scroll}, behavior: 'instant' })`); await wait(100);
        await touch('touchStart', 195, 260); for (let i = 1; i <= 10; i++) { await touch('touchMove', 195 + dx * i / 10, 260 + dy * i / 10); await wait(20); }
        await picture(`pull-${dy}-${scroll}-${dx}`); await touch('touchEnd'); await wait(400);
        if (await ev(`document.querySelector('.phone-pull-hint').offsetHeight`)) problems.push('the refresh hint stays open');
        const count = await ev(`refreshes`); await ev(`document.getElementById('notion-tasks-workspace').style.maxHeight = ''`); return count;
    };
    const pulled = () => ev(`pulses.filter(Boolean).length`);
    if (await pull(220) !== 1) problems.push('pulling the screen down does not refresh once');
    const all = await ev(`pulses.slice()`), rising = all.slice(0, all.indexOf(60)); // 60 is the first pulse at the far end
    if (!all.includes(60) || rising.length < 3 || rising.some((p, i) => i && p <= rising[i - 1])) problems.push('the vibration does not grow with the pull: ' + all);
    for (const [what, end] of [['pulling back', y => touch('touchMove', 195, y + 60)], ['letting go', () => touch('touchEnd')], ['a redrawn list', () => ev(`renderNotionTasksTable()`)]]) {
        const y = await ev(`(() => { document.getElementById('notion-tasks-workspace').scrollTop = 0; const r = document.querySelector('tr[data-task-id]').getBoundingClientRect(); return r.top + r.height / 2; })()`);
        await touch('touchStart', 195, y); for (const dy of [40, 90, 140, 190]) { await touch('touchMove', 195, y + dy); await wait(20); }
        const held = await pulsesIn(900); if (held < 6) problems.push(`holding the pull at its end gives only ${held} pulses`);
        await end(y); await wait(150); const after = await pulsesIn(500); if (after) problems.push(`the pull still vibrates after ${what}`);
        await touch('touchEnd'); await wait(300);
    }
    await ev(`localStorage.setItem('semestero_swipe_vibration', 'off')`); if (await pull(220) !== 1 || await pulled()) problems.push('with the setting off, pulling vibrates or does not refresh'); await ev(`localStorage.removeItem('semestero_swipe_vibration')`);
    if (await pull(70)) problems.push('a short pull refreshes');
    if (await pull(120, { scroll: 150 })) problems.push('scrolling back up refreshes');
    if (await pull(20, { dx: 60 })) problems.push('a sideways swipe refreshes');
    await size(768, 1024); if (await pull(220)) problems.push('pulling refreshes on a tablet'); await size(390, 844);
    if (await tasks() !== before) problems.push('pulling the screen changed the tasks');
    await ev(`window.refreshTasks = window.realRefresh; 0`);

    // 2. Phones, upright and sideways, hide the link buttons and the due date in the list. Larger screens keep them, and the side panel always has them.
    const shown = selector => ev(`[...document.querySelectorAll('${selector}')].some(e => e.getClientRects().length)`);
    for (const [width, height, phone] of [[390, 844, true], [844, 390, true], [768, 1024, false], [1366, 768, false]]) {
        await size(width, height); await picture('list-' + width);
        if (!(await shown('#notion-tasks-table-body .notion-title-editable'))) problems.push(`${width} px: the task list is not shown`);
        for (const part of ['.notion-title-actions', '.notion-th-date-cell', '.notion-table-date-cell']) if (await shown('#tasks-table-view-pane ' + part) === phone) problems.push(`${width} px: ${part} is ${phone ? 'shown' : 'missing'}`);
    }
    // The rows fit a phone, are grouped by due date, and open the details with a tap. Larger screens show none of this.
    for (const [width, height, phone] of [[344, 882, true], [390, 844, true], [1366, 768, false]]) {
        await size(width, height);
        for (const part of ['.phone-group-row', '.phone-due-cell', '#btn-tasks-more', '#tasks-table-view-pane .phone-only']) if (await shown(part) !== phone) problems.push(`${width} px: ${part} is ${phone ? 'missing' : 'shown'}`);
        if (phone && await ev(`[...document.querySelectorAll('#notion-tasks-table-body tr[data-task-id]')].some(r => { const b = r.getBoundingClientRect(); return b.left < 0 || b.right > innerWidth || r.scrollWidth > r.clientWidth + 1; })`)) problems.push(`${width} px: a task is wider than the screen`);
    }
    const groups = await ev(`[...document.querySelectorAll('.phone-group-row h3')].map(h => h.firstChild.textContent.trim()).join()`); if (!/^(באיחור|בהמשך|השבוע הקרוב|היום),הושלמו$/.test(groups)) problems.push('the groups are ' + groups);
    await size(390, 844); await ev(`document.querySelector('tr[data-task-id="c1"] .phone-due-cell').click()`); await wait(400);
    if (!(await shown('#task-side-peek.active #peek-status-buttons'))) problems.push('tapping a task does not open its details');
    await ev(`document.querySelector('#peek-status-buttons [data-status="in_progress"]').click()`); await wait(300); if (await status('c1') !== 'in_progress') problems.push('the status buttons in the details do nothing');
    await ev(`document.querySelector('#peek-status-buttons [data-status="not_started"]').click(); closeTaskSidePeek()`); await wait(300);
    // What replaced the buttons removed in v3.5.14, and the buttons that stay. On phones most of them are in the "more" menu.
    for (const [width, height] of [[1366, 768], [390, 844]]) {
        await size(width, height);
        const inMenu = ['btn-open-moodle-sync-modal', 'btn-sync-tasks-ics', 'btn-refresh-tasks'], phone = width < 600; if (phone) await ev(`document.getElementById('btn-tasks-more').click()`);
        for (const part of [...inMenu.map(id => phone ? `[data-runs="${id}"]` : '#' + id), '#btn-add-custom-task', '#btn-toggle-task-filters']) if (!(await shown(part))) problems.push(`${width} px: ${part} is missing`);
        for (const [tab, part] of [['study', '#study-workspace [onclick*="openGlobalSearch"]'], ['timetable', '[data-sched-sub="attendance"]'], ['settings', '#btn-open-miluim-advisor']]) { await ev(`setActiveMainTab('${tab}')`); await wait(600); if (!(await shown(part))) problems.push(`${width} px: ${part} is missing in ${tab}`); }
        await ev(`setActiveMainTab('tasks')`); await wait(400);
    }
    // The advisor's button shows only reserve duty tasks, and the type filter brings the others back
    const titles = () => ev(`[...document.querySelectorAll('#notion-tasks-table-body .notion-title-editable')].map(e => e.innerText).join()`);
    await ev(`document.getElementById('btn-open-miluim-advisor').click(); document.getElementById('btn-filter-miluim-tasks-from-advisor').click()`); await wait(500);
    if (await titles()) problems.push('the reserve duty filter shows: ' + await titles());
    await ev(`document.getElementById('filter-opt-type-hw').click()`);
    if (!(await titles()).includes('גיליון 7')) problems.push('the type filter cannot bring homework back');
    await ev(`resetAllNotionFilters()`); await wait(300);

    await ev(`document.querySelector('#notion-tasks-table-body .notion-status-pill').click()`); await ev(`document.getElementById('notion-dropdown-edit-action').click()`); await wait(500); await picture('side-panel');
    for (const part of ['date', 'moodle-link', 'pangea-link', 'drive-link']) if (!(await shown('#peek-property-' + part))) problems.push(`the side panel has no ${part}`);
    await ev(`closeTaskSidePeek()`); await wait(300);

    // 3. Task titles in the course window
    for (const [width, height] of [[344, 882], [390, 844], [768, 1024], [1366, 768]]) {
        await size(width, height); await ev(`openCourseDetails('034035')`); await wait(400);
        await ev(`[...document.querySelectorAll('#course-modal button')].filter(b => b.offsetParent && b.textContent.includes('פתח הכל')).forEach(b => b.click()); document.querySelector('#modal-questline-container .quest-row').scrollIntoView({ block: 'center' })`); await wait(300); await picture('course-' + width);
        const bad = await ev(`[...document.querySelectorAll('#modal-questline-container .quest-row')].flatMap(row => {
            const out = [], title = row.querySelector('.quest-title'), t = title.getBoundingClientRect(), r = row.getBoundingClientRect(), icon = row.querySelector('.quest-icon').getBoundingClientRect(), name = title.textContent;
            if (t.width < 20 || title.scrollWidth > title.clientWidth + 1 && getComputedStyle(title).overflow === 'hidden') out.push(name + ': title is cut (' + Math.round(t.width) + ' px)');
            for (const el of row.querySelectorAll('label, input, select, button')) { const b = el.getBoundingClientRect(); if (!b.width) continue;
                for (const [what, o] of [['icon', icon], ['title', t]]) if (b.left < o.right - 1 && b.right > o.left + 1 && b.top < o.bottom - 1 && b.bottom > o.top + 1) out.push(name + ': ' + what + ' covers ' + (el.className || el.tagName));
                if (b.left < r.left - 1 || b.right > r.right + 1) out.push(name + ': ' + (el.className || el.tagName) + ' sticks out'); }
            return out; })`);
        const count = await ev(`document.querySelectorAll('#modal-questline-container .quest-row').length`); if (count < 4 || !(await ev(`!!document.querySelector('#modal-questline-container .quest-row').offsetWidth`))) problems.push(`${width} px: the tasks are not shown`);
        bad.forEach(b => problems.push(`${width} px: ${b}`));
    }
    problems.forEach(p => console.log('✗', p)); console.log(problems.length ? `${problems.length} problems` : 'All checks passed'); await stop(problems.length ? 1 : 0);
})().catch(async e => { console.error(e); await stop(1); });
