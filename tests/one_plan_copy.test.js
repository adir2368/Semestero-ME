// The degree plan is stored once, in the student's saved record. The planner has no copy of its own that can go stale:
// a plan that arrives from another device or from an imported file is the plan that the next planner change is made to.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-plan-'));
const stop = async code => { closeBrowser(); await wait(1000); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };
const student = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));
const OLD_COPY = 'atlas_me_custom_degree_plan_v2_guest', OLDEST_COPY = 'atlas_me_custom_degree_plan_v1_guest';
const COURSE = '00360093', SPARE = '00360001';
const semesterOf = (plan, code) => ((plan || []).find(s => s.courses.some(c => c.code === code)) || {}).semester;

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 11000 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
    closeBrowser = () => Promise.race([command('Browser.close'), new Promise(r => setTimeout(r, 3000))]); // a browser that is already gone never answers

    // Each check gets a separate browser session with its own storage
    const open = async storage => {
        const { browserContextId } = await command('Target.createBrowserContext');
        const { targetId } = await command('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }); const send = (method, params) => command(method, params, sessionId);
        const ev = async e => {
            const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
            if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r.failed || (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text));
            return r.result.value;
        };
        await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*'] });
        await send('Network.setBypassServiceWorker', { bypass: true });
        const reload = async () => {
            await ev('window.beforeReload = true'); await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
            for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`!window.beforeReload && location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
            assert(ready, 'The app did not start'); await wait(3000); // delayed start-up jobs also save
            await ev(`document.getElementById('tab-planner').click()`); await wait(500);
        };
        await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
        await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); Object.entries(${JSON.stringify(storage)}).forEach(([k, v]) => localStorage.setItem(k, v))`);
        await reload();
        const read = key => ev(`localStorage.getItem('${key}')`).then(JSON.parse);
        return { ev, reload, saved: () => read('ast_user_state_guest'), copies: () => ev(`Object.keys(localStorage).filter(k => k.includes('custom_degree_plan'))`), close: () => command('Target.disposeBrowserContext', { browserContextId }) };
    };
    const record = state => ({ ast_user_state_guest: JSON.stringify(state) });
    // The sample student with one elective in the given semester
    const planned = semester => {
        const s = student(); s.degreePlanUnassigned = []; let course;
        for (const x of s.degreePlan) { course = x.courses.find(c => c.code === COURSE) || course; x.courses = x.courses.filter(c => c.code !== COURSE); }
        s.degreePlan.find(x => x.semester === semester).courses.push(course);
        s.courses[course.altCode] = { ...course, id: course.altCode, code: course.altCode, semester, status: 'locked', tasks: [] }; return s;
    };
    // Any change made in the planner saves the whole plan
    const change = `DegreePlanner.saveCustomPlan(true)`;

    const checks = {
        'a change is saved in the record, and nowhere else': async () => {
            const app = await open(record(planned(7)));
            assert.strictEqual(await app.ev(`DegreePlanner.setCourseSemester('${COURSE}', 8)`), true);
            assert.strictEqual(semesterOf((await app.saved()).degreePlan, COURSE), 8); assert.deepStrictEqual(await app.copies(), []);
            await app.reload(); assert.strictEqual(semesterOf((await app.saved()).degreePlan, COURSE), 8); return app;
        },
        'a plan that only the old copy has is moved into the record': async () => {
            const s = planned(7), plan = s.degreePlan; delete s.degreePlan; delete s.degreePlanUnassigned;
            const last = plan.find(x => x.semester === 8), spare = last.courses.find(c => c.code === SPARE); last.courses = last.courses.filter(c => c !== spare);
            const app = await open({ ...record(s), [OLD_COPY]: JSON.stringify({ semesters: plan, unassigned: [spare] }), [OLDEST_COPY]: JSON.stringify(plan) });
            const saved = await app.saved(); assert.strictEqual(semesterOf(saved.degreePlan, COURSE), 7); assert.deepStrictEqual(saved.degreePlanUnassigned.map(c => c.code), [SPARE]);
            assert.deepStrictEqual(await app.copies(), []); return app;
        },
        'an old copy never replaces the plan in the record': async () => {
            const app = await open({ ...record(planned(7)), [OLD_COPY]: JSON.stringify({ semesters: planned(5).degreePlan, unassigned: [] }) });
            assert.strictEqual(semesterOf((await app.saved()).degreePlan, COURSE), 7); assert.deepStrictEqual(await app.copies(), []); return app;
        },
        'the old copy stays until the record is saved': async () => {
            const s = planned(7), plan = s.degreePlan; delete s.degreePlan; const app = await open(record(s));
            const left = await app.ev(`(() => { const put = Storage.prototype.setItem; localStorage.setItem('${OLD_COPY}', ${JSON.stringify(JSON.stringify({ semesters: plan, unassigned: [] }))});
                Storage.prototype.setItem = function (k, v) { if (k === 'ast_user_state_guest') throw new Error('full'); return put.call(this, k, v); };
                try { DegreePlanner.saveCustomPlan(true); } finally { Storage.prototype.setItem = put; } return localStorage.getItem('${OLD_COPY}') !== null; })()`);
            assert.strictEqual(left, true); return app;
        },
        'a failed save is reported': async () => {
            const app = await open(record(planned(7)));
            const told = await app.ev(`(() => { const put = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new Error('full'); }; try { return DegreePlanner.saveCustomPlan(true); } finally { Storage.prototype.setItem = put; } })()`);
            assert.strictEqual(told, false); assert.strictEqual(await app.ev(change), true); return app;
        },
        'a plan from another device is not replaced by the older one': async () => {
            const app = await open(record(planned(5)));
            // What the cloud upload does after it merges the plan of another device
            await app.ev(`setGlobalGameState(${JSON.stringify(planned(7))}); AuthSync.refreshAllAppViews()`); await app.ev(change);
            assert.strictEqual(semesterOf((await app.saved()).degreePlan, COURSE), 7); return app;
        },
        'an imported file brings its own plan': async () => {
            const app = await open(record(planned(5)));
            await app.ev(`document.getElementById('import-text').value = ${JSON.stringify(JSON.stringify(planned(7)))}; document.getElementById('btn-import-submit').click()`); await wait(300); await app.ev(change);
            assert.strictEqual(semesterOf((await app.saved()).degreePlan, COURSE), 7); assert.strictEqual(await app.ev(`gameState === window.gameState`), true); return app;
        },
        'a backup without a plan keeps the current plan': async () => {
            const app = await open(record(planned(7))), old = student(); delete old.degreePlan; delete old.degreePlanUnassigned;
            await app.ev(`replaceStateFromBackup(${JSON.stringify(old)})`);
            assert.strictEqual(semesterOf((await app.saved()).degreePlan, COURSE), 7); return app;
        },
        'dropping a course can place its missing prerequisites too': async () => {
            const [first, second] = ['00340371', '00340413'], s = student(); s.degreePlanUnassigned = [];
            for (const x of s.degreePlan) x.courses = x.courses.filter(c => { if (![first, second].includes(c.code)) return true; s.degreePlanUnassigned.push(c); return false; });
            s.courses['034371'].semester = 0; const app = await open(record(s));
            await app.ev(`(async () => { const pause = ms => new Promise(r => setTimeout(r, ms)); DegreePlanner.renderDegreePlanner(); await pause(300);
                const data = new DataTransfer(); data.setData('text/plain', JSON.stringify({ type: 'pool-elective', code: '${second}' }));
                document.querySelector('.planner-semester-col[data-semester="8"]').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data })); await pause(300);
                document.getElementById('btn-guard-autoplace-prereqs').click(); await pause(300); })()`);
            const saved = await app.saved(); assert(semesterOf(saved.degreePlan, first) < 8); assert.strictEqual(semesterOf(saved.degreePlan, second), 8);
            assert.deepStrictEqual(saved.degreePlanUnassigned.map(c => c.code).filter(c => [first, second].includes(c)), []); return app;
        },
        'the first-time form keeps the semester and grades the student typed': async () => {
            const app = await open({});
            await app.ev(`(async () => { AuthSync.openOnboardingWizard(); await new Promise(r => setTimeout(r, 300)); document.getElementById('onboarding-student-name-input').value = 'דנה'; document.getElementById('onboarding-current-sem-select').value = '3';
                const box = document.querySelector('#onboarding-courses-checklist input[type="checkbox"]'); window.picked = box.value; box.checked = true; box.closest('.onboarding-course-chip').querySelector('.onboarding-grade-input').value = '91'; await AuthSync.finishOnboarding(); })()`); await wait(500);
            const look = async () => { const s = await app.saved(), code = await app.ev(`window.picked`) || look.code; look.code = code; return [s.student_name, s.currentActiveSemester, (s.courses[code] || {}).grade]; };
            assert.deepStrictEqual(await look(), ['דנה', 3, 91]); await app.reload(); assert.deepStrictEqual(await look(), ['דנה', 3, 91]); return app;
        },
        'asking whether a move is allowed changes nothing': async () => {
            const app = await open(record(planned(7)));
            const same = await app.ev(`(() => { const before = JSON.stringify(gameState); [1, 4, 8].forEach(s => DegreePlanner.previewCourseMove('${COURSE}', s)); return before === JSON.stringify(gameState); })()`);
            assert.strictEqual(same, true); return app;
        }
    };
    const failures = [];
    const run = Object.entries(checks).map(([name, check]) => async () => {
        try { const app = await check(); console.log('✓', name); await app.close(); } catch (e) { console.log('✗', name, '\n   ', e.message.split('\n').slice(0, 6).join(' ')); failures.push(name); }
    });
    await Promise.all([0, 1, 2].map(async () => { while (run.length) await run.shift()(); }));
    assert.deepStrictEqual(failures, []); console.log('ONE PLAN COPY: ALL OK'); await stop(0);
})().catch(e => { console.error(e.message || e); stop(1); });
