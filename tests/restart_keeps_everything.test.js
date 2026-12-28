// Opens the app with 5 different student saves, restarts it twice, and checks that every course, task and plan entry is still there.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-restart-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

const base = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/sample_student_state.json'), 'utf8'));
const planItem = (code, name, type = 'mandatory', list = '', extra = {}) => ({ code, altCode: code.replace(/^0/, ''), name, credits: 1, type, list, prereqs: [], ...extra });
const task = (id, title, extra = {}) => ({ id, title, type: 'hw', source: 'manual', status: 'not_started', completed: false, dueDate: '2027-01-10', ...extra });
const course = (code, name, semester, extra = {}) => ({ code, name, credits: 1, semester, status: 'available', prerequisites: [], tasks: [], ...extra });
const plan = bySemester => [1, 2, 3, 4, 5, 6, 7, 8].map(n => ({ semester: n, name: 'סמסטר ' + n, courses: bySemester[n] || [] }));

const students = {
    'sports and humanities in semester 4': () => {
        const s = base();
        s.degreePlan = plan({
            4: [planItem('03940801', 'שחייה', 'sports', 'SPORTS'), planItem('03240500', 'קורס העשרה', 'humanities', 'MALAG'), planItem('03240269', 'קורס העשרה ב', 'humanities', 'MALAG')],
            5: [planItem('03940800', 'כושר גופני', 'sports', 'SPORTS')]
        });
        s.courses['03940800'] = course('03940800', 'כושר גופני', 5, { type: 'sports', tasks: [task('gym1', 'מבדק כושר')] });
        return s;
    },
    'sports course synced from SAP': () => { // SAP lists the codes of equal courses inside the record
        const s = base();
        s.degreePlan = plan({ 4: [planItem('03940805', 'יוגה', 'sports', 'SPORTS', { antiReqs: { equal: '03940800 03940801 03940808' } })] });
        s.courses['03940805'] = course('03940805', 'יוגה', 4, { type: 'sports' });
        return s;
    },
    'homework in Thermodynamics 1 and Scientific Computing': () => {
        const s = base();
        Object.assign(s.courses['034035'], { status: 'active', tasks: [task('t1', 'תרגיל בית 3'), task('t2', 'גיליון 4'), task('t3', 'HW 5'), task('t4', 'מטלה 6')] });
        Object.assign(s.courses['034056'], { status: 'active', tasks: [task('c1', 'גיליון 7')] });
        return s;
    },
    'removed Solids 1, Chemistry Lab in semester 3': () => {
        const s = base(); delete s.courses['034028']; s.removedCourses = ['034028', '34028'];
        s.degreePlan = plan({ 3: [planItem('01250013', 'מעבדה בכימיה')] });
        Object.assign(s.courses['125013'], { semester: 3, status: 'available', grade: null, tasks: [] });
        return s;
    },
    'Creative Introduction and Hydrostatics': () => {
        const s = base(); s.degreePlan = plan({ 1: [planItem('00350026', 'מבוא יצירתי להנדסת מכונות')], 6: [planItem('00350044', 'הידרוסטטיקה')] });
        s.courses['035026'] = course('035026', 'מבוא יצירתי להנדסת מכונות', 1, { tasks: [task('i1', 'הגשת פרויקט')] });
        s.courses['035044'] = course('035044', 'הידרוסטטיקה', 6);
        // Older versions marked these two as removed for everybody
        s.removedCourses = ['035044', '035026', '35026'];
        return s;
    }
};

const problems = (before, after, shown) => {
    const out = [];
    for (const [code, c] of Object.entries(before.courses)) {
        const now = after.courses[code]; if (!now) { out.push(`course ${code} is gone`); continue; }
        if (now.semester !== c.semester) out.push(`course ${code} moved from semester ${c.semester} to ${now.semester}`);
        if ((now.grade ?? null) !== (c.grade ?? null)) out.push(`course ${code} grade ${c.grade} became ${now.grade}`);
        for (const t of (c.tasks || []).filter(t => t.source === 'manual')) if (!(now.tasks || []).some(x => x.id === t.id && x.title === t.title)) out.push(`task "${t.title}" in ${code} is gone`);
        for (const t of now.tasks || []) if (t.source === 'moodle' && !(c.tasks || []).some(x => x.id === t.id)) out.push(`task "${t.title}" in ${code} was invented`);
    }
    for (const code of before.removedCourses || []) if (after.courses[code] && !before.courses[code]) out.push(`removed course ${code} came back`);
    for (const sem of before.degreePlan || []) {
        const now = ((after.degreePlan || []).find(x => x.semester === sem.semester) || { courses: [] }).courses.map(c => c.code);
        for (const c of sem.courses) if (!now.includes(c.code)) out.push(`plan course ${c.code} is gone from semester ${sem.semester}`);
    }
    for (const code of ['03940800', '035026']) if (before.courses[code] && !shown.includes(before.courses[code].name)) out.push(`course ${code} is hidden in the course tree`);
    return out;
};

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 10300 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });

    closeBrowser = () => Promise.race([command('Browser.close'), new Promise(r => setTimeout(r, 3000))]); // a browser that is already gone never answers

    // Each student gets a separate browser session with its own storage
    const newStudent = async state => {
        const { browserContextId } = await command('Target.createBrowserContext');
        const { targetId } = await command('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }); const send = (method, params) => command(method, params, sessionId);
        const ev = async e => {
            const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
            if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r.failed || (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text));
            return r.result.value;
        };
        await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*'] });
        await send('Network.setBypassServiceWorker', { bypass: true });
        const restart = async () => {
            await ev('window.beforeRestart = true');
            await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
            for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`!window.beforeRestart && location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
            assert(ready, 'The app did not start'); await wait(3000); // delayed start-up jobs also save
        };
        await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
        await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))})`);
        // Versions up to v3.5.12 also saved a second copy of the plan
        if (state.degreePlan) await ev(`localStorage.setItem('atlas_me_custom_degree_plan_v2_guest', ${JSON.stringify(JSON.stringify({ ownerUserId: 'guest', semesters: state.degreePlan, unassigned: [] }))})`);
        await restart();
        return { ev, restart, saved: async () => JSON.parse(await ev(`localStorage.getItem('ast_user_state_guest')`)), close: () => command('Target.disposeBrowserContext', { browserContextId }) };
    };

    const failures = [];
    const checks = Object.entries(students).map(([name, make]) => async () => {
        const before = make(), app = await newStudent(before), { ev } = app;
        await ev(`document.getElementById('tab-planner').click()`); await wait(500); // opening the planner also cleans and saves
        await ev(`document.getElementById('tab-curriculum').click()`); await app.restart();
        const found = problems(before, await app.saved(), await ev(`document.body.textContent`));
        console.log(found.length ? '✗' : '✓', name); found.forEach(f => { console.log('   ', f); failures.push(f); }); await app.close();
    });

    // Older versions added a Scientific Computing sheet that the student never had. An untouched copy goes, one the student used stays.
    const invented = { id: 'task_moodle_30390', moodleUid: '30390@moodle26.technion.ac.il', moodleEventId: '30390', title: 'גיליון שיעורי בית 2', type: 'hw', xp: 50, dueDate: '2026-12-06 23:59', dueTimestamp: 1796594340000, status: 'not_started', completed: false, source: 'moodle' };
    for (const [name, change, keep] of [['untouched', {}, false], ['finished', { status: 'done', completed: true, statusUpdatedAt: 1796594340000 }, true], ['with a note', { notes: 'שאלה 3' }, true]]) checks.push(async () => {
        const s = base(); s.migrationsApplied = { restore_034056_sheets_and_pde_electronic_v3116: true };
        Object.assign(s.courses['034056'], { status: 'active', tasks: [{ ...invented, ...change }] }); const app = await newStudent(s);
        const there = (await app.saved()).courses['034056'].tasks.some(t => t.id === invented.id), ok = there === keep;
        console.log(ok ? '✓' : '✗', `old invented task, ${name}: ${there ? 'kept' : 'removed'}`); if (!ok) failures.push(name); await app.close();
    });

    // A second device with an older version syncs its automatic "removed" marks back. A course the student really removed stays removed.
    for (const [name, removed, expected] of [['old marks synced back', ['035044', '035026', '35026', '999999'], '999999'], ['really removed', ['035026', '35026'], '035026,35026'], ['both really removed', ['035044', '35044', '035026', '35026'], '035044,35044,035026,35026']]) checks.push(async () => {
        const s = base(); s.migrationsApplied = { unmark_exempt_courses_v354: true }; s.removedCourses = removed; const app = await newStudent(s);
        const got = (await app.saved()).removedCourses.join(), ok = got === expected;
        console.log(ok ? '✓' : '✗', `removed courses, ${name}: ${got}`); if (!ok) failures.push(name); await app.close();
    });

    // Restoring a backup must change the course list and the degree plan together, and it must stay that way
    const labIn = (semester, extra = {}) => {
        const s = base(); s.degreePlan = plan({ [semester]: [planItem('01250013', 'מעבדה בכימיה')], ...extra });
        Object.assign(s.courses['125013'], { semester, status: 'available', grade: null, tasks: [] }); return s;
    };
    const importFile = async (ev, state) => ev(`(async () => {
        window.SemesteroDialog.confirm = async () => true; document.getElementById('tab-settings')?.click();
        const files = new DataTransfer(); files.items.add(new File([${JSON.stringify(JSON.stringify(state))}], 'backup.json', { type: 'application/json' }));
        const input = document.getElementById('input-import-revision-file'); input.files = files.files; input.onchange({ target: input }); await new Promise(r => setTimeout(r, 1500));
    })()`);
    const restoreSnapshot = async (ev, state) => ev(`(async () => {
        window.SemesteroDialog.confirm = async () => true; gameState.revisions = [{ id: 'rev-test', name: 'גיבוי', timestamp: new Date().toISOString(), stateSnapshot: ${JSON.stringify(state)} }];
        await restoreRevisionById('rev-test'); await new Promise(r => setTimeout(r, 1500));
    })()`);
    const noPlan = labIn(3); delete noPlan.degreePlan;
    const swimming = { 5: [planItem('03940801', 'שחייה', 'sports', 'SPORTS')] }; // in the plan before the restore, not in the backup
    for (const [name, restore, backup, swimStays] of [['imported file', importFile, labIn(3), false], ['imported file without a plan', importFile, noPlan, true], ['saved revision', restoreSnapshot, labIn(3), false]]) checks.push(async () => {
        const current = labIn(2, swimming); current.courses['03940801'] = course('03940801', 'שחייה', 5, { type: 'sports' });
        const app = await newStudent(current), found = [];
        const look = async when => {
            const s = await app.saved(), live = JSON.parse(await app.ev(`JSON.stringify(DegreePlanner.getCustomPlan())`));
            const where = (p, code) => (p || []).filter(x => (x.courses || []).some(c => c.code === code)).map(x => x.semester).join();
            const got = { list: s.courses['125013'].semester, plan: where(s.degreePlan, '01250013'), planner: where(live, '01250013') };
            if (got.list !== 3 || got.plan !== '3' || got.planner !== '3') found.push(`${when}: the lab should be in semester 3, got ${JSON.stringify(got)}`);
            if (!!where(live, '03940801') !== swimStays) found.push(`${when}: swimming should ${swimStays ? 'stay in' : 'leave'} the plan`);
        };
        await restore(app.ev, backup); await look('after the restore');
        await app.ev(`document.getElementById('tab-planner').click()`); await wait(500); await app.ev(`document.getElementById('tab-curriculum').click()`); await look('after opening the planner');
        await app.restart(); await look('after a restart');
        console.log(found.length ? '✗' : '✓', 'backup,', name); found.forEach(f => { console.log('   ', f); failures.push(f); }); await app.close();
    });

    // The same course code covers several sports: nobody's group may turn into yoga on Thursday 07:30
    for (const [name, type, room, end, isYoga] of [['athletics', 'אתלטיקה 25', 'אצטדיון הטכניון', '08:30', false], ['yoga 24', 'יוגה 24', 'מרכז הספורט', '09:00', true]]) checks.push(async () => {
        const s = base(), title = isYoga ? 'חינוך גופני - יוגה' : 'חינוך גופני - אתלטיקה קלה';
        s.courses['03940805'].name = title; s.degreePlan = plan({ 3: [planItem('03940805', title, 'sports', 'SPORTS')] });
        s.timetable = { days: [0, 1, 2, 3, 4].map(n => ({ dayIndex: n, name: 'יום', classes: n === 4 ? [{ courseId: '03940805', courseName: title, type, lecturer: 'מדריך', room, startTime: '07:30', endTime: '08:30' }] : [] })) };
        const app = await newStudent(s), found = [];
        const got = JSON.parse(await app.ev(`(async () => {
            const cls = gameState.timetable.days.flatMap(d => d.classes).find(c => c.courseId === '03940805');
            const hub = window.AttendanceHub; hub.records = { r1: { courseId: '03940805', courseName: ${JSON.stringify(title)}, dayIndex: 4, startTime: '07:30', room: ${JSON.stringify(room)}, slotKey: 'manual_r1', type: ${JSON.stringify(type)} } };
            hub.loadFromGameState({ records: JSON.parse(JSON.stringify(hub.records)) });
            TimetableGenerator.open(); await new Promise(r => setTimeout(r, 500)); const studio = document.getElementById('modal-timetable-generator').textContent;
            return JSON.stringify({ end: cls && cls.endTime, record: Object.values(hub.records).map(r => r.courseName), locked: /עוגן:[^•]*•/.test(studio), coach: studio.includes('בן-איש • ') || studio.includes('קבוצה 05'), chip: document.getElementById('ttg-active-anchors-list').textContent.replace(/\\s+/g, ' ').trim() });
        })()`));
        if (got.end !== end) found.push(`the class should end at ${end}, got ${got.end}`);
        if (got.record.some(n => n !== title)) found.push(`the attendance name became ${got.record}`);
        if (!got.chip.includes('חמישי 07:30') || got.chip.includes('יוגה') !== isYoga) found.push(`the locked group is shown as "${got.chip}"`);
        console.log(found.length ? '✗' : '✓', 'sport group,', name); found.forEach(f => { console.log('   ', f); failures.push(f); }); await app.close();
    });
    // A student without a timetable must not see the built-in weekly schedule
    checks.push(async () => {
        const s = base(); delete s.timetable; const app = await newStudent(s);
        const shown = await app.ev(`(async () => {
            const frame = document.createElement('iframe'); frame.src = '/watch.html'; document.body.appendChild(frame); await new Promise(r => { frame.onload = r; });
            const w = frame.contentWindow, RealDate = w.Date, thursday = new RealDate('2026-12-31T06:00:00').getTime(); // half an hour before the yoga class
            w.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [thursday])); } static now() { return thursday; } };
            w.refreshWatchData(); return ['w-class-title', 'w-class-time', 'w-class-lecturer'].map(id => w.document.getElementById(id).textContent.trim()).join(' | '); })()`);
        const ok = !/יוגה|בן-איש|07:30/.test(shown); console.log(ok ? '✓' : '✗', 'watch screen without a timetable:', shown); if (!ok) failures.push('watch screen'); await app.close();
    });

    // Full storage: the student must be told that the change was not saved, and the next save must work once there is room
    checks.push(async () => {
    const app = await newStudent(base()); const full = JSON.parse(await app.ev(`(async () => {
        for (const size of [200000, 5000, 200]) { try { for (let i = 0; ; i++) localStorage.setItem('fill_' + size + '_' + i, 'x'.repeat(size)); } catch (e) {} }
        const said = []; for (const n of ['showHudToast', 'showToastNotification']) { const old = window[n]; if (typeof old === 'function') window[n] = function (m) { said.push(String(m)); return old.apply(this, arguments); }; }
        gameState.courses['114052'].grade = 77; gameState.bigNote = 'y'.repeat(20000); saveState(); saveState(); await new Promise(r => setTimeout(r, 300));
        const grade = () => JSON.parse(localStorage.getItem('ast_user_state_guest')).courses['114052'].grade; const during = grade();
        Object.keys(localStorage).filter(k => k.startsWith('fill_')).forEach(k => localStorage.removeItem(k)); saveState();
        return JSON.stringify({ during, after: grade(), warnings: new Set(said.filter(m => m.includes('שטח האחסון'))).size, toasts: said.filter(m => m.includes('שטח האחסון')).length });
    })()`));
    const okFull = full.during !== 77 && full.after === 77 && full.warnings === 1 && full.toasts === 2; // one message passes through both functions, and the second failed save adds none
    console.log(okFull ? '✓' : '✗', 'full storage', JSON.stringify(full)); if (!okFull) failures.push('full storage'); await app.close();
    });

    await Promise.all([1, 2, 3].map(async () => { while (checks.length) await checks.shift()(); })); // 3 students at a time

    assert.strictEqual(failures.length, 0, failures.length + ' problems after a restart'); console.log('Restart test passed'); stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
