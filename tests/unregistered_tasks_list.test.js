// Task list display-only filter for completed and unregistered current-semester courses:
// - Hides tasks from non-active, non-completed courses in the current semester when another course is active.
// - Shows one line below the list ("X משימות מקורסים ... מוסתרות · הצג") that says which courses, including when the list is empty.
// - Completed courses are hidden too, also with no active course, except a Moed B/C exam that has not passed; search, "all semesters", "הצג", and no-active-course keep tasks visible.
// - Never deletes or modifies tasks, grades, or dates.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { spawn } = require('child_process');

const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome'
].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }

const TYPES = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.webp': 'image/webp'
};

const BASE_PORT = +process.env.TEST_PORT || (14700 + (process.pid % 200));

function buildFixture() {
    const t = (id, title, extra = {}) => ({
        id,
        title,
        type: 'hw',
        source: 'manual',
        status: 'not_started',
        completed: false,
        dueDate: '2027-01-15',
        xp: 50,
        ...extra
    });
    return {
        studentName: 'Test Student',
        currentActiveSemester: 3,
        semesterGuardMode: 'unlocked',
        credits: 0,
        completedCourses: 0,
        courses: {
            'ACT1': {
                code: 'ACT1',
                name: 'קורס פעיל א',
                semester: 3,
                credits: 3,
                status: 'active',
                prerequisites: [],
                tasks: [
                    t('act1_t1', 'גיליון פעיל 1', { dueDate: '2027-01-12' }),
                    t('act1_t2', 'גיליון פעיל 2', { dueDate: '2027-01-14', status: 'in_progress' })
                ]
            },
            'ACT2': {
                code: 'ACT2',
                name: 'קורס פעיל ב',
                semester: 3,
                credits: 3,
                status: 'active',
                prerequisites: [],
                tasks: [
                    t('act2_t1', 'תרגיל לביטול 1', { dueDate: '2027-01-16' }),
                    t('act2_t2', 'תרגיל לביטול 2', { dueDate: '2027-01-18', status: 'done', completed: true, grade: 92 }),
                    t('act2_t3', 'מטלה ייחודית לחיפוש', { dueDate: '2027-01-20' })
                ]
            },
            'COMP1': {
                code: 'COMP1',
                name: 'קורס שהושלם א',
                semester: 3,
                credits: 3,
                status: 'mastered',
                grade: 90,
                prerequisites: [],
                tasks: [
                    t('comp1_done', 'עבודה שהושלמה', { status: 'done', completed: true, grade: 90, dueDate: '2027-01-05' }),
                    t('comp1_mb', 'מועד ב שיפור ציון', { type: 'exam', isMoedB: true, status: 'not_started', dueDate: '2027-02-20' })
                ]
            },
            'COMP2': {
                code: 'COMP2',
                name: 'קורס עם ציון עובר',
                semester: 3,
                credits: 2,
                status: 'available',
                grade: 88,
                prerequisites: [],
                tasks: [
                    t('comp2_done', 'דוח מעבדה שהוגש', { status: 'submitted', completed: true, grade: 88, dueDate: '2027-01-06' })
                ]
            },
            'LOCK1': {
                code: 'LOCK1',
                name: 'קורס נעול נוכחי',
                semester: 3,
                credits: 2,
                status: 'locked',
                prerequisites: ['MISSING_PREREQ'],
                tasks: [
                    t('lock1_t1', 'תרגיל קורס נעול', { dueDate: '2027-01-22' })
                ]
            }
        }
    };
}

async function runOnDevice(site, port, label, opts) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-unreg-'));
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
        await wait(400);
        try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 }); } catch {}
    };

    try {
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
            if (r.exceptionDetails) throw new Error(`${label}: ${e}: ${JSON.stringify(r.exceptionDetails.exception)}`);
            return r.result && r.result.value;
        };
        const until = async (e, what, tries = 80) => {
            for (let i = 0; i < tries; i++) {
                if (await ev(e).catch(() => false)) return;
                await wait(200);
            }
            throw new Error(`${label}: ${what}`);
        };
        const tapEl = async selector => {
            const pt = await ev(`(() => {
                const el = document.querySelector(${JSON.stringify(selector)});
                if (!el) return null;
                el.scrollIntoView({ block: 'center', behavior: 'instant' });
                const r = el.getBoundingClientRect();
                return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
            })()`);
            assert.ok(pt && pt.w > 0 && pt.h > 0, `${label}: ${selector} is not tappable`);
            if (opts.touch) {
                await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pt.x, y: pt.y, id: 1 }] });
                await wait(40);
                await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            } else {
                await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
                await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
                await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
            }
        };
        const shot = async name => {
            if (!process.env.SHOTS) return;
            fs.mkdirSync(process.env.SHOTS, { recursive: true });
            const res = await send('Page.captureScreenshot', { format: 'png' });
            fs.writeFileSync(path.join(process.env.SHOTS, name), Buffer.from(res.data, 'base64'));
        };

        await send('Network.enable');
        await send('Network.setBlockedURLs', {
            urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*', '*technion-sap-info-fetcher*', '*raw.githubusercontent.com*', '*semestero.me*']
        });
        await send('Network.setBypassServiceWorker', { bypass: true });
        await send('Page.enable');
        await send('Emulation.setDeviceMetricsOverride', {
            width: opts.width,
            height: opts.height,
            deviceScaleFactor: opts.touch ? 2 : 1,
            mobile: opts.mobile
        });
        await send('Emulation.setTouchEmulationEnabled', { enabled: opts.touch, maxTouchPoints: opts.touch ? 5 : 0 });
        await send('Emulation.setUserAgentOverride', {
            userAgent: opts.touch
                ? 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'
                : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
        });

        const fixtureJson = JSON.stringify(JSON.stringify(buildFixture()));
        await send('Page.addScriptToEvaluateOnNewDocument', {
            source: `
                navigator.serviceWorker.register = () => new Promise(() => {});
                sessionStorage.setItem('ast_auth_prompt_dismissed', 'true');
                localStorage.setItem('ast_onboarding_shown', 'true');
                localStorage.setItem('ast_whats_new_seen', '99.0.0');
                localStorage.setItem('ast_user_state_guest', ${fixtureJson});
                localStorage.removeItem('semestero_notion_filters_v1');
            `
        });

        const openTasksTab = async () => {
            await send('Page.navigate', { url: `${site}/index.html?qa_unreg=${port}` });
            await until(
                `document.readyState === 'complete' && typeof setActiveMainTab === 'function' && typeof unregisterCourse === 'function' && typeof renderNotionTasksTable === 'function' && !!gameState?.courses?.ACT1`,
                'app did not load fixture'
            );
            await ev(`
                document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'));
                gameState.semesterGuardMode = 'unlocked';
                gameState.currentActiveSemester = 3;
                // Keep only semester 3 checked in the popover to mirror default current-semester view
                const semCbs = document.querySelectorAll('#notion-semester-filter-popover .notion-sem-opt-cb');
                semCbs.forEach(cb => { cb.checked = Number(cb.getAttribute('data-sem')) === 3; });
                if (typeof updateSemesterFilterSummary === 'function') updateSemesterFilterSummary();
                // Ensure all status and type filters are checked for clean baseline
                document.querySelectorAll('#notion-status-filter-popover input[type="checkbox"], #notion-type-filter-popover input[type="checkbox"]').forEach(cb => { cb.checked = true; });
                setActiveMainTab('tasks');
                renderNotionTasksTable();
            `);
            await until(`document.querySelectorAll('#notion-tasks-table-body tr[data-task-id]').length >= 2`, 'task rows did not render');
        };

        const rowCodes = () => ev(`Array.from(document.querySelectorAll('#notion-tasks-table-body tr[data-task-id]')).map(r => r.getAttribute('data-course-code') + ':' + r.getAttribute('data-task-id'))`);
        const lineInfo = () => ev(`(() => {
            const el = document.getElementById('notion-hidden-unregistered-line');
            const wrap = document.querySelector('.notion-table-wrapper');
            if (!el || !wrap) return null;
            const visible = !el.hidden && el.offsetParent !== null;
            const text = el.innerText.replace(/\\s+/g, ' ').trim();
            const below = visible ? (el.getBoundingClientRect().top >= wrap.getBoundingClientRect().bottom - 2) : false;
            return { visible, text, below };
        })()`);
        const snapshotData = () => ev(`JSON.stringify({
            act2Tasks: gameState.courses.ACT2.tasks.map(t => ({ id: t.id, title: t.title, status: t.status, grade: t.grade, dueDate: t.dueDate })),
            comp1Tasks: gameState.courses.COMP1.tasks.map(t => ({ id: t.id, status: t.status, grade: t.grade, dueDate: t.dueDate })),
            lock1Tasks: gameState.courses.LOCK1.tasks.map(t => ({ id: t.id, status: t.status, dueDate: t.dueDate }))
        })`);

        await openTasksTab();
        const initialRows = await rowCodes();
        const initialData = await snapshotData();
        const initialOpen = await ev(`gameState.openTasks`);

        // Verify baseline: ACT1 (2), ACT2 (3), COMP1's Moed B visible; COMP1's homework, COMP2 (1) and LOCK1 (1) hidden
        assert.ok(initialRows.includes('LOCK1:lock1_t1') === false, `${label}: locked course task should be hidden when active courses exist`);
        assert.ok(!initialRows.includes('COMP1:comp1_done'), `${label}: completed course done task should be hidden`);
        assert.ok(initialRows.includes('COMP1:comp1_mb'), `${label}: completed course Moed B exam should stay visible`);
        assert.ok(!initialRows.includes('COMP2:comp2_done'), `${label}: passing-grade course done task should be hidden`);
        assert.ok(initialRows.includes('ACT1:act1_t1') && initialRows.includes('ACT2:act2_t1'), `${label}: both active courses should be visible`);

        const lineBefore = await lineInfo();
        assert.equal(lineBefore.visible, true, `${label}: hidden line should show for LOCK1, COMP1 and COMP2`);
        assert.equal(lineBefore.below, true, `${label}: hidden line must sit below the task list`);
        assert.equal(lineBefore.text, '3 משימות מקורסים שהושלמו או שאינך רשום אליהם מוסתרות · הצג', `${label}: unexpected initial hidden line text: ${lineBefore.text}`);

        // 1. Unregister ACT2 while ACT1 is still active: tasks leave list, line updates to 6 (3 ACT2 + 1 LOCK1 + 2 completed), open count drops by 2
        await ev(`new MutationObserver(l => l.forEach(m => m.addedNodes.forEach(n => { if (n.classList?.contains('ast-toast')) n.dispatchEvent(new MouseEvent('mouseenter')); }))).observe(document.body, { childList: true, subtree: true });`);
        await ev(`unregisterCourse('ACT2'); document.getElementById('course-modal')?.classList.remove('active');`);
        await until(`(document.getElementById('notion-hidden-unregistered-line')?.innerText || '').includes('6 ')`, 'hidden line did not update after unregister');

        const afterUnregRows = await rowCodes();
        assert.ok(!afterUnregRows.some(k => k.startsWith('ACT2:')), `${label}: ACT2 tasks must leave the list after unregister`);
        assert.ok(afterUnregRows.some(k => k.startsWith('ACT1:')), `${label}: ACT1 tasks must remain`);
        assert.ok(!afterUnregRows.includes('COMP1:comp1_done') && afterUnregRows.includes('COMP1:comp1_mb'), `${label}: only the Moed B of a completed course must remain after unregister`);
        assert.ok(!afterUnregRows.includes('COMP2:comp2_done'), `${label}: passing-grade course task must stay hidden after unregister`);

        const afterUnregOpen = await ev(`gameState.openTasks`);
        const afterUnregStat = await ev(`Number((document.getElementById('stat-open-tasks')?.innerText || '').trim())`);
        assert.equal(afterUnregOpen, initialOpen - 2, `${label}: openTasks should drop by 2`);
        assert.equal(afterUnregStat, initialOpen - 2, `${label}: #stat-open-tasks should drop by 2`);

        const lineAfterUnreg = await lineInfo();
        assert.equal(lineAfterUnreg.visible, true, `${label}: hidden line must be visible`);
        assert.equal(lineAfterUnreg.below, true, `${label}: hidden line must be below list`);
        assert.equal(lineAfterUnreg.text, '6 משימות מקורסים שהושלמו או שאינך רשום אליהם מוסתרות · הצג', `${label}: wrong text after unregister: ${lineAfterUnreg.text}`);

        // Capture screenshot of the new line (scrolled cleanly into view above bottom nav)
        await ev(`(() => {
            document.querySelectorAll('.ast-toast').forEach(t => { t.dataset._origDisplay = t.style.display; t.style.display = 'none'; });
            const el = document.getElementById('notion-hidden-unregistered-line');
            el.scrollIntoView({ block: 'center', behavior: 'instant' });
        })()`);
        await wait(250);
        await shot(opts.shotName);
        await ev(`document.querySelectorAll('.ast-toast').forEach(t => { t.style.display = t.dataset._origDisplay || ''; });`);

        // Verify saved data is completely untouched
        assert.equal(await snapshotData(), initialData, `${label}: unregister mutated tasks, grades, or dates`);

        // Verify hidden count respects other filters (unchecking 'done' drops the 3 done tasks from the hidden count: 6 -> 3, all unregistered)
        await ev(`(() => {
            const doneCb = document.querySelector('#notion-status-filter-popover input[value="done"], #notion-status-filter-popover .notion-status-opt-cb[data-status="done"]');
            if (doneCb) { doneCb.checked = false; doneCb.dispatchEvent(new Event('change')); }
            renderNotionTasksTable();
        })()`);
        const hasDoneCb = await ev(`Boolean(document.querySelector('#notion-status-filter-popover input[value="done"], #notion-status-filter-popover .notion-status-opt-cb[data-status="done"]'))`);
        if (hasDoneCb) {
            const filteredLine = await lineInfo();
            assert.equal(filteredLine.text, '3 משימות מקורסים שאינך רשום אליהם מוסתרות · הצג', `${label}: hidden count should exclude filtered-out done task`);
            await ev(`(() => {
                const doneCb = document.querySelector('#notion-status-filter-popover input[value="done"], #notion-status-filter-popover .notion-status-opt-cb[data-status="done"]');
                if (doneCb) { doneCb.checked = true; doneCb.dispatchEvent(new Event('change')); }
                renderNotionTasksTable();
            })()`);
        }

        // Verify search shows hidden tasks and hides the line
        await ev(`(() => { const s = document.getElementById('search-tasks'); s.value = 'ייחודית'; s.dispatchEvent(new Event('input')); renderNotionTasksTable(); })()`);
        const searchRows = await rowCodes();
        assert.deepEqual(searchRows, ['ACT2:act2_t3'], `${label}: search should show hidden ACT2 task`);
        assert.equal((await lineInfo()).visible, false, `${label}: hidden line must hide during search`);
        await ev(`(() => { const s = document.getElementById('search-tasks'); s.value = ''; s.dispatchEvent(new Event('input')); renderNotionTasksTable(); })()`);
        assert.equal((await lineInfo()).visible, true, `${label}: hidden line must return after clearing search`);

        // Verify "all semesters" shows hidden tasks and hides the line
        await ev(`(() => {
            document.querySelectorAll('#notion-semester-filter-popover .notion-sem-opt-cb').forEach(cb => { cb.checked = true; });
            if (typeof updateSemesterFilterSummary === 'function') updateSemesterFilterSummary();
            renderNotionTasksTable();
        })()`);
        const allSemRows = await rowCodes();
        assert.ok(['ACT2:act2_t1', 'LOCK1:lock1_t1', 'COMP1:comp1_done', 'COMP2:comp2_done'].every(k => allSemRows.includes(k)), `${label}: all semesters must show hidden tasks`);
        assert.equal((await lineInfo()).visible, false, `${label}: hidden line must hide on all semesters`);
        await ev(`(() => {
            document.querySelectorAll('#notion-semester-filter-popover .notion-sem-opt-cb').forEach(cb => { cb.checked = Number(cb.getAttribute('data-sem')) === 3; });
            if (typeof updateSemesterFilterSummary === 'function') updateSemesterFilterSummary();
            renderNotionTasksTable();
        })()`);
        assert.equal((await lineInfo()).visible, true, `${label}: hidden line must return when leaving all semesters`);

        // Verify undo ("החזר רישום") restores ACT2 tasks, open count, and drops line back to 3 (LOCK1 and the completed courses)
        await tapEl('.ast-toast-action');
        await until(`document.querySelectorAll('#notion-tasks-table-body tr[data-course-code="ACT2"]').length === 3`, 'undo did not restore ACT2 tasks');
        assert.equal(await ev(`gameState.openTasks`), initialOpen, `${label}: undo did not restore openTasks`);
        assert.equal((await lineInfo()).text, '3 משימות מקורסים שהושלמו או שאינך רשום אליהם מוסתרות · הצג', `${label}: line should drop back to 3 after undo`);

        // Verify tapping "הצג" reveals hidden tasks immediately, and reload resets it
        await ev(`document.querySelectorAll('.ast-toast').forEach(t => t.remove());`);
        await tapEl('#notion-hidden-unregistered-line');
        await until(`document.querySelectorAll('#notion-tasks-table-body tr[data-course-code="LOCK1"]').length === 1`, 'tapping הצג did not show LOCK1');
        assert.ok((await rowCodes()).includes('COMP1:comp1_done'), `${label}: הצג must show the tasks of completed courses too`);
        assert.equal((await lineInfo()).visible, false, `${label}: hidden line must hide after clicking הצג`);

        // Reload resets "הצג"
        await openTasksTab();
        assert.ok(!(await rowCodes()).includes('LOCK1:lock1_t1'), `${label}: reload should hide unregistered tasks again`);
        assert.equal((await lineInfo()).visible, true, `${label}: line should reappear after reload`);

        // Empty list still shows the hidden line
        await ev(`(() => {
            gameState.courses.ACT1.tasks = [];
            gameState.courses.COMP1.tasks = [];
            gameState.courses.COMP2.tasks = [];
            renderNotionTasksTable();
        })()`);
        const emptyLine = await lineInfo();
        assert.equal(emptyLine.visible, true, `${label}: hidden line must appear even when list is empty`);
        assert.equal(emptyLine.text, '1 משימות מקורסים שאינך רשום אליהם מוסתרות · הצג', `${label}: wrong empty-list hidden count`);

        // A finished course's Moed B or C stays until its day has passed; one without a date stays too. Its Moed A and homework are hidden.
        await ev(`(() => {
            const exam = (id, title, dueDate) => ({ id, title, type: 'exam', source: 'manual', status: 'done', completed: true, dueDate });
            const now = new Date(), day = n => { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
            gameState.courses.LOCK1.tasks = [];
            gameState.courses.COMP1.tasks = [exam('mb_today', "מועד ב' היום", day(0)), exam('ma_next', "מועד א", day(30))];
            gameState.courses.COMP2.tasks = [exam('mb_past', "מועד ב' שעבר", day(-1)), exam('mc_nodate', "מועד ג' מילואים", '')];
            renderNotionTasksTable();
        })()`);
        assert.deepEqual((await rowCodes()).sort(), ['COMP1:mb_today', 'COMP2:mc_nodate'].concat((await rowCodes()).filter(k => k.startsWith('ACT'))).sort(), `${label}: wrong exams of completed courses in the list`);
        assert.equal((await lineInfo()).text, '2 משימות מקורסים שהושלמו מוסתרות · הצג', `${label}: wrong line for completed courses only`);

        // No active course: keep tasks visible and line hidden (including after unregistering the ONLY active course)
        await ev(`(() => {
            gameState.courses.ACT2.status = 'available';
            gameState.courses.LOCK1.tasks = [{ id: 'lock1_t1', title: 'תרגיל קורס נעול', type: 'hw', source: 'manual', status: 'not_started', completed: false, dueDate: '2027-01-22' }];
            unregisterCourse('ACT1');
            renderNotionTasksTable();
        })()`);
        const noActiveRows = await rowCodes();
        assert.ok(noActiveRows.includes('LOCK1:lock1_t1'), `${label}: with no active courses, unregistered tasks must stay in the list`);
        assert.ok(!noActiveRows.includes('COMP2:mb_past'), `${label}: completed courses must stay hidden with no active course`);
        assert.equal((await lineInfo()).text, '2 משימות מקורסים שהושלמו מוסתרות · הצג', `${label}: with no active courses, the line must count completed courses only`);

        console.log(`✓ ${label}: unregistered tasks filter, show line, counts, completed/locked, search, all semesters, undo, empty list, and no-active-course all passed`);
        ws.close();
    } finally {
        await cleanup();
    }
}

(async () => {
    const server = http.createServer((q, s) => {
        const cleanPath = decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$/, '/index.html');
        const file = path.join(ROOT, cleanPath);
        if (!file.startsWith(ROOT) || !fs.existsSync(file)) { s.writeHead(404); return s.end(); }
        s.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
        s.end(fs.readFileSync(file));
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const site = `http://127.0.0.1:${server.address().port}`;
    try {
        await runOnDevice(site, BASE_PORT, 'phone (390x844)', { width: 390, height: 844, mobile: true, touch: true, shotName: 'unregistered_line_phone.png' });
        await runOnDevice(site, BASE_PORT + 1, 'computer (1280x800)', { width: 1280, height: 800, mobile: false, touch: false, shotName: 'unregistered_line_computer.png' });
    } finally {
        server.close();
    }
})().catch(e => {
    console.error('✗', e.message);
    process.exit(1);
});
