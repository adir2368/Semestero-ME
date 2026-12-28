// Verifies Task 1 (sort tasks by last change across phone, tablet, and computer)
// and Task 2 (computer-only Hebrew hover/focus tooltips for .v339-icon-btn).
// Also captures screenshots when SHOTS env var is set.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');

const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome'
].find(p => p && fs.existsSync(p));
if (!chrome) {
    console.log('SKIPPED: Chrome not found');
    process.exit(0);
}

const TYPES = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.webp': 'image/webp'
};

const BASE_PORT = +process.env.TEST_PORT || (14900 + (process.pid % 200));

function buildFixture() {
    const now = Date.now();
    const min = 60 * 1000;
    const hr = 60 * min;
    const day = 24 * hr;

    const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/sample_student_state.json'), 'utf8'));
    Object.values(base.courses || {}).forEach(c => {
        if (!c) return;
        if (c.status === 'active') c.status = 'available';
        c.tasks = [];
    });

    base.currentActiveSemester = 3;
    base.semesterGuardMode = 'unlocked';
    base.userTaskOverrides = {};
    base.courses['034035'] = Object.assign(base.courses['034035'] || {
        code: '034035',
        name: 'תרמודינמיקה 1',
        semester: 3,
        credits: 3.5,
        prerequisites: []
    }, {
        status: 'active',
        semester: 3,
        tasks: [
            // Newest change: finished task (statusUpdatedAt = now - 2 min)
            {
                id: 't_done_newest',
                title: 'גיליון 5 - חוק שני',
                type: 'hw',
                source: 'manual',
                status: 'done',
                completed: true,
                statusUpdatedAt: now - 2 * min,
                completedAt: now - 2 * min,
                dueDate: '2027-01-25',
                xp: 50
            },
            // 2nd newest: open task edited via titleUpdatedAt (now - 10 min)
            {
                id: 't_open_title',
                title: 'דוח מעבדה 2 - משאבת חום',
                type: 'lab',
                source: 'manual',
                status: 'not_started',
                completed: false,
                titleUpdatedAt: now - 10 * min,
                dueDate: '2027-01-12',
                xp: 75
            },
            // 3rd newest: finished task edited via gradeUpdatedAt (now - 35 min)
            {
                id: 't_done_grade',
                title: 'גיליון 3 - גזים אידיאליים',
                type: 'hw',
                source: 'manual',
                status: 'done',
                completed: true,
                grade: 94,
                gradeUpdatedAt: now - 35 * min,
                statusUpdatedAt: now - 3 * day,
                completedAt: now - 3 * day,
                dueDate: '2027-01-05',
                xp: 50
            },
            // 4th newest: open task edited via comments note (now - 2 hr)
            {
                id: 't_open_note',
                title: 'תרגיל חזרה - מחזור רנקין',
                type: 'hw',
                source: 'manual',
                status: 'in_progress',
                completed: false,
                dueDate: '2027-01-18',
                xp: 50,
                comments: [
                    { text: 'לבדוק טבלה A-6 עם המתרגל', date: new Date(now - 2 * hr).toISOString() }
                ]
            },
            // 5th newest: open task edited via dueDateUpdatedAt (now - 1 day)
            {
                id: 't_open_due',
                title: 'בוחן אמצע - תרמודינמיקה',
                type: 'midterm',
                source: 'manual',
                status: 'not_started',
                completed: false,
                dueDate: '2027-01-09',
                dueDateUpdatedAt: now - 1 * day,
                xp: 200
            },
            // No saved timestamp at all -> must go LAST in last_change sort
            {
                id: 't_no_time_open',
                title: 'גיליון 1 - מבוא',
                type: 'hw',
                source: 'moodle',
                moodleEventId: '99101',
                moodleUid: '99101@moodle26.technion.ac.il',
                status: 'not_started',
                completed: false,
                dueDate: '2027-01-03',
                xp: 50
            },
            {
                id: 't_no_time_done',
                title: 'גיליון 2 - תרגיל ללא זמן שמור',
                type: 'hw',
                source: 'moodle',
                moodleEventId: '99102',
                moodleUid: '99102@moodle26.technion.ac.il',
                status: 'done',
                completed: true,
                dueDate: '2027-01-30',
                xp: 50
            }
        ]
    });

    return base;
}

async function createSession(site, port, label, opts) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-sort-icon-'));
    const browser = spawn(chrome, [
        '--headless=new',
        '--remote-debugging-port=' + port,
        '--user-data-dir=' + profile,
        '--no-first-run',
        `--window-size=${opts.width},${opts.height}`,
        'about:blank'
    ], { stdio: 'ignore' });

    const cleanup = async () => {
        try { browser.kill(); } catch {}
        await wait(450);
        try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 }); } catch {}
    };

    let page;
    for (let i = 0; i < 60 && !page; i++) {
        await wait(250);
        try {
            const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
            page = list.find(x => x.type === 'page');
        } catch {}
    }
    assert.ok(page, `${label}: Chrome page did not start`);

    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise(r => ws.onopen = r);
    let id = 0;
    const pending = {};
    ws.onmessage = m => {
        const d = JSON.parse(m.data);
        if (d.id && pending[d.id]) {
            pending[d.id](d.result || d.error);
            delete pending[d.id];
        }
    };
    const send = (method, params = {}) => new Promise(r => {
        pending[++id] = r;
        ws.send(JSON.stringify({ id, method, params }));
    });
    const ev = async e => {
        const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
        if (r.exceptionDetails) {
            throw new Error(`${label}: ${e}: ${JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails.text)}`);
        }
        return r.result && r.result.value;
    };
    const until = async (e, what, tries = 100) => {
        for (let i = 0; i < tries; i++) {
            if (await ev(e).catch(() => false)) return;
            await wait(200);
        }
        throw new Error(`${label}: ${what}`);
    };
    const shot = async name => {
        if (!process.env.SHOTS) return;
        fs.mkdirSync(process.env.SHOTS, { recursive: true });
        const res = await send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(process.env.SHOTS, name), Buffer.from(res.data, 'base64'));
    };

    await send('Emulation.setDeviceMetricsOverride', {
        width: opts.width,
        height: opts.height,
        deviceScaleFactor: 1,
        mobile: !!opts.mobile
    });
    if (opts.touch) {
        await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    } else {
        await send('Emulation.setTouchEmulationEnabled', { enabled: false });
    }
    if (opts.reducedMotion) {
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    } else {
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    }
    await send('Network.enable');
    await send('Network.setBlockedURLs', {
        urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*', '*technion-sap-info-fetcher*', '*raw.githubusercontent.com*', '*semestero.me*']
    });
    await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Page.enable');

    await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.pick = (id, value) => { const s = document.getElementById(id); s.value = value; s.dispatchEvent(new Event('change', { bubbles: true })); }; window.shown = () => [...document.querySelectorAll('#notion-tasks-table-body tr[data-task-id]')].map(r => r.dataset.taskId);` });

    const loadApp = async (seedState) => {
        if (!opts.touch) {
            // Simulate a standard desktop mouse/fine-pointer environment even on touchscreen Windows hosts
            await send('Page.addScriptToEvaluateOnNewDocument', {
                source: `(() => {
                    const orig = window.matchMedia.bind(window);
                    window.matchMedia = (q) => {
                        const s = String(q || '').replace(/\\s+/g, '');
                        if (s === '(hover:hover)and(pointer:fine)' || s === '(any-hover:hover)and(any-pointer:fine)' || s === '(hover:hover)' || s === '(pointer:fine)') {
                            return { matches: true, media: q, onchange: null, addListener(){}, removeListener(){}, addEventListener(){}, removeEventListener(){}, dispatchEvent(){ return false; } };
                        }
                        if (s === '(pointer:coarse)') {
                            return { matches: false, media: q, onchange: null, addListener(){}, removeListener(){}, addEventListener(){}, removeEventListener(){}, dispatchEvent(){ return false; } };
                        }
                        return orig(q);
                    };
                })();`
            });
        } else {
            // Simulate a pure touch device (no hover / no fine pointer)
            await send('Page.addScriptToEvaluateOnNewDocument', {
                source: `(() => {
                    const orig = window.matchMedia.bind(window);
                    window.matchMedia = (q) => {
                        const s = String(q || '').replace(/\\s+/g, '');
                        if (s === '(hover:hover)and(pointer:fine)' || s === '(any-hover:hover)and(any-pointer:fine)' || s === '(hover:hover)' || s === '(pointer:fine)') {
                            return { matches: false, media: q, onchange: null, addListener(){}, removeListener(){}, addEventListener(){}, removeEventListener(){}, dispatchEvent(){ return false; } };
                        }
                        if (s === '(pointer:coarse)') {
                            return { matches: true, media: q, onchange: null, addListener(){}, removeListener(){}, addEventListener(){}, removeEventListener(){}, dispatchEvent(){ return false; } };
                        }
                        return orig(q);
                    };
                })();`
            });
        }
        await send('Page.navigate', { url: site + '/blank' });
        await until(`location.pathname === '/blank'`, 'blank page did not load');
        if (seedState) {
            await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(seedState))});`);
        }
        await send('Page.navigate', { url: site + '/index.html' });
        await until(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses && typeof window.setNotionTaskSort === 'function'`, 'app did not finish booting');
        await wait(600);
    };

    return { send, ev, until, shot, loadApp, cleanup };
}

(async () => {
    const server = http.createServer((q, s) => {
        const cleanUrl = decodeURIComponent(q.url.split('?')[0]);
        if (cleanUrl === '/blank') {
            s.writeHead(200, { 'content-type': 'text/html' });
            return s.end('<title>blank</title>');
        }
        const filePath = path.join(ROOT, cleanUrl === '/' ? 'index.html' : cleanUrl);
        if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath)) {
            s.writeHead(404);
            return s.end('');
        }
        fs.readFile(filePath, (err, buf) => {
            s.writeHead(err ? 404 : 200, { 'content-type': TYPES[path.extname(filePath)] || 'application/octet-stream' });
            s.end(err ? '' : buf);
        });
    });

    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const site = `http://127.0.0.1:${server.address().port}`;
    const seed = buildFixture();

    try {
        // ============================================================
        // PART A: COMPUTER (1366x768, mouse / fine pointer)
        // ============================================================
        const pc = await createSession(site, BASE_PORT, 'computer', { width: 1366, height: 768, mobile: false, touch: false });
        try {
            await pc.loadApp(seed);
            await pc.ev(`setActiveMainTab('tasks')`);
            await wait(500);

            // 1. Default sort keeps finished tasks at the bottom and hides last-changed labels
            const defaultInfo = await pc.ev(`(() => {
                const rows = [...document.querySelectorAll('#notion-tasks-table-body tr[data-task-id]')];
                return {
                    ids: rows.map(r => r.dataset.taskId),
                    doneFlags: rows.map(r => r.classList.contains('is-task-done')),
                    hasChangeLabels: document.querySelectorAll('.notion-last-changed-label').length,
                    sortActive: document.getElementById('notion-task-sort').value === 'default',
                    thText: document.getElementById('notion-th-time-col').textContent.trim()
                };
            })()`);
            assert.strictEqual(defaultInfo.sortActive, true, 'Default sort must be active on open');
            assert.strictEqual(defaultInfo.hasChangeLabels, 0, 'Last-changed labels must NOT appear in default sort');
            assert.strictEqual(defaultInfo.thText, 'זמן נותר וציון', 'Default column header mismatch');
            const firstDoneIdx = defaultInfo.doneFlags.indexOf(true);
            assert(firstDoneIdx > 0 && defaultInfo.doneFlags.slice(firstDoneIdx).every(Boolean), `Default sort must keep finished tasks at the bottom: ${JSON.stringify(defaultInfo)}`);

            // 2. Switch to "שינוי אחרון" sort
            await pc.ev(`pick('notion-task-sort', 'last_change')`);
            await wait(300);
            const sortedInfo = await pc.ev(`(() => {
                const rows = [...document.querySelectorAll('#notion-tasks-table-body tr[data-task-id]')];
                return {
                    ids: rows.map(r => r.dataset.taskId),
                    doneFlags: rows.map(r => r.classList.contains('is-task-done')),
                    labels: rows.map(r => (r.querySelector('.notion-last-changed-label') || {}).textContent || ''),
                    thText: document.getElementById('notion-th-time-col').textContent.trim()
                };
            })()`);
            assert.deepStrictEqual(
                sortedInfo.ids,
                ['t_done_newest', 't_open_title', 't_done_grade', 't_open_note', 't_open_due', 't_no_time_open', 't_no_time_done'],
                `Unexpected last_change order: ${JSON.stringify(sortedInfo.ids)}`
            );
            assert.strictEqual(sortedInfo.thText, 'שינוי אחרון וציון', 'Last-change column header mismatch');
            assert(sortedInfo.labels[0].includes('שונה'), `First row must show changed label: ${sortedInfo.labels[0]}`);
            assert.strictEqual(sortedInfo.labels[5], 'ללא שינוי שמור', 'Untimestamped task must say no saved change');
            assert.strictEqual(sortedInfo.labels[6], 'ללא שינוי שמור', 'Untimestamped done task must say no saved change');
            assert.strictEqual(sortedInfo.doneFlags[0], true, 'Finished newest task must appear above open tasks');
            assert.strictEqual(sortedInfo.doneFlags[1], false, 'Open task must appear interleaved after newest done task');
            assert.strictEqual(sortedInfo.doneFlags[2], true, 'Finished graded task must appear interleaved');

            // Verify untimestamped tasks were NOT mutated with invented timestamps
            const untimestamped = await pc.ev(`(() => ['t_no_time_open', 't_no_time_done'].map(id => {
                const t = gameState.courses['034035'].tasks.find(x => x.id === id);
                return { id, last: getTaskLastChangedAt(t), keys: Object.keys(t).filter(k => /UpdatedAt|completedAt/.test(k)) };
            }))()`);
            untimestamped.forEach(u => {
                assert.strictEqual(u.last, 0, `${u.id} must not have an invented timestamp`);
                assert.deepStrictEqual(u.keys, [], `${u.id} must not gain timestamp keys`);
            });

            // Capture screenshot for Task 1 (computer) scrolled directly to the sort bar and task table
            await pc.ev(`document.querySelector('.notion-task-controls').scrollIntoView({ block: 'start', behavior: 'instant' });`);
            await wait(250);
            await pc.shot('task1_computer.png');

            // 3. Switch back to default: labels disappear immediately
            await pc.ev(`pick('notion-task-sort', 'default')`);
            await wait(200);
            assert.strictEqual(await pc.ev(`document.querySelectorAll('.notion-last-changed-label').length`), 0, 'Labels must disappear when switching back to default');

            // Switch back to last_change for edit checks
            await pc.ev(`pick('notion-task-sort', 'last_change')`);
            await wait(200);

            // 4. Editing title inline saves titleUpdatedAt and moves task to #1
            await pc.ev(`(() => {
                const span = document.querySelector('tr[data-task-id="t_open_due"] .notion-title-editable');
                span.innerText = 'בוחן אמצע - שם מעודכן';
                span.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
            })()`);
            await wait(250);
            assert.strictEqual(await pc.ev(`document.querySelector('#notion-tasks-table-body tr[data-task-id]').dataset.taskId`), 't_open_due', 'Inline title edit must move task to #1');
            assert(await pc.ev(`gameState.courses['034035'].tasks.find(t => t.id === 't_open_due').titleUpdatedAt > 0`), 'Inline title edit must save titleUpdatedAt');

            // 5. Editing due date in Course Modal saves dueDateUpdatedAt and moves task to #1
            await wait(20);
            await pc.ev(`openCourseDetails('034035')`);
            await wait(300);
            await pc.ev(`(() => {
                const rows = [...document.querySelectorAll('#modal-questline-container .quest-row')];
                const row = rows.find(r => r.textContent.includes('בוחן אמצע - שם מעודכן'));
                const dp = row.querySelector('.quest-date-picker');
                dp.value = '2027-01-14';
                dp.dispatchEvent(new Event('change', { bubbles: true }));
                document.getElementById('course-modal-close').click();
            })()`);
            await wait(250);
            assert.strictEqual(await pc.ev(`document.querySelector('#notion-tasks-table-body tr[data-task-id]').dataset.taskId`), 't_open_due', 'Course modal date edit must move task to #1');
            assert(await pc.ev(`gameState.courses['034035'].tasks.find(t => t.id === 't_open_due').dueDateUpdatedAt > 0`), 'Course modal date edit must save dueDateUpdatedAt');

            // 6. Adding a note in Side Peek updates order immediately via comments[].date
            await wait(20);
            await pc.ev(`openTaskSidePeek('034035', 't_open_note')`);
            await wait(250);
            await pc.ev(`(() => {
                document.getElementById('peek-new-comment-text').value = 'הערה חדשה לבדיקה';
                document.getElementById('peek-btn-add-comment').click();
                closeTaskSidePeek();
            })()`);
            await wait(250);
            assert.strictEqual(await pc.ev(`document.querySelector('#notion-tasks-table-body tr[data-task-id]').dataset.taskId`), 't_open_note', 'Adding note must move task to #1 immediately');

            // 7. Editing title in Side Peek moves task to #1
            await wait(20);
            await pc.ev(`openTaskSidePeek('034035', 't_open_title')`);
            await wait(250);
            await pc.ev(`(() => {
                const inp = document.getElementById('peek-task-title');
                inp.value = 'דוח מעבדה 2 - ערוך';
                inp.dispatchEvent(new Event('change', { bubbles: true }));
                closeTaskSidePeek();
            })()`);
            await wait(250);
            assert.strictEqual(await pc.ev(`document.querySelector('#notion-tasks-table-body tr[data-task-id]').dataset.taskId`), 't_open_title', 'Side peek title edit must move task to #1');

            // 8. Marking & unmarking task moves it to #1 at once
            await wait(20);
            await pc.ev(`toggleTaskStatusInState('034035', 't_open_due', 'done'); notifyStateChanged({ tab: 'tasks' });`);
            await wait(200);
            assert.strictEqual(await pc.ev(`document.querySelector('#notion-tasks-table-body tr[data-task-id]').dataset.taskId`), 't_open_due', 'Marking done must move task to #1 at once');
            await wait(20);
            await pc.ev(`toggleTaskStatusInState('034035', 't_open_due', 'not_started'); notifyStateChanged({ tab: 'tasks' });`);
            await wait(200);
            assert.strictEqual(await pc.ev(`document.querySelector('#notion-tasks-table-body tr[data-task-id]').dataset.taskId`), 't_open_due', 'Unmarking must move task to #1 at once');

            // 9. Backup import, sync, Moodle refresh, and reload must NOT alter order or invent timestamps for t_no_time_open or t_no_time_done
            const orderBeforeNonUser = await pc.ev(`[...document.querySelectorAll('#notion-tasks-table-body tr[data-task-id]')].map(r => r.dataset.taskId)`);
            const backupJson = await pc.ev(`JSON.stringify(gameState)`);

            // 9a. Import via file input
            await pc.ev(`(async () => {
                window.SemesteroDialog.confirm = async () => true;
                const dt = new DataTransfer();
                dt.items.add(new File([${JSON.stringify(backupJson)}], 'backup.json', { type: 'application/json' }));
                const inp = document.getElementById('input-import-revision-file');
                inp.files = dt.files;
                inp.onchange({ target: inp });
                await new Promise(r => setTimeout(r, 400));
                setActiveMainTab('tasks');
                window.setNotionTaskSort('last_change');
            })()`);
            await wait(300);
            const orderAfterImport = await pc.ev(`[...document.querySelectorAll('#notion-tasks-table-body tr[data-task-id]')].map(r => r.dataset.taskId)`);
            assert.deepStrictEqual(orderAfterImport, orderBeforeNonUser, 'Import must not change last_change order');
            assert.strictEqual(await pc.ev(`getTaskLastChangedAt(gameState.courses['034035'].tasks.find(t => t.id === 't_no_time_open'))`), 0, 'Import must not invent timestamp on open task');
            assert.strictEqual(await pc.ev(`getTaskLastChangedAt(gameState.courses['034035'].tasks.find(t => t.id === 't_no_time_done'))`), 0, 'Import must not invent timestamp on done task');

            // 9b. Two-device sync preserves all timestamps & does not change order or winner
            const syncResult = await pc.ev(`(() => {
                const remoteCopy = JSON.parse(JSON.stringify(gameState));
                // Remote has an older status for t_done_newest (must LOSE to local statusUpdatedAt)
                const rt = remoteCopy.courses['034035'].tasks.find(t => t.id === 't_done_newest');
                rt.status = 'not_started';
                rt.completed = false;
                rt.statusUpdatedAt = 1000;
                // Remote adds a note on t_open_note
                const rn = remoteCopy.courses['034035'].tasks.find(t => t.id === 't_open_note');
                rn.comments.push({ text: 'הערה ממכשיר שני', date: rn.comments[0].date });
                window.AuthSync.mergeCopyFromDevice(remoteCopy, null);
                window.setNotionTaskSort('last_change');
                return {
                    ids: [...document.querySelectorAll('#notion-tasks-table-body tr[data-task-id]')].map(r => r.dataset.taskId),
                    newestStatus: gameState.courses['034035'].tasks.find(t => t.id === 't_done_newest').status,
                    noTimeOpenLast: getTaskLastChangedAt(gameState.courses['034035'].tasks.find(t => t.id === 't_no_time_open')),
                    noTimeLast: getTaskLastChangedAt(gameState.courses['034035'].tasks.find(t => t.id === 't_no_time_done')),
                    noteCount: gameState.courses['034035'].tasks.find(t => t.id === 't_open_note').comments.length
                };
            })()`);
            assert.strictEqual(syncResult.newestStatus, 'done', 'Sync winner must remain the newer statusUpdatedAt');
            assert.strictEqual(syncResult.noTimeOpenLast, 0, 'Sync must not invent timestamp on untimestamped open task');
            assert.strictEqual(syncResult.noTimeLast, 0, 'Sync must not invent timestamp on untimestamped done task');
            assert.deepStrictEqual(syncResult.ids, orderBeforeNonUser, 'Sync must not change last_change order');
            assert(syncResult.noteCount >= 2, 'Sync must preserve merged comments');

            // 9c. Moodle refresh must NOT invent timestamp on untouched Moodle task
            const orderAfterMoodle = await pc.ev(`(async () => {
                const ics = [
                    'BEGIN:VCALENDAR',
                    'VERSION:2.0',
                    'BEGIN:VEVENT',
                    'UID:99102@moodle26.technion.ac.il',
                    'SUMMARY:034035 - גיליון 2 - תרגיל ללא זמן שמור (מעודכן)',
                    'DTEND:20270130T215900Z',
                    'END:VEVENT',
                    'END:VCALENDAR'
                ].join('\\r\\n');
                if (window.MoodleSync && typeof window.MoodleSync.parseAndMergeIcs === 'function') {
                    window.MoodleSync.parseAndMergeIcs(ics);
                }
                window.setNotionTaskSort('last_change');
                return {
                    ids: [...document.querySelectorAll('#notion-tasks-table-body tr[data-task-id]')].map(r => r.dataset.taskId),
                    noTimeOpenLast: getTaskLastChangedAt(gameState.courses['034035'].tasks.find(t => t.id === 't_no_time_open')),
                    noTimeLast: getTaskLastChangedAt(gameState.courses['034035'].tasks.find(t => t.id === 't_no_time_done'))
                };
            })()`);
            assert.strictEqual(orderAfterMoodle.noTimeOpenLast, 0, 'Moodle refresh must not count as a student change on open task');
            assert.strictEqual(orderAfterMoodle.noTimeLast, 0, 'Moodle refresh must not count as a student change on done task');
            assert.deepStrictEqual(orderAfterMoodle.ids, orderBeforeNonUser, 'Moodle refresh must not change last_change order');

            // 9d. Reopening app must NOT change order or invent timestamps
            await pc.send('Page.navigate', { url: site + '/index.html' });
            await pc.until(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses && typeof window.setNotionTaskSort === 'function'`, 'app did not reload');
            await wait(500);
            await pc.ev(`setActiveMainTab('tasks'); window.setNotionTaskSort('last_change');`);
            await wait(250);
            const afterReload = await pc.ev(`({
                ids: [...document.querySelectorAll('#notion-tasks-table-body tr[data-task-id]')].map(r => r.dataset.taskId),
                noTimeOpenLast: getTaskLastChangedAt(gameState.courses['034035'].tasks.find(t => t.id === 't_no_time_open')),
                noTimeLast: getTaskLastChangedAt(gameState.courses['034035'].tasks.find(t => t.id === 't_no_time_done'))
            })`);
            assert.strictEqual(afterReload.noTimeOpenLast, 0, 'Reopening app must not invent timestamp on open task');
            assert.strictEqual(afterReload.noTimeLast, 0, 'Reopening app must not invent timestamp on done task');
            assert.deepStrictEqual(afterReload.ids, orderBeforeNonUser, 'Reopening app must not change last_change order');

            // ============================================================
            // PART B: TASK 2 — Icon button tooltips on computer
            // ============================================================
            await pc.ev(`setActiveMainTab('study')`);
            await wait(600);
            // Open a course inside Study workspace so real .v339-icon-btn controls appear in the DOM
            const hasVisibleStudyBtn = await pc.ev(`Boolean([...document.querySelectorAll('.v339-icon-btn')].find(el => {
                const r = el.getBoundingClientRect();
                return r.width > 0 && r.height > 0 && (el.getAttribute('aria-label') || el.getAttribute('title'));
            }))`);
            if (!hasVisibleStudyBtn) {
                await pc.ev(`const enter = document.querySelector('[data-v333-enter-course]'); if (enter) enter.click();`);
                await wait(600);
            }
            const btnBox = await pc.ev(`(() => {
                const btn = [...document.querySelectorAll('.v339-icon-btn')].find(el => {
                    const r = el.getBoundingClientRect();
                    return r.width > 0 && r.height > 0 && (el.getAttribute('aria-label') || el.getAttribute('title'));
                });
                if (!btn) return null;
                btn.id = btn.id || 'qa-study-icon-btn';
                const r = btn.getBoundingClientRect();
                const siblings = [...btn.parentElement.children].map(ch => ({ t: ch.tagName, l: ch.getBoundingClientRect().left, top: ch.getBoundingClientRect().top }));
                return {
                    id: btn.id,
                    x: r.left + r.width / 2,
                    y: r.top + r.height / 2,
                    label: btn.getAttribute('aria-label') || btn.getAttribute('title'),
                    siblings
                };
            })()`);
            assert.ok(btnBox, 'Expected a visible .v339-icon-btn on computer');

            // Hover real button
            await pc.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: btnBox.x, y: btnBox.y });
            await wait(250);
            const hoverCheck = await pc.ev(`(() => {
                const btn = document.getElementById(${JSON.stringify(btnBox.id)});
                const tip = document.getElementById('v339-icon-tooltip');
                const tr = tip ? tip.getBoundingClientRect() : null;
                const br = btn.getBoundingClientRect();
                const siblings = [...btn.parentElement.children].map(ch => ({ t: ch.tagName, l: ch.getBoundingClientRect().left, top: ch.getBoundingClientRect().top }));
                return {
                    hoverMedia: {
                        hover: matchMedia('(hover: hover)').matches,
                        fine: matchMedia('(pointer: fine)').matches,
                        coarse: matchMedia('(pointer: coarse)').matches
                    },
                    open: !!(tip && tip.classList.contains('is-open')),
                    text: tip ? tip.textContent : '',
                    hasNativeTitle: btn.hasAttribute('title'),
                    ariaLabel: btn.getAttribute('aria-label'),
                    tipRect: tr ? { left: tr.left, right: tr.right, top: tr.top, bottom: tr.bottom } : null,
                    btnRect: { left: br.left, right: br.right, top: br.top, bottom: br.bottom },
                    siblings
                };
            })()`);
            assert.strictEqual(hoverCheck.open, true, `Tooltip must open on mouse hover over .v339-icon-btn (${JSON.stringify(hoverCheck.hoverMedia)}, btn=${JSON.stringify(btnBox)})`);
            assert.strictEqual(hoverCheck.text, btnBox.label, 'Tooltip text must match Hebrew aria-label/title');
            assert.strictEqual(hoverCheck.hasNativeTitle, false, 'Native title must be removed while tooltip is open');
            assert.strictEqual(hoverCheck.ariaLabel, btnBox.label, 'Accessible aria-label must stay set');
            assert.deepStrictEqual(hoverCheck.siblings, btnBox.siblings, 'Tooltip must not shift neighboring buttons');
            assert(hoverCheck.tipRect.left >= 0 && hoverCheck.tipRect.right <= 1366 && hoverCheck.tipRect.top >= 0 && hoverCheck.tipRect.bottom <= 768, 'Tooltip must stay inside viewport');

            // Capture Task 2 computer screenshot while hovered over real .v339-icon-btn
            await pc.shot('task2_computer.png');

            // Verify immediate click works with zero delay + test all 4 edges + keyboard Tab + Escape + reduced motion
            await pc.ev(`(() => {
                window._v339ClickCount = 0;
                const wrap = document.createElement('div');
                wrap.id = 'qa-edge-btns';
                [
                    ['qa-e-tl', 'top:2px;left:2px;', 'שמאל למעלה'],
                    ['qa-e-tr', 'top:2px;right:2px;', 'ימין למעלה'],
                    ['qa-e-bl', 'bottom:2px;left:2px;', 'שמאל למטה'],
                    ['qa-e-br', 'bottom:2px;right:2px;', 'ימין למטה']
                ].forEach(([id, pos, title]) => {
                    const b = document.createElement('button');
                    b.id = id;
                    b.type = 'button';
                    b.className = 'btn btn-sm btn-outline v339-icon-btn';
                    b.style.cssText = 'position:fixed;z-index:2147483000;' + pos;
                    b.setAttribute('title', title);
                    b.textContent = '★';
                    b.addEventListener('click', () => { window._v339ClickCount++; });
                    wrap.appendChild(b);
                });
                document.body.appendChild(wrap);
            })()`);

            for (const eid of ['qa-e-tl', 'qa-e-tr', 'qa-e-bl', 'qa-e-br']) {
                const pos = await pc.ev(`(() => { const r = document.getElementById('${eid}').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
                await pc.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x, y: pos.y });
                await wait(120);
                const r = await pc.ev(`(() => { const t = document.getElementById('v339-icon-tooltip').getBoundingClientRect(); return { left: t.left, right: t.right, top: t.top, bottom: t.bottom, open: document.getElementById('v339-icon-tooltip').classList.contains('is-open'), text: document.getElementById('v339-icon-tooltip').textContent }; })()`);
                assert.strictEqual(r.open, true, `${eid}: tooltip must open`);
                assert(r.left >= 0 && r.right <= 1366 && r.top >= 0 && r.bottom <= 768, `${eid}: tooltip clipped at edge: ${JSON.stringify(r)}`);
            }

            // Click fires immediately
            const clickPos = await pc.ev(`(() => { const r = document.getElementById('qa-e-tl').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
            await pc.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: clickPos.x, y: clickPos.y });
            await pc.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: clickPos.x, y: clickPos.y, button: 'left', clickCount: 1 });
            await pc.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: clickPos.x, y: clickPos.y, button: 'left', clickCount: 1 });
            assert.strictEqual(await pc.ev(`window._v339ClickCount`), 1, 'Click on .v339-icon-btn must fire immediately');

            // Move mouse away, then focus via keyboard Tab
            await pc.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 600, y: 400 });
            await wait(120);
            await pc.ev(`document.getElementById('qa-e-tr').focus()`);
            await wait(120);
            const focusCheck = await pc.ev(`({
                open: document.getElementById('v339-icon-tooltip').classList.contains('is-open'),
                text: document.getElementById('v339-icon-tooltip').textContent
            })`);
            assert.strictEqual(focusCheck.open, true, 'Tooltip must open on keyboard focus');
            assert.strictEqual(focusCheck.text, 'ימין למעלה', 'Focus tooltip must show Hebrew title');

            // Escape closes tooltip
            await pc.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
            await pc.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
            await wait(100);
            assert.strictEqual(await pc.ev(`document.getElementById('v339-icon-tooltip').classList.contains('is-open')`), false, 'Escape must hide tooltip');

            // Reduced motion disables transition
            await pc.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
            await wait(100);
            const td = await pc.ev(`getComputedStyle(document.getElementById('v339-icon-tooltip')).transitionDuration`);
            assert.strictEqual(td, '0s', `Reduced motion must disable tooltip transition, got ${td}`);
            await pc.ev(`document.getElementById('qa-edge-btns').remove()`);
            // ============================================================
            // Order by course, the time filter, focus mode and moving a task between devices
            // ============================================================
            const week = await pc.ev(`(() => {
                const now = new Date(2026, 11, 28, 15, 0), on = (d, status) => ({ task: { status: status || 'not_started' }, dueTime: Date.parse(d) }); // a Monday
                const which = (d, status) => ['late', 'this_week', 'next_week'].filter(r => isTaskInTimeRange(on(d, status), r, now)).join();
                return { sat: which('2026-12-26'), satDone: which('2026-12-26', 'done'), sun: which('2026-12-27'), sunSubmitted: which('2026-12-27', 'submitted'), today: which('2026-12-28 10:00'), thisSat: which('2027-01-02 23:59'), nextSun: which('2027-01-03'), nextSat: which('2027-01-09 23:59'), after: which('2027-01-10'), none: ['late', 'this_week', 'next_week', 'all'].filter(r => isTaskInTimeRange({ task: {}, dueTime: Infinity }, r, now)).join() };
            })()`);
            assert.deepStrictEqual(week, { sat: 'late', satDone: '', sun: 'late,this_week', sunSubmitted: 'this_week', today: 'this_week', thisSat: 'this_week', nextSun: 'next_week', nextSat: 'next_week', after: '', none: 'all' }, 'Weeks run Sunday to Saturday, and only open tasks are late');

            const pair = await pc.ev(`(() => {
                const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
                const make = (id, title, due, more) => Object.assign({ id, title, type: 'hw', source: 'moodle', status: 'not_started', completed: false, dueDate: day(due) }, more);
                const other = Object.values(gameState.courses).find(c => c.code !== '034035' && c.name);
                const thermo = gameState.courses['034035']; thermo.name = 'תרמודינמיקה 1'; other.name = 'אלגברה לבדיקה'; Object.assign(other, { status: 'active', semester: 3, grade: null, isBinaryPass: false, isExempt: false });
                thermo.tasks = [make('x_late', 'משימה ראשונה', -20), make('x_late_done', 'משימה שנייה', -21, { status: 'done', completed: true }), make('x_far', 'משימה שלישית', 40)];
                other.tasks = [make('y_soon', 'עבודה א', 30), make('y_pinned', 'עבודה ב', 50, { pinned: true })];
                gameState.userTaskOverrides = {}; saveState(); setActiveMainTab('tasks'); pick('notion-task-sort', 'default');
                return other.code;
            })()`);
            assert.deepStrictEqual(await pc.ev(`shown()`), ['y_pinned', 'x_late', 'y_soon', 'x_far', 'x_late_done'], 'The usual order changed');
            await pc.ev(`pick('notion-task-sort', 'course')`);
            const byCourse = ['y_pinned', 'y_soon', 'x_late', 'x_far', 'x_late_done'];
            assert.deepStrictEqual(await pc.ev(`shown()`), byCourse, 'By course: names in order, and inside each course pinned, open by date, finished');
            await pc.ev(`document.querySelector('.notion-task-controls').scrollIntoView({ block: 'start', behavior: 'instant' })`);
            await pc.shot('by_course_computer.png');

            // Focus mode still shows only the next task of each kind, whatever the order
            for (const order of ['course', 'last_change']) {
                await pc.ev(`pick('notion-task-sort', '${order}'); document.getElementById('notion-focus-toggle-btn').classList.add('active'); renderNotionTasksTable()`);
                assert.strictEqual(await pc.ev(`shown().includes('x_far')`), false, `Focus mode is on but does nothing in the order ${order}`);
                await pc.ev(`document.getElementById('notion-focus-toggle-btn').classList.remove('active'); renderNotionTasksTable()`);
            }

            // The time filter works together with the order, and says so when nothing is left
            await pc.ev(`pick('notion-task-sort', 'course'); pick('notion-task-time', 'late')`);
            assert.deepStrictEqual(await pc.ev(`shown()`), ['x_late'], 'Late shows only open tasks from the past');
            await pc.ev(`toggleTaskStatusInState('034035', 'x_late', 'done'); renderNotionTasksTable()`);
            assert(await pc.ev(`document.getElementById('notion-tasks-table-body').innerText.includes('אין משימות באיחור')`), 'An empty time filter must say what is empty');
            await pc.ev(`document.querySelector('.notion-empty-time button').click()`);
            assert.strictEqual(await pc.ev(`shown().length + document.getElementById('notion-task-time').value`), '5all', 'The button must bring every time back');

            // The order is remembered; the time filter is not, so no task seems lost the next day
            await pc.ev(`pick('notion-task-time', 'late'); saveState()`);
            await pc.loadApp(null);
            await pc.ev(`setActiveMainTab('tasks')`);
            assert.strictEqual(await pc.ev(`document.getElementById('notion-task-sort').value + ' ' + document.getElementById('notion-task-time').value`), 'course all', 'After reopening');

            // A task moved here must not come back in its old course from a device that did not hear of it, in both directions
            const homes = await pc.ev(`(() => {
                const out = [], where = () => [...new Set(Object.values(gameState.courses))].flatMap(c => (c.tasks || []).filter(t => t.id === 'x_far').map(() => c.code));
                for (const [from, to] of [['034035', '${pair}'], ['${pair}', '034035']]) {
                    const older = JSON.parse(JSON.stringify(gameState));
                    window.selectedTasksMap = new Map([['m', { courseCode: from, taskId: 'x_far' }]]); executeMoveTasksToCourse(to);
                    window.AuthSync.mergeCopyFromDevice(older, null); out.push(where());
                }
                return out;
            })()`);
            assert.deepStrictEqual(homes, [[pair], ['034035']], 'A moved task must be in one course only');

            // Renaming a task on one device must not wipe the date that another device set for it
            const joined = await pc.ev(`(() => {
                const other = JSON.parse(JSON.stringify(gameState));
                other.userTaskOverrides.x_far = { dueDate: '2027-02-05', dueDateLocked: true, dueDateUpdatedAt: 1000, updatedAt: 1000 };
                gameState.userTaskOverrides.x_far = { title: 'שם חדש', titleUpdatedAt: 2000, updatedAt: 2000 }; saveState();
                window.AuthSync.mergeCopyFromDevice(other, null); const o = gameState.userTaskOverrides.x_far; return [o.title, o.dueDate, o.dueDateUpdatedAt];
            })()`);
            assert.deepStrictEqual(joined, ['שם חדש', '2027-02-05', 1000], 'Both changes must stay after a sync');

            // An old backup keeps the time a task was finished, even when this device has none
            const kept = await pc.ev(`(() => { const c = JSON.parse(JSON.stringify(gameState)), find = s => s.courses['034035'].tasks.find(t => t.id === 'x_late_done'); find(c).completedAt = 5000; delete find(gameState).completedAt; delete find(gameState).statusUpdatedAt; window.setGlobalGameState(c); return find(gameState).completedAt; })()`);
            assert.strictEqual(kept, 5000, 'A real completion time was removed');

            console.log('✓ computer: Task 1 + Task 2 checks passed');
        } finally {
            await pc.cleanup();
        }

        // ============================================================
        // PART B2: TABLET (768x1024, touch device)
        // ============================================================
        const tab = await createSession(site, BASE_PORT + 1, 'tablet', { width: 768, height: 1024, mobile: true, touch: true });
        try {
            await tab.loadApp(seed);
            await tab.ev(`setActiveMainTab('tasks')`);
            await wait(400);
            const visible = await tab.ev(`document.getElementById('notion-task-sort').getBoundingClientRect().height >= 44`);
            assert.strictEqual(visible, true, 'Tablet sort button must be visible and touch-sized (>= 44px)');
            await tab.ev(`pick('notion-task-sort', 'last_change')`);
            await wait(250);
            const tabletIds = await tab.ev(`[...document.querySelectorAll('#notion-tasks-table-body tr[data-task-id]')].map(r => r.dataset.taskId)`);
            assert.deepStrictEqual(tabletIds, ['t_done_newest', 't_open_title', 't_done_grade', 't_open_note', 't_open_due', 't_no_time_open', 't_no_time_done'], 'Tablet last_change order mismatch');
            console.log('✓ tablet: Task 1 checks passed');
        } finally {
            await tab.cleanup();
        }

        // ============================================================
        // PART C: PHONE (390x844, touch screen)
        // ============================================================
        const ph = await createSession(site, BASE_PORT + 2, 'phone', { width: 390, height: 844, mobile: true, touch: true });
        try {
            await ph.loadApp(seed);
            await ph.ev(`setActiveMainTab('tasks')`);
            await wait(500);

            // Default sort keeps phone group rows and hides last-changed labels
            assert(await ph.ev(`document.querySelectorAll('.phone-group-row').length > 0`), 'Phone default sort must keep group headers');
            assert.strictEqual(await ph.ev(`document.querySelectorAll('.phone-due-cell.is-last-change-cell').length`), 0, 'Phone default sort must not show last-change labels');

            // Switch to "שינוי אחרון"
            await ph.ev(`pick('notion-task-sort', 'last_change')`);
            await wait(300);
            const phInfo = await ph.ev(`(() => {
                const rows = [...document.querySelectorAll('#notion-tasks-table-body tr[data-task-id]')];
                return {
                    ids: rows.map(r => r.dataset.taskId),
                    groupRows: document.querySelectorAll('.phone-group-row').length,
                    overflow: rows.some(r => { const b = r.getBoundingClientRect(); return b.left < 0 || b.right > innerWidth + 1; }),
                    lastCellText: rows.map(r => (r.querySelector('.phone-due-cell') || {}).innerText || '')
                };
            })()`);
            assert.deepStrictEqual(phInfo.ids, ['t_done_newest', 't_open_title', 't_done_grade', 't_open_note', 't_open_due', 't_no_time_open', 't_no_time_done'], 'Phone last_change order mismatch');
            assert.strictEqual(phInfo.groupRows, 0, 'Phone last_change sort must show open and finished together without group headers');
            assert.strictEqual(phInfo.overflow, false, 'Phone rows must not overflow viewport width');
            assert(phInfo.lastCellText[5].includes('לא שונה'), `Phone untimestamped row must show לא שונה, got: ${phInfo.lastCellText[5]}`);

            // Capture screenshot for Task 1 (phone) scrolled directly to the sort bar and task cards
            await ph.ev(`document.querySelector('.notion-task-controls').scrollIntoView({ block: 'start', behavior: 'instant' });`);
            await wait(250);
            await ph.shot('task1_phone.png');

            // By course: one group with the course's name, and both controls in one line that a finger can hit
            const phCourse = await ph.ev(`(() => { pick('notion-task-sort', 'course'); const boxes = [...document.querySelectorAll('.notion-task-controls select')].map(s => s.getBoundingClientRect());
                return { groups: [...document.querySelectorAll('.phone-group-row h3')].map(h => h.innerText.trim()), rows: shown().length, line: Math.abs(boxes[0].top - boxes[1].top) < 2, high: boxes.every(b => b.height >= 44 && b.left >= 0 && b.right <= innerWidth) }; })()`);
            assert(phCourse.groups.length === 1 && /7$/.test(phCourse.groups[0]) && phCourse.rows === 7, `Phone groups by course: ${JSON.stringify(phCourse)}`);
            assert(phCourse.line && phCourse.high, 'The two controls must share one line and be 44 px high');
            await wait(250);
            await ph.shot('by_course_phone.png');

            // Verify Task 2 does NOTHING on touch screens (check before and after tapping a .v339-icon-btn)
            await ph.ev(`setActiveMainTab('study')`);
            await wait(500);
            const hasPhoneBtn = await ph.ev(`Boolean([...document.querySelectorAll('.v339-icon-btn')].find(el => {
                const r = el.getBoundingClientRect();
                return r.width > 0 && r.height > 0 && el.getAttribute('title');
            }))`);
            if (!hasPhoneBtn) {
                await ph.ev(`const enter = document.querySelector('[data-v333-enter-course]'); if (enter) enter.click();`);
                await wait(500);
            }
            const touchBtn = await ph.ev(`(() => {
                const btn = [...document.querySelectorAll('.v339-icon-btn')].find(el => {
                    const r = el.getBoundingClientRect();
                    return r.width > 0 && r.height > 0 && el.getAttribute('title');
                });
                if (!btn) return null;
                btn.id = btn.id || 'qa-phone-icon-btn';
                const r = btn.getBoundingClientRect();
                return { id: btn.id, title: btn.getAttribute('title'), x: r.left + r.width / 2, y: r.top + r.height / 2 };
            })()`);
            if (touchBtn) {
                await ph.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: touchBtn.x, y: touchBtn.y, id: 1 }] });
                await wait(50);
                await ph.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
                await wait(200);
                const touchTip = await ph.ev(`(() => {
                    const tip = document.getElementById('v339-icon-tooltip');
                    const btn = document.getElementById(${JSON.stringify(touchBtn.id)});
                    return { exists: !!tip, open: !!(tip && tip.classList.contains('is-open')), existsBtn: !!btn, title: btn ? btn.getAttribute('title') : null };
                })()`);
                assert.strictEqual(touchTip.open, false, 'Tooltip must never open on touch screens');
                assert.strictEqual(touchTip.exists, false, 'Tooltip element should not even be created on touch screens');
                if (touchTip.existsBtn) {
                    assert.strictEqual(touchTip.title, touchBtn.title, 'Touch screens must keep button title untouched');
                }
            }
            console.log('✓ phone: Task 1 + Task 2 touch-isolation checks passed');
        } finally {
            await ph.cleanup();
        }

        console.log('All sort_and_icon_names checks passed');
    } finally {
        server.close();
    }
})().catch(err => {
    console.error('✗', err && err.stack ? err.stack : err);
    process.exit(1);
});
