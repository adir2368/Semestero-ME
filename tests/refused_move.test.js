// Moves courses to semesters the planner refuses, and checks that nothing changes: not the plan, not the course list, and not after a reload.
// Also: courses saved with an empty prerequisite list are still checked, and prerequisites really move when the student agrees.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-move-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };
const student = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));

// Runs inside the page
const helpers = `
    window.pause = ms => new Promise(r => setTimeout(r, ms));
    window.placed = () => ({
        plan: DegreePlanner.getCustomPlan().map(s => s.semester + ': ' + s.courses.map(c => c.code).sort().join(' ')),
        unplaced: DegreePlanner.getUnassignedCourses().map(c => c.code).sort(),
        courses: Object.values(gameState.courses).map(c => c.code + ' in ' + c.semester).sort()
    });
    window.record = async action => { // the messages shown while the action runs
        const shown = [], old = window.showToastNotification; window.showToastNotification = m => { shown.push(String(m)); };
        try { await action(); await pause(300); } finally { window.showToastNotification = old; } return shown;
    };
    window.moveInWindow = (code, semester) => record(async () => {
        openCourseDetails(code); await pause(100);
        const select = document.getElementById('modal-course-semester-select'); select.value = String(semester); select.onchange({ target: select });
        window.selectShows = select.value;
    });
    window.submitForm = async () => { document.getElementById('form-course').dispatchEvent(new Event('submit', { cancelable: true })); await pause(100); };
    window.editInForm = (code, change) => record(async () => {
        openCourseDetails(code); await pause(100); document.getElementById('modal-btn-edit-course').onclick(); change(id => document.getElementById(id)); await submitForm();
    });
    window.addInForm = (code, name, semester) => record(async () => {
        openAddCourseModal(semester); const el = id => document.getElementById(id);
        el('course-name').value = name; el('course-code').value = code; el('course-semester').value = String(semester); el('course-status-initial').value = 'available'; await submitForm();
    });
    true`;

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 10700 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
    closeBrowser = () => Promise.race([command('Browser.close'), new Promise(r => setTimeout(r, 3000))]); // a browser that is already gone never answers

    // Each check gets a separate browser session with its own storage
    const open = async (unplaced, change) => {
        const state = student(); state.degreePlanUnassigned = []; if (change) change(state);
        for (const s of unplaced ? state.degreePlan : []) s.courses = s.courses.filter(c => { if (![c.code, c.altCode].includes(unplaced)) return true; state.degreePlanUnassigned.push(c); return false; });
        if (unplaced) { assert.strictEqual(state.degreePlanUnassigned.length, 1); state.courses[unplaced].semester = 0; }
        const { browserContextId } = await command('Target.createBrowserContext');
        const { targetId } = await command('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }); const send = (method, params) => command(method, params, sessionId);
        const ev = async e => {
            const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
            if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r.failed || (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text));
            return r.result.value;
        };
        await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', ...(!change || process.env.LIVE_CATALOGUE ? [] : ['*cheesefork.cf*', '*technion-sap-info-fetcher*'])] }); // the live catalogue changes, so the result would too
        await send('Network.setBypassServiceWorker', { bypass: true });
        const reload = async () => {
            await ev('window.beforeReload = true'); await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
            for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`!window.beforeReload && location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
            assert(ready, 'The app did not start'); await wait(3000); // delayed start-up jobs also save
            await ev(`document.getElementById('tab-planner').click()`); await wait(500); await ev(helpers);
        };
        await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
        await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))})`);
        if (change) await ev(`localStorage.setItem('atlas_me_custom_degree_plan_v2_guest', ${JSON.stringify(JSON.stringify({ semesters: state.degreePlan, unassigned: [] }))})`);
        await reload();
        return { ev, reload, placed: () => ev('placed()'), close: () => command('Target.disposeBrowserContext', { browserContextId }) };
    };
    const changes = (before, after) => ['plan', 'unplaced', 'courses'].flatMap(part => after[part].filter(x => !before[part].includes(x)).map(x => `${part} now has "${x}"`).concat(before[part].filter(x => !after[part].includes(x)).map(x => `${part} lost "${x}"`)));

    // action: runs in the page and returns the messages the student saw
    const refused = (action, { unplaced, also, change } = {}) => async () => {
        const app = await open(unplaced, change), before = await app.placed(), out = [];
        const shown = await app.ev(action);
        if (shown.some(m => m.includes('✓'))) out.push(`said it worked: ${shown.join(' | ')}`);
        if (!shown.some(m => m.includes('❌') || m.includes('לא ניתן'))) out.push('did not say why it was refused');
        out.push(...changes(before, await app.placed()).map(c => `right away: ${c}`));
        if (also) out.push(...await also(app));
        await app.ev(`document.getElementById('tab-curriculum').click(); document.getElementById('tab-planner').click()`); await app.reload();
        out.push(...changes(before, await app.placed()).map(c => `after reload: ${c}`)); if (also) out.push(...await also(app));
        await app.close(); return out;
    };
    const accepted = (action, expected, change) => async () => {
        const app = await open(null, change), out = [], shown = await app.ev(action), check = async when => {
            const now = await app.placed();
            for (const [code, semester] of Object.entries(expected)) {
                if (!now.courses.includes(`${code} in ${semester}`)) out.push(`${when}: ${code} is not in semester ${semester} of the course list`);
                const eight = '0' + code.slice(0, 3) + '0' + code.slice(3), at = now.plan.filter(s => s.split(/:? /).some(c => c === code || c === eight)).map(s => s.split(':')[0]);
                if (at.join() !== String(semester)) out.push(`${when}: ${code} is in semester "${at}" of the plan, not ${semester}`);
            }
        };
        await check('right away'); await app.reload(); await check('after reload'); if (out.length) out.push('messages: ' + shown.join(' | '));
        await app.close(); return out;
    };
    // A course from CheeseFork: saved with an empty prerequisite list, although the catalogue says it needs others
    const synced = (code, name, semester) => state => {
        const eight = '0' + code.slice(0, 3) + '0' + code.slice(3);
        state.courses[code] = { code, name, credits: 2, semester, status: 'active', syncedFromCheeseFork: true, prerequisites: [], type: 'elective', tasks: [] };
        state.degreePlan.find(s => s.semester === semester).courses.push({ code: eight, altCode: code, name, credits: 2, type: 'elective', prereqs: [] });
    };
    const robotics = synced('036710', 'רובוטיקה מודולרית', 5); // needs Linear Systems 034032 (semester 4)
    const polymers = synced('036109', 'חומרים לא מסודרים', 6); // needs 034035, 034053 and 034058 (semester 5)
    const put = (semesters, without = []) => state => { // other semesters for some courses, and some courses not in the plan at all
        for (const s of state.degreePlan) s.courses = s.courses.filter(c => !without.includes(c.altCode)); for (const code of without) delete state.courses[code];
        for (const [code, semester] of Object.entries(semesters)) {
            const from = state.degreePlan.find(s => s.courses.some(c => c.altCode === code)), [course] = from.courses.splice(from.courses.findIndex(c => c.altCode === code), 1);
            state.degreePlan.find(s => s.semester === semester).courses.push(course); state.courses[code].semester = semester;
        }
    };
    const notDone = code => state => { Object.assign(state.courses[code], { status: 'available', grade: null }); }; // a prerequisite in semester 2 that is not completed
    const agree = action => `(async () => { window.confirm = text => { window.asked = text; return true; }; const shown = await ${action}; return window.asked ? shown : ['the form did not ask']; })()`;
    const checks = {
        'empty list: before its prerequisite': refused(`moveInWindow('036710', 4)`, { change: robotics }),
        'empty list: its prerequisite moves after it': refused(`(async () => DegreePlanner.setCourseSemester('034058', 7) === false ? ['❌'] : ['✓'])()`, { change: polymers }),
        'ACCEPT empty list: after its prerequisite': accepted(`moveInWindow('036710', 6)`, { '036710': 6 }, robotics),
        'ACCEPT Physics 1: the pre-course in the catalogue text is not required': async () => {
            const app = await open(), answer = await app.ev(`['114051', '114071'].map(code => DegreePlanner.checkCourseMove(code, 1).message).join('')`); await app.close(); return answer ? [answer] : [];
        },
        'ACCEPT edit form: the prerequisite moves too': accepted(agree(`editInForm('034040', el => { el('course-semester').value = '4'; })`), { '034040': 4, '034032': 3 }, put({})),
        // 034010 is taught in spring only, so it must skip semester 7
        'ACCEPT edit form: the prerequisite goes to a semester in which it is taught': accepted(agree(`editInForm('034051', el => {})`), { '034051': 8, '034010': 6 }, state => { put({ '034010': 8, '034051': 8 }, ['034379', '034380', '035001'])(state); state.courses['034057'].status = 'mastered'; }),
        // 034382 is taught in winter only, so semester 6 is refused, but its prerequisite could move
        'edit form: refused after the student agreed to move prerequisites': refused(agree(`editInForm('034382', el => { el('course-semester').value = '6'; })`), { change: put({ '034054': 7 }, ['034371', '034379', '034380']) }),
        'edit form: a prerequisite would have to go to a semester that is over': refused(`editInForm('034051', el => { el('course-semester').value = '4'; })`), // 034010 is taught in spring only
        'course window: Physics 2 to semester 1': refused(`moveInWindow('114052', 1)`, { change: notDone('104043'), also: async app => (await app.ev('window.selectShows')) === '3' || !(await app.ev('window.selectShows')) ? [] : ['the list still shows the refused semester'] }),
        'course window: Linear Systems to semester 1': refused(`moveInWindow('034032', 1)`, { change: notDone('104131') }),
        'edit form: Physics 2 to semester 1': refused(`editInForm('114052', el => { el('course-semester').value = '1'; })`, { change: notDone('104043') }),
        'add form: Linear Systems again, in semester 1': refused(`addInForm('034032', 'מערכות ליניאריות', 1)`, { change: notDone('104131') }),
        'ACCEPT a course nobody knows, without the live catalogue: says that it was not checked': async () => {
            const app = await open(null, synced('099999', 'קורס לא מוכר', 5)), out = [];
            const note = await app.ev(`DegreePlanner.setCourseSemester('099999', 6), (document.getElementById('planner-active-toast') || {}).innerText || ''`);
            if (!note.includes('לא ניתן היה לבדוק')) out.push(`no notice: "${note}"`);
            if (!(await app.placed()).courses.includes('099999 in 6')) out.push('the course did not move');
            await app.close(); return out;
        },
        'planner function: a planned course': refused(`(async () => DegreePlanner.setCourseSemester('034380', 1) === false ? ['❌'] : ['✓'])()`),
        'planner function: a course that has no semester yet': refused(`(async () => DegreePlanner.setCourseSemester('034057', 1) === false ? ['❌'] : ['✓'])()`, { unplaced: '034057' }),
        'edit form: a prerequisite that cannot move earlier': refused(`editInForm('034379', el => { el('course-semester').value = '6'; })`),
        'ACCEPT course window': accepted(`moveInWindow('034058', 4)`, { '034058': 4 }),
        'ACCEPT edit form': accepted(`editInForm('034058', el => { el('course-semester').value = '4'; })`, { '034058': 4 }),
        'edit form: a new name without a move': async () => {
            const app = await open(), out = []; await app.ev(`editInForm('034032', el => { el('course-name').value = 'שם חדש'; })`); await app.reload();
            if (await app.ev(`gameState.courses['034032'].name`) !== 'שם חדש') out.push('the new name was not saved');
            if (!(await app.placed()).plan.some(s => s.startsWith('4:') && s.includes('00340032'))) out.push('the course is gone from semester 4 of the plan'); await app.close(); return out;
        }
    };
    let failed = 0; const queue = Object.entries(checks);
    await Promise.all(Array.from({ length: 3 }, async () => {
        while (queue.length) { const [name, run] = queue.shift(), found = await run().catch(e => [e.message]); console.log(found.length ? '✗' : '✓', name); found.forEach(f => console.log('   ', f)); if (found.length) failed++; }
    }));
    console.log(failed ? `${failed} checks failed` : 'All checks passed'); await stop(failed ? 1 : 0);
})().catch(async e => { console.error(e); await stop(1); });
