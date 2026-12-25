// Presses the real delete buttons in Chrome with a finger, a mouse and the keyboard.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms)), shots = process.argv[2];
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
const browsers = []; let failed = 0; const stop = code => { browsers.forEach(b => b.kill()); process.exit(code); };
(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => fs.readFile(path.join(ROOT, decodeURIComponent(q.url.split('?')[0])), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(q.url.split('?')[0])] || 'application/octet-stream' }); s.end(e ? '' : b); }));
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    // One device after the other: three browsers at once, next to the other tests, can bring the release machine to a standstill
    const onDevice = async (number, width, height, touch, tests) => {
    const port = (+process.env.TEST_PORT || 10300 + process.pid % 300 * 3) + number, browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'sem-hold-')), '--no-first-run', 'about:blank'], { stdio: 'ignore' }); browsers.push(browser);
    let page; for (let i = 0; i < 200 && !page; i++) { await wait(300); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); } catch {} }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0, popups = 0; const pending = {};
    const send = (method, params = {}) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) pending[d.id](d.result || d.error); else if (d.method === 'Page.javascriptDialogOpening') { popups++; send('Page.handleJavaScriptDialog', { accept: false }); } };
    const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'error in page'); return r.result.value; };
    const shot = async n => { if (shots) fs.writeFileSync(path.join(shots, n + '.png'), Buffer.from((await send('Page.captureScreenshot')).data, 'base64')); };
    const at = sel => ev(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return null; b.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y); return { x, y, free: !!hit && (hit === b || b.contains(hit)) }; })()`);
    // Waits until the button has stopped moving and nothing covers it
    const spot = async sel => { let last, p; for (let i = 0; i < 100; i++) { await wait(200); p = await at(sel); if (p && p.free && last && Math.abs(p.x - last.x) + Math.abs(p.y - last.y) < 1) return p; last = p; } assert.fail(`${sel} can't be pressed: ${JSON.stringify(p)}`); };
    // During a hold the test plays the page's frames itself, so the length of the hold does not depend on the speed of the computer
    const reported = async (types, seen) => { for (let i = 0; i < 300 && !await ev(`window.pointerLog.slice(${seen}).some(t => ${JSON.stringify(types)}.includes(t))`); i++) await wait(100); };
    const hold = async (ms, down, slide, up, during) => {
        const seen = await ev(`pauseFrames(), window.pointerLog.length`);
        try {
            await down(); await reported(['pointerdown'], seen);
            if (slide) { await slide(); await reported(['pointermove', 'pointercancel'], seen + 1); }
            await ev(`playFrames(800)`); if (during) await during(); await ev(`playFrames(${ms - 800})`);
        } finally { await ev(`resumeFrames()`); await up(); }
    };
    // The frames stand still until the page has the release, so a slow computer can't turn a tap into a hold. The time that then passes must not delete either
    const tap = async (down, up) => { const seen = await ev(`pauseFrames(), window.pointerLog.length`); try { await Promise.all([down(), up()]); await reported(['click'], seen); await ev(`playFrames(1100)`); } finally { await ev(`resumeFrames()`); } };
    const finger = async (sel, ms, during, slideTo) => { const p = await spot(sel), touch = (type, y) => send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: p.x, y }] }), down = () => touch('touchStart', p.y), up = () => touch('touchEnd'); if (ms < 100) await tap(down, up); else await hold(ms, down, slideTo && (() => touch('touchMove', p.y + slideTo)), up, during); await wait(400); };
    const mouse = async (sel, ms, moveAway) => { const p = await spot(sel), o = { button: 'left', clickCount: 1 }, ev2 = (type, x, y, extra) => send('Input.dispatchMouseEvent', { type, x, y, ...extra }), dx = moveAway ? 200 : 0, dy = moveAway ? 150 : 0; await ev2('mouseMoved', p.x, p.y); const down = () => ev2('mousePressed', p.x, p.y, o), up = () => ev2('mouseReleased', p.x + dx, p.y + dy, o); if (ms < 100) await tap(down, up); else await hold(ms, down, moveAway && (() => ev2('mouseMoved', p.x + dx, p.y + dy, { button: 'left', buttons: 1 })), up); await wait(400); };
    const key = async (k, code) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: code, ...(k === 'Enter' ? { text: '\r' } : {}) }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code }); await wait(250); };
    const setup = () => ev(`(() => { document.getElementById('semestero-nonblocking-dialog')?.remove(); document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active')); document.querySelectorAll('.ast-toast').forEach(t => t.remove()); window.shownToasts = []; window.keepToasts = false; closeTaskSidePeek();
        gameState.removedCourses = []; gameState.deletedTaskIds = []; gameState.deletedTaskTimestamps = {}; gameState.dismissedTaskRegistry = {}; const task = i => ({ id: 'hold' + i, title: 'משימה ' + i, type: 'hw', xp: 10, completed: false, status: 'not_started', dueDate: '2027-01-0' + i });
        gameState.courses.HOLD = { code: 'HOLD', name: 'קורס בדיקה', semester: 1, credits: 3, status: 'active', prereqs: [], tasks: [1, 2, 3].map(task) }; window.selectedTasksMap?.clear(); window.UiMotionPromptsSuite && (UiMotionPromptsSuite.getReducedMotion = () => true); })()`);
    const tasks = () => ev(`(gameState.courses.HOLD?.tasks || []).map(t => t.id).join()`), dialog = () => ev(`!!document.getElementById('semestero-nonblocking-dialog')`), hint = () => ev(`window.shownToasts.some(t => /החזק את הכפתור/.test(t))`), keepToasts = () => ev(`window.keepToasts = true`);
    const select = () => ev(`(() => { switchWorkspaceForTest(); window.selectedTasksMap.set('HOLD:::hold1', { courseCode: 'HOLD', taskId: 'hold1' }); window.selectedTasksMap.set('HOLD:::hold2', { courseCode: 'HOLD', taskId: 'hold2' }); updateTasksBulkToolbar(); })()`);
    // Messages leave after a few seconds, which can be before a slow computer looks. So the page notes every message, and keepToasts holds them as a mouse over them does
    const load = async (width, height, touch) => { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: touch ? 2 : 1, mobile: touch }); await send('Emulation.setTouchEmulationEnabled', { enabled: touch }); await send('Emulation.setUserAgentOverride', { userAgent: touch ? 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36' : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36' });
        await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/index.html?w=${width}` }); await wait(500);
        for (let i = 0; i < 600 && !await ev(`document.readyState === 'complete' && typeof closeTaskSidePeek === 'function' && !!window.SemesteroDialog && Object.keys(gameState?.courses || {}).length > 0`).catch(() => false); i++) await wait(200); await wait(2500);
        await ev(`(() => {
            const now = performance.now.bind(performance), frame = requestAnimationFrame.bind(window), cancelFrame = cancelAnimationFrame.bind(window), lock = navigator.locks.request.bind(navigator.locks);
            let ahead = 0, paused = false, queue = [], id = 0; performance.now = () => now() + ahead;
            window.requestAnimationFrame = f => { if (!paused) return frame(f); queue.push({ id: --id, f }); return id; };
            window.cancelAnimationFrame = n => { if (n < 0) queue = queue.filter(q => q.id !== n); else cancelFrame(n); };
            const play = () => { const due = queue; queue = []; due.forEach(q => q.f(performance.now())); };
            window.pauseFrames = () => { paused = true; }; window.resumeFrames = () => { paused = false; queue.forEach(q => frame(q.f)); queue = []; };
            // Two more frames after the last one, because a deletion first waits for an answer from the browser
            window.playFrames = async ms => { for (let t = 0; t < ms; t += 50) { ahead += 50; play(); } for (let i = 0; i < 3; i++) { await lock('semestero-hold-to-delete', { mode: 'shared' }, () => {}); await new Promise(r => setTimeout(r)); play(); await new Promise(r => setTimeout(r)); } };
            window.pointerLog = []; ['pointerdown', 'pointermove', 'pointercancel', 'click'].forEach(t => window.addEventListener(t, () => pointerLog.push(t), true));
        })()`);
        await ev(`new MutationObserver(l => l.forEach(m => m.addedNodes.forEach(n => { if (n.classList?.contains('ast-toast')) { (window.shownToasts ||= []).push(n.textContent); if (window.keepToasts) n.dispatchEvent(new MouseEvent('mouseenter')); } }))).observe(document.body, { childList: true, subtree: true }); sessionStorage.setItem('ast_auth_prompt_dismissed','true'); localStorage.setItem('ast_onboarding_shown','true'); localStorage.setItem('ast_whats_new_seen', '99'); window.switchWorkspaceForTest = () => { document.getElementById('tab-tasks').click(); renderNotionTasksTable(); }`); };
    const ok = async (name, fn) => { try { await setup(); await fn(); assert.equal(popups, 0, 'a browser pop-up opened'); console.log('✓', name); } catch (e) { failed++; popups = 0; console.error('✗', name, '\n  ', String(e.message).slice(0, 400)); await shot(`fail_${width}_${failed}`); } };

    const course = async () => { await ev(`openCourseDetails('HOLD')`); await wait(300); await ev(`(() => { const t = document.getElementById('v340-course-acc-toggle-all'); if (t && t.dataset.expanded !== '1') t.click(); })()`); }, menu = () => ev(`document.getElementById('modal-settings-trigger').click()`);
    await send('Page.enable'); await load(width, height, touch); await tests({ setup, keepToasts, ok, ev, shot, spot, finger, mouse, key, tasks, dialog, hint, select, course, menu, send });
    ws.close(); browser.kill();
    };
    // The same on every device: "press" is a finger or a mouse
    const unregisterTests = async (device, press, { keepToasts, ok, ev, shot, spot, dialog, course, menu }) => {
        const button = '#modal-btn-unregister-course', record = () => ev(`(() => { const c = gameState.courses.HOLD; return JSON.stringify([c.status, c.grade, c.tasks.map(t => [t.status, t.completed, t.grade ?? null, t.dueDate]), AttendanceHub.records.holdrec?.status]); })()`);
        const started = () => ev(`(() => { const c = gameState.courses.HOLD; Object.assign(c.tasks[0], { status: 'in_progress' }); Object.assign(c.tasks[1], { status: 'submitted', completed: true }); Object.assign(c.tasks[2], { status: 'done', completed: true, grade: 91 }); AttendanceHub.records.holdrec = { courseId: 'HOLD', dayIndex: 1, startTime: '10:30', slotKey: 'x', status: 'attended' }; })()`);
        await ok(`${device}: ✕, ? and ⋮ of the course window stand on one line and don't touch`, async () => {
            await course(); await spot('#modal-settings-trigger');
            const [x, q, dots] = await ev(`['.modal-close', '.btn-modal-help', '#modal-settings-trigger'].map(s => { const b = document.querySelector('#course-modal ' + s), box = b.getBoundingClientRect(), r = (b.querySelector('svg') || b).getBoundingClientRect(); return { middle: r.top + r.height / 2, left: box.left, right: box.right }; })`);
            assert(Math.abs(x.middle - q.middle) < 1 && Math.abs(dots.middle - q.middle) < 1, `heights ${x.middle}, ${q.middle}, ${dots.middle}`); assert(q.left - x.right >= 6 && dots.left - q.right >= 6, 'too close to each other');
        });
        await ok(`${device}: unregistering is only in the course menu, and a tap there changes nothing`, async () => {
            await started(); const before = await record(); await course();
            assert.equal(await ev(`document.querySelectorAll('#register-action-box button').length`), 0); assert.equal(await ev(`document.querySelector('${button}').offsetParent`), null, 'visible before the menu is opened');
            await menu(); await press(button, 80); assert.equal(await record(), before); assert.equal(await dialog(), false); assert(await ev(`window.shownToasts.some(t => /כדי לבטל את הרישום, החזק/.test(t))`)); await shot(`${device}_unregister_menu`); await spot(button);
        });
        await ok(`${device}: holding unregisters and keeps tasks, grades and attendance; the message brings the registration back`, async () => {
            await keepToasts(); await started(); const before = await record(); await course(); await menu(); await press(button, 1100);
            assert.equal(await record(), before.replace('"active"', '"available"')); assert(await ev(`gameState.courses.HOLD.statusUpdatedAt > 0`), 'not marked, so a sync would undo it'); assert.equal(await ev(`!!document.getElementById('btn-register-course')`), true); await shot(`${device}_unregistered`);
            await ev(`document.getElementById('modal-settings-trigger').click()`); assert.equal(await ev(`document.querySelector('${button}').style.display`), 'none', 'offered for a course without registration'); await ev(`document.body.click()`);
            await press('.ast-toast-action', 60); assert.equal(await record(), before); assert.equal(await ev(`!!document.getElementById('btn-register-course')`), false, 'the window still shows the old state'); await ev(`delete AttendanceHub.records.holdrec`);
        });
        if (device === 'phone') {
            await ok(`${device}: unregistering a current-semester course drops the open task count, and undo restores it`, async () => {
                await keepToasts();
                const { before, prevGuard } = await ev(`(() => {
                    const sem = Number(gameState.currentActiveSemester || 3);
                    const prevGuard = gameState.semesterGuardMode;
                    gameState.semesterGuardMode = 'unlocked';
                    gameState.courses.HOLD.semester = sem;
                    gameState.courses.HOLD_OTHER = { code: 'HOLD_OTHER', name: 'קורס פעיל אחר', semester: sem, credits: 2, status: 'active', prerequisites: [], tasks: [] };
                    recalculateCourseStates();
                    renderUI();
                    return { before: getUpcomingPriorityTasks().totalOpen, prevGuard };
                })()`);
                assert(before >= 3, `expected at least 3 open tasks before unregister, got ${before}`);
                try {
                    await course(); await menu(); await press(button, 1100);
                    const afterUnreg = await ev(`getUpcomingPriorityTasks().totalOpen`);
                    assert.equal(afterUnreg, before - 3, `expected ${before - 3} open tasks after unregister, got ${afterUnreg}`);
                    await press('.ast-toast-action', 60);
                    const afterUndo = await ev(`getUpcomingPriorityTasks().totalOpen`);
                    assert.equal(afterUndo, before, `expected ${before} open tasks after undo, got ${afterUndo}`);
                } finally {
                    await ev(`delete gameState.courses.HOLD_OTHER; gameState.semesterGuardMode = ${JSON.stringify(prevGuard)};`);
                }
            });
        }
    };
    await onDevice(0, 390, 844, true, async ({ keepToasts, ok, ev, shot, spot, finger, mouse, key, tasks, dialog, hint, select, course, menu, send }) => {
            await ok('phone: a tap on "delete course" deletes nothing, explains, and keeps the menu open', async () => { await course(); await menu(); await finger('#modal-btn-delete-course', 80); assert(await ev(`!!gameState.courses.HOLD`)); assert(await hint()); assert.equal(await dialog(), false); await spot('#modal-btn-delete-course'); });
            await ok('phone: holding deletes the course', async () => { await course(); await menu();
                await finger('#modal-btn-delete-course', 1100, async () => { await shot('course_holding'); assert.deepEqual(await ev(`[document.getElementById('modal-btn-delete-course').classList.contains('is-holding'), !!gameState.courses.HOLD]`), [true, true], 'after 0.8 seconds the button must still be filling'); });
                assert.equal(await ev(`!!gameState.courses.HOLD`), false); assert.equal(await ev(`document.getElementById('course-modal').classList.contains('active')`), false); });
            await unregisterTests('phone', finger, { keepToasts, ok, ev, shot, spot, dialog, course, menu });
            await ok('phone: sliding the finger away cancels', async () => { await course(); await menu(); await finger('#modal-btn-delete-course', 1300, null, 160); assert(await ev(`!!gameState.courses.HOLD`)); });
            await ok('phone: holding × deletes one task, and lifting the finger presses nothing else', async () => { await course(); await finger('#course-modal .btn-delete-quest', 1100, () => shot('task_holding')); assert.equal((await tasks()).split(',').length, 2); assert.equal(await ev(`gameState.deletedTaskIds.length`), 1, 'the deletion is not recorded, so a sync would bring the task back'); assert.equal(await dialog(), false); assert.equal(await hint(), false); await finger('#course-modal .btn-delete-quest', 80); assert.equal((await tasks()).split(',').length, 2); });
            await ok('phone: a click that arrives long after the finger was lifted presses nothing, and the next tap works', async () => {
                await course(); await ev(`(async () => { const press = (type, el) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, button: 0, pointerType: 'touch' })), click = el => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })), first = () => document.querySelector('#course-modal .btn-delete-quest');
                    pauseFrames(); press('pointerdown', first()); await playFrames(1100); resumeFrames(); press('pointerup', first()); await new Promise(r => setTimeout(r, 500)); click(first()); await new Promise(r => setTimeout(r, 300)); window.lateHint = shownToasts.some(t => /החזק את הכפתור/.test(t)); press('pointerdown', first()); press('pointerup', first()); click(first()); })()`);
                assert.equal(await tasks(), 'hold2,hold3'); assert.equal(await ev(`lateHint`), false, 'the late click pressed the next delete button'); await wait(300); assert(await hint(), 'the next tap was ignored');
            });
            await ok('phone: a tap never deletes while the browser is frozen, even when the finger is reported as lifted much later', async () => {
                const kept = async name => { await wait(400); assert.equal(await tasks(), 'hold1,hold2,hold3', name); };
                await course(); await ev(`window.realFrame = requestAnimationFrame; window.waiting = []; window.requestAnimationFrame = f => waiting.push(f)`); await finger('#course-modal .btn-delete-quest', 1300, () => wait(1300)); await ev(`window.requestAnimationFrame = realFrame; waiting.forEach(f => requestAnimationFrame(f))`); await kept('the screen was frozen');
                await ev(`window.realLock = navigator.locks.request; navigator.locks.request = () => new Promise(r => { window.answer = r; })`); await finger('#course-modal .btn-delete-quest', 1300, () => wait(1300)); await ev(`navigator.locks.request = realLock; window.answer && window.answer()`); await kept('the browser did not answer');
                await finger('#course-modal .btn-delete-quest', 1100); assert.equal(await tasks(), 'hold2,hold3');
            });
            await ok('phone: the task panel stays open after a tap, and deletes after a hold', async () => { await ev(`switchWorkspaceForTest(); openTaskSidePeek('HOLD', 'hold2')`); await finger('#peek-btn-delete-task', 80); assert.equal(await tasks(), 'hold1,hold2,hold3'); await finger('#peek-btn-delete-task', 1100); assert.equal(await tasks(), 'hold1,hold3'); assert(await ev(`gameState.deletedTaskIds.includes('hold2')`)); });
            await ok('phone: undo brings a task back to its place, also a Moodle task, and a refresh keeps it', async () => {
                await keepToasts();
                await ev(`Object.assign(gameState.courses.HOLD.tasks[1], { source: 'moodle', moodleUid: '777@moodle', moodleEventId: '777' })`); await course(); await ev(`document.querySelectorAll('#course-modal .btn-delete-quest')[1].id = 'second'`); await finger('#second', 1100); assert.equal(await tasks(), 'hold1,hold3');
                await wait(500); await ev(`showToastNotification('הודעה אחרת')`); await wait(500); await shot('undo_task'); await finger('.ast-toast-action', 60); assert.equal(await tasks(), 'hold1,hold2,hold3'); assert.equal(await ev(`document.querySelectorAll('#modal-questline-container .btn-delete-quest').length`), 3);
                await ev(`gameState.deletedTaskIds = ['hold2', '777@moodle', '777']; gameState.deletedTaskTimestamps = { hold2: 5, '777@moodle': 5, 777: 5 }; gameState.dismissedTaskRegistry = { 'task_id:hold2': { dismissedAt: 5 }, 'moodle_event:777': { dismissedAt: 5 } }; recalculateCourseStates()`); assert.equal(await tasks(), 'hold1,hold2,hold3', 'an older deletion mark from the cloud removed it again');
            });
            await ok('phone: undo brings a course back with its plan place, links and attendance, and keeps newer changes', async () => {
                await keepToasts();
                const before = await ev(`(() => { const p = JSON.parse(JSON.stringify(DegreePlanner.getCustomPlan())); p.forEach(s => { s.courses = s.courses.filter(c => c.code !== 'HOLD'); }); p.find(s => s.semester === 3).courses.splice(1, 0, { code: 'HOLD', altCode: 'HOLD', name: 'קורס בדיקה', credits: 3, type: 'elective', prereqs: [] }); gameState.courses.HOLD.semester = 3; DegreePlanner.adoptPlanFromState(p, DegreePlanner.getUnassignedCourses());
                    const other = Object.values(gameState.courses).find(c => c.code !== 'HOLD'); window.otherCode = Object.keys(gameState.courses).find(k => gameState.courses[k] === other); other.prerequisites = [...(other.prerequisites || []), 'HOLD']; AttendanceHub.records.holdrec = { courseId: 'HOLD', dayIndex: 1, startTime: '10:30', slotKey: 'x', status: 'attended' }; return JSON.stringify([DegreePlanner.getCustomPlan().map(s => s.courses.map(c => c.code)), gameState.removedCourses]); })()`);
                const now = () => ev(`JSON.stringify([DegreePlanner.getCustomPlan().map(s => s.courses.map(c => c.code)), gameState.removedCourses])`);
                await course(); await menu(); await finger('#modal-btn-delete-course', 1100); assert.equal(await ev(`!!gameState.courses.HOLD || !!AttendanceHub.records.holdrec || gameState.courses[otherCode].prerequisites.includes('HOLD')`), false); assert.notEqual(await now(), before);
                await ev(`gameState.courses[otherCode].note = 'new'`); await wait(300); await shot('undo_course'); await finger('.ast-toast-action', 60); assert.equal(await now(), before); assert.equal(await tasks(), 'hold1,hold2,hold3');
                assert.equal(await ev(`[gameState.courses.HOLD.semester, AttendanceHub.records.holdrec?.status, gameState.courses[otherCode].prerequisites.includes('HOLD'), gameState.courses[otherCode].note].join()`), '3,attended,true,new'); await ev(`delete AttendanceHub.records.holdrec`);
            });
        });
    await onDevice(1, 820, 1180, true, async ({ keepToasts, ok, ev, shot, spot, finger, mouse, key, tasks, dialog, hint, select, course, menu, send }) => {
            await unregisterTests('tablet', finger, { keepToasts, ok, ev, shot, spot, dialog, course, menu });
            await ok('tablet: the selected-tasks bar is above the bottom menu, and holding its delete button works', async () => { await select(); await finger('#btn-bulk-delete-tasks', 1100, () => shot('tablet_holding')); assert.equal(await tasks(), 'hold3'); });
        });
    await onDevice(2, 1280, 850, false, async ({ setup, keepToasts, ok, ev, shot, spot, finger, mouse, key, tasks, dialog, hint, select, course, menu, send }) => {
            await ok('mouse: a click only explains, moving away cancels, holding deletes the selected tasks', async () => { await select(); await mouse('#btn-bulk-delete-tasks', 60); assert(await hint()); await mouse('#btn-bulk-delete-tasks', 1000, true); assert.equal(await tasks(), 'hold1,hold2,hold3'); await mouse('#btn-bulk-delete-tasks', 1100); assert.equal(await tasks(), 'hold3'); });
            await ok('mouse: undo after deleting several tasks; the button leaves by itself; another account gets nothing', async () => {
                await keepToasts(); await select(); await mouse('#btn-bulk-delete-tasks', 1100); assert.equal(await tasks(), 'hold3'); await mouse('.ast-toast-action', 60); assert.equal(await tasks(), 'hold1,hold2,hold3'); assert.equal(await ev(`gameState.deletedTaskIds.length`), 0);
                await setup(); await ev(`deleteSingleTask('HOLD', 'hold1', true)`); await wait(300); await ev(`window.realUser = AuthSync.isLoggedIn; window.realGet = AuthSync.getActiveUser; AuthSync.isLoggedIn = () => true; AuthSync.getActiveUser = () => ({ id: 'someone_else' })`); await ev(`document.querySelector('.ast-toast-action').click()`); await ev(`AuthSync.isLoggedIn = realUser; AuthSync.getActiveUser = realGet`); assert.equal(await tasks(), 'hold2,hold3');
                await setup(); await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 200 }); // The page measures this itself: on a slow computer an answer from outside can come too late
                const shown = await ev(`(async () => { const t0 = performance.now(); deleteSingleTask('HOLD', 'hold1', true); await new Promise(r => setTimeout(r, 300)); if (!document.querySelector('.ast-toast-action')) return 0; while (document.querySelector('.ast-toast-action') && performance.now() - t0 < 60000) await new Promise(r => setTimeout(r, 100)); return performance.now() - t0; })()`); assert(shown >= 5500 && shown < 60000, `the undo button was there for ${shown} ms`);
            });
            await unregisterTests('computer', mouse, { keepToasts, ok, ev, shot, spot, dialog, course, menu });
            await ok('keyboard: unregistering asks first, in its own words', async () => { await course(); await menu(); await ev(`document.getElementById('modal-btn-unregister-course').focus()`); await key('Enter', 13); assert(await dialog()); const text = await ev(`document.getElementById('semestero-nonblocking-dialog').textContent`); assert.match(text, /בטל רישום/); assert.doesNotMatch(text, /מחק/); await key('Escape', 27); assert.equal(await ev(`gameState.courses.HOLD.status`), 'active'); });
            await ok('mouse: right-click menu', async () => { await select(); await ev(`(() => { const m = document.getElementById('task-context-menu'); m.style.display = 'block'; m.style.left = '300px'; m.style.top = '200px'; })()`); await mouse('#ctx-task-delete', 1100); assert.equal(await tasks(), 'hold3'); assert.equal(await ev(`document.getElementById('task-context-menu').style.display`), 'none'); });
            await ok('keyboard: the button asks first, Cancel keeps the task, Enter on "delete" removes it', async () => { await course(); const open = async () => { await ev(`document.querySelector('#course-modal .btn-delete-quest').focus()`); await key('Enter', 13); assert(await dialog(), 'no question'); }; await open(); await shot('keyboard_question'); await ev(`document.querySelector('.sem-dialog-cancel').focus()`); await key('Enter', 13); assert.equal(await dialog(), false); assert.equal((await tasks()).split(',').length, 3); await open(); await key('Enter', 13); assert.equal((await tasks()).split(',').length, 2); });
            await ok('keyboard: the Delete key asks once and Escape cancels', async () => { await select(); await ev(`document.activeElement.blur()`); await key('Delete', 46); assert(await dialog()); await key('Escape', 27); assert.equal(await tasks(), 'hold1,hold2,hold3'); await select(); await key('Delete', 46); await key('Enter', 13); assert.equal(await tasks(), 'hold3'); });
        });
    if (!failed) console.log('Hold to delete tests passed'); stop(failed ? 1 : 0);
})().catch(e => { console.error('✗', e.message); stop(1); });
