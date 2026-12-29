// The automatic degree planner goes on when its window is closed, and keeps its answers and its plan for the next time, also after the app restarts.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-aiplan-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 14000 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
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
    await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*idofangbentov*'] }); await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))})`);
    await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
    for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
    assert(ready, 'The app did not start'); await wait(2500);

    const tap = async selector => {
        const at = await ev(`(() => { const e = document.querySelector('${selector}'); e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] }); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(400);
    };

    // The AI is simulated. It answers when the test calls __answer, or loses the connection when the test calls __cut
    const PLAN = { summary: 'תוכנית לבדיקה', semesters: [4, 5].map(n => ({ semester: n, isSummer: false, title: 'סמסטר ' + n, rationale: '', courses: [{ code: 'TEST-' + n, name: 'קורס לבדיקה ' + n, credits: 3, type: 'elective', list: '' }] })) };
    const prepare = () => ev(`(() => { const real = window.fetch.bind(window); window.__asked = 0; window.fetch = (input, init = {}) => {
        const url = typeof input === 'string' ? input : input.url; if (!/generativelanguage/.test(url)) return real(input, init);
        if (!init.body) return Promise.resolve(new Response(JSON.stringify({ models: [] }), { status: 200 }));
        window.__asked++; window.__prompt = JSON.parse(init.body).contents[0].parts[0].text;
        return new Promise((yes, no) => {
            window.__answer = data => yes(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }] }), { status: 200 }));
            window.__cut = () => no(new TypeError('Failed to fetch'));
        });
    }; })()`);
    const start = async () => { let up = false; for (let i = 0; i < 200 && !up; i++) { await wait(200); up = await ev(`document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses && !!window.SemesteroAI`).catch(() => false); } await wait(2000); await prepare(); };
    const until = async (what, e) => { for (let i = 0; i < 50; i++) { if (await ev(e)) return; await wait(150); } throw new Error('Did not happen: ' + what); };
    const open = async () => { await ev(`SemesteroAI.openPlannerBuilder()`); await wait(300); };
    const isOpen = `!!document.getElementById('v340-ai-planner-modal')`, closeIt = `document.querySelector('#v340-ai-planner-modal [data-ai-close-modal]').click()`;
    const status = () => ev(`document.getElementById('v340-ai-planner-status').textContent`), preview = `document.getElementById('v340-ai-planner-preview').textContent`;
    const choose = (id, value) => ev(`(() => { const e = document.getElementById('${id}'); if (e.type === 'checkbox') e.checked = ${JSON.stringify(value)}; else e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const answers = () => ev(`(() => { const v = id => document.getElementById(id).value; return [v('v340-ai-planner-notes'), v('v340-ai-total-sems'), v('v340-ai-max-cr'), document.getElementById('v340-ai-max-cr-val').textContent, v('v343-q-work'), v('v343-q-work-custom'), document.getElementById('v343-q-work-custom').hidden, document.getElementById('v343-q-style-custom').hidden, document.getElementById('v340-ai-allow-summer').checked, document.querySelectorAll('.v340-ai-chip.active').length, document.querySelector('.v340-ai-chip.active')?.dataset.aiInterest].join('|'); })()`);
    const toast = text => `[...document.querySelectorAll('.ast-toast:not(.is-exiting)')].some(t => t.textContent.includes('${text}'))`;
    const hide = hidden => ev(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${hidden} }); document.dispatchEvent(new Event('visibilitychange')); })()`);
    const restart = async () => { await wait(300); await send('Page.reload'); await wait(1000); await start(); };
    await prepare();
    await ev(`SemesteroAI.saveConfig({ provider: 'gemini', apiKey: 'AIzaTestKey_0123456789', model: 'gemini-3.8-flash' })`);

    // 1. The answers stay when the window is closed, and the AI key is not among them
    await open(); const untouched = await answers();
    await choose('v340-ai-planner-notes', 'עובד בימי ראשון'); await choose('v340-ai-total-sems', '9'); await choose('v340-ai-max-cr', '17'); await choose('v343-q-work', '__custom__'); await choose('v343-q-work-custom', 'מילואים במרץ'); await choose('v340-ai-allow-summer', true);
    await tap('[data-ai-interest]'); const given = await answers(); assert.notEqual(given, untouched);
    await picture('answers'); await ev(closeIt); await open(); assert.equal(await answers(), given, 'after closing the window');
    assert(!(await ev(`Object.keys(localStorage).filter(k => k.startsWith('semestero_ai_planner_')).map(k => localStorage[k]).join()`)).includes('AIzaTestKey'), 'the key is kept with the answers');

    // 2. The plan is built while the student is on another screen. A message says that it is ready and opens it
    await tap('#v340-ai-run-planner'); await until('the question', `window.__asked === 1`); assert.match(await ev('window.__prompt'), /מילואים במרץ/);
    await ev(closeIt); await until('the message about the background', toast('ממשיך לעבוד ברקע')); await ev(`setActiveMainTab('tasks')`);
    await open(); assert.match(await status(), /אפשר לסגור/); assert.match(await ev(`document.getElementById('v340-ai-run-planner').textContent`), /עצור/); await picture('building'); await ev(closeIt);
    await ev(`window.__answer(${JSON.stringify(PLAN)})`); await until('the message', toast('תוכנית התואר מה-AI מוכנה')); await wait(600); await picture('ready'); assert(!(await ev(isOpen)));
    await ev(`[...document.querySelectorAll('.ast-toast-action')].pop().click()`); await wait(300);
    assert.match(await ev(preview), /קורס לבדיקה 4/); assert.match(await status(), /מוכנה/); assert(await ev(`(() => { const r = document.getElementById('v340-ai-planner-status').getBoundingClientRect(); return r.top > 0 && r.bottom < innerHeight; })()`), 'the result is on the screen'); await picture('plan');

    // 3. After the app restarts, the answers, the plan and the changes in it are there
    await tap('[data-v343-draft-remove="4:TEST-4"]'); await choose('v343-ai-refine-input', 'פחות עומס'); await restart(); await open();
    assert.equal(await answers(), given, 'after a restart'); assert.match(await ev(preview), /תוכנית לבדיקה/); assert(await ev(`!!document.querySelector('[data-v343-draft-restore="TEST-4"]') && !document.querySelector('[data-v343-draft-remove="4:TEST-4"]') && !!document.querySelector('[data-v343-draft-remove="5:TEST-5"]')`), 'the changes of the plan');
    assert.equal(await ev(`document.getElementById('v343-ai-refine-input').value`), 'פחות עומס'); assert(!/השתנה מאז/.test(await ev(preview)));

    // 4. "Back" on a phone closes the window and does not touch the screen under it
    const tab = await ev('window.currentActiveTab'); assert(await ev('handleMobileBackAction()')); assert(!(await ev(isOpen))); assert.equal(await ev('window.currentActiveTab'), tab);

    // 5. A connection that was cut in the background is asked again. On the screen, the student sees the failure and the old plan
    await open(); await tap('#v340-ai-run-planner'); await until('the question', `window.__asked === 1`); await hide(true); await ev('window.__cut()'); await wait(500); assert.equal(await ev('window.__asked'), 1); await hide(false); await until('the second question', `window.__asked === 2`);
    await ev('window.__cut()'); await until('the failure', `document.getElementById('v340-ai-planner-status').textContent.includes('Failed to fetch')`); assert.match(await ev(preview), /קורס לבדיקה 5/);

    // 6. The student can stop it, and a late answer changes nothing
    await tap('#v340-ai-run-planner'); await until('the third question', `window.__asked === 3`); await tap('#v340-ai-run-planner'); await until('the stop', `document.getElementById('v340-ai-planner-status').textContent.includes('נעצרה')`);
    await ev(`window.__answer({ summary: 'מאוחר', semesters: [] })`); await wait(400); assert(!/מאוחר/.test(await ev(preview))); assert.match(await ev(`document.getElementById('v340-ai-run-planner').textContent`), /בנה/);

    // 7. If the app was closed in the middle, the window says so, once
    await tap('#v340-ai-run-planner'); await until('the fourth question', `window.__asked === 4`); await restart(); await open(); assert.match(await status(), /נעצרה כי האפליקציה נסגרה/); assert.equal(await answers(), given); await ev(closeIt); await open(); assert.equal(await status(), '');

    // 8. A plan from before the last changes says so, and the semesters that are locked now stay as they are now
    await ev(`(() => { const plan = JSON.parse(JSON.stringify(DegreePlanner.getCustomPlan())); plan.find(s => s.semester === 3).courses.push({ code: 'NOW-3', name: 'נוסף עכשיו', credits: 1, type: 'elective' }); plan.find(s => s.semester === 6).courses.pop(); DegreePlanner.adoptPlanFromState(plan, []); })()`);
    await open(); assert.match(await ev(preview), /השתנה מאז/); await tap('#v340-ai-apply-plan'); await wait(500); assert(!(await ev(isOpen)));
    const codes = await ev(`DegreePlanner.getCustomPlan().map(s => s.semester + ':' + s.courses.map(c => c.code).join())`); assert(codes.find(c => c.startsWith('3:')).includes('NOW-3'), codes.join(' ')); assert(codes.find(c => c.startsWith('5:')).includes('TEST-5'), codes.join(' '));
    await open(); assert(!/השתנה מאז/.test(await ev(preview)), 'the plan was just applied'); await ev(closeIt);

    // 9. Another user on the same device sees nothing of it
    await ev(`(() => { const real = AuthSync.getActiveUser; AuthSync.getActiveUser = () => ({ ...real.call(AuthSync), id: 'someone_else' }); })()`); await open(); assert.equal(await answers(), untouched); assert.equal((await ev(preview)).trim(), '');

    console.log('PASS ai_planner_keeps');
    await stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
