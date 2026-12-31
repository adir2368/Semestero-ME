// The degree planner on an upright phone: the courses start high, every action is one or two taps away, and every button is easy to hit.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-planner-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };
const student = fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8');
const ACTIONS = ['btn-planner-exam-density', 'btn-planner-what-if', 'btn-planner-export', 'btn-planner-ai-builder', 'btn-planner-quick-add-sem', 'btn-planner-add-semester', 'btn-planner-reset-suggested', 'btn-planner-save', 'btn-toggle-planner-collapse-main'];

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        if (file === '/sw.js') { s.writeHead(404); return s.end(); } // the first start of the service worker reloads the page in the middle of the test
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 11500 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
    closeBrowser = () => Promise.race([command('Browser.close'), new Promise(r => setTimeout(r, 3000))]); // a browser that is already gone never answers

    // Opens the planner in a new tab, on a touch screen of the given size
    const open = async (width, height) => {
        const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }); const send = (method, params) => command(method, params, sessionId);
        const ev = async e => {
            const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
            if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r.failed || (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text));
            return r.result.value;
        };
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true }); await send('Emulation.setTouchEmulationEnabled', { enabled: true });
        await send('Page.enable'); await send('Network.enable'); await send('Network.setBypassServiceWorker', { bypass: true });
        // The last two: a newer version online makes the app reload in the middle of the test
        await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*', '*technion-sap-info-fetcher*', '*raw.githubusercontent.com*', '*semestero.me*'] });
        await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
        await ev(`localStorage.clear(); sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(student)})`);
        await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
        for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
        assert(ready, 'The app did not start'); await wait(2500);
        await ev(`document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active')); setActiveMainTab('planner')`); await wait(1000);
        const box = s => ev(`(e => { if (!e || !e.offsetWidth) return null; const r = e.getBoundingClientRect(); return { top: r.top, left: r.left, width: r.width, height: r.height }; })(document.querySelector(${JSON.stringify(s)}))`);
        return {
            ev, box, close: () => command('Target.closeTarget', { targetId }),
            // A finger on the middle of an element, or a little beside it
            tap: async (s, dx = 0, dy = 0, held = 0) => {
                const b = await box(s); assert(b, 'Not on the screen: ' + s); const x = b.left + b.width / 2 + dx, y = b.top + b.height / 2 + dy;
                await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await wait(held); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(500);
            },
            shown: () => ev(`${JSON.stringify(ACTIONS)}.filter(id => { const e = document.getElementById(id), r = e.getBoundingClientRect(); return e.offsetWidth && e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })`),
            picture: async name => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); }
        };
    };

    // 1. The courses start high, on a common phone and on the smallest one, and nothing is wider than the screen
    for (const [width, height] of [[390, 844], [320, 640]]) {
        const app = await open(width, height); await app.picture('planner-' + width);
        const top = (await app.box('#planner-semesters-container')).top; assert(top < 160, `At ${width} px the semesters start at ${top} px`);
        const wide = await app.ev(`[...document.querySelectorAll('#planner-header-banner *, #planner-mobile-view-tabs *')].filter(e => e.offsetWidth && (r => r.left < -0.5 || r.right > innerWidth + 0.5)(e.getBoundingClientRect())).map(e => e.id || e.className)`);
        assert.deepStrictEqual(wide, [], `Outside the screen at ${width} px`);

        // 2. A finger has about 44 px on every button, up and down and sideways, and the course cards keep their size and the look of their buttons
        const small = await app.ev(`(() => { const found = []; for (const b of document.querySelectorAll('#planner-workspace button')) {
            if (!b.offsetWidth) continue; b.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
            const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, on = (dx, dy) => b.contains(document.elementFromPoint(x + dx, y + dy));
            const reach = (dx, dy) => { let n = 0; while (n < 30 && on(dx * (n + 1), dy * (n + 1))) n++; return n; };
            const high = on(0, 0) ? reach(0, 1) + reach(0, -1) + 1 : 0, wide = on(0, 0) ? reach(1, 0) + reach(-1, 0) + 1 : 0;
            const low = b.closest('.planner-course-card')?.querySelector('.btn-select-sport-club') ? 32 : b.closest('.semester-col-header') ? 44 : 42; // two rows of buttons share the height of a sport card
            if (high < low || wide < 40) found.push((b.id || b.className || b.title) + ' ' + wide + 'x' + high); } return [...new Set(found)]; })()`);
        assert.deepStrictEqual(small, [], `Hard to hit at ${width} px`);
        const card = await app.ev(`(c => c.reduce((sum, e) => sum + e.offsetHeight, 0) / c.length)([...document.querySelectorAll('.planner-semester-col .planner-course-card')])`);
        assert.deepStrictEqual(await app.ev(`['.btn-card-move', '.btn-card-remove'].map(c => document.querySelector('.planner-course-card ' + c).offsetHeight < 20)`), [true, true], 'The buttons on the cards look small');
        assert(card < 90, 'A course card is ' + card + ' px high on average'); await app.close();
    }

    // 3. "⋯ עוד" opens every action and the choice of program. An action closes it, saving doesn't.
    let app = await open(390, 844); const expanded = () => app.ev(`document.getElementById('btn-planner-more').getAttribute('aria-expanded')`);
    assert.deepStrictEqual([await app.shown(), await app.box('#planner-track-select'), await expanded()], [[], null, 'false'], 'The menu starts closed');
    await app.tap('#btn-planner-more'); await app.picture('planner-menu');
    assert.deepStrictEqual([await app.shown(), await expanded()], [ACTIONS, 'true'], 'Every action is in the open menu'); assert(await app.box('#planner-track-select'), 'The choice of program is in the menu');
    await app.tap('#btn-planner-save'); assert.strictEqual(await expanded(), 'true', 'The menu stays open to show that it saved');
    await app.tap('#btn-planner-what-if'); assert.deepStrictEqual([await expanded(), !!(await app.box('#planner-whatif-container'))], ['false', true], 'The grade simulator opens and the menu closes');
    await app.tap('#btn-planner-more'); await app.tap('#btn-planner-what-if'); assert.strictEqual(await app.box('#planner-whatif-container'), null, 'The grade simulator closes again');
    await app.tap('#btn-planner-more'); await app.tap('#btn-planner-more'); assert.strictEqual(await expanded(), 'false', 'A second tap closes the menu');
    await app.tap('#btn-planner-more'); await app.tap('#btn-toggle-planner-collapse-main'); assert((await app.box('#planner-header-banner')).height < 55, 'The slim bar');
    await app.tap('.planner-header-collapsed-bar .btn-toggle-planner-collapse'); assert(await app.box('#btn-planner-more'), 'The slim bar opens again');

    // 4. A slow finger (150 ms) beside the small signs on a card still hits the right one, also while the button presses in, and one on the name opens the course
    const card = await app.ev(`(b => { b.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); return b.dataset.code; })(document.querySelector('.planner-course-card .btn-card-move'))`), on = `.planner-course-card[data-code="${card}"] `; await wait(400);
    await app.tap(on + '.btn-card-move', 0, 20, 150); assert(await app.box('.planner-action-sheet-overlay.active'), 'Moving a course opens the list of semesters');
    await app.tap('#sheet-btn-cancel'); assert(await app.box(on + '.btn-card-remove'), 'Nothing moved');
    assert(await app.ev(`(e => { const r = e.getBoundingClientRect(); return !document.elementFromPoint(r.right - 20, r.top + r.height / 2).closest('button'); })(document.querySelector('${on}.course-card-title'))`), 'The name of the course is not covered by a button');
    await app.tap(on + '.btn-card-remove', 0, 20, 150); assert.strictEqual(await app.box(on), null, 'The course is out of the semesters'); await app.close();

    // 5. A tablet and a phone held sideways keep all actions in sight, without the menu
    for (const [width, height] of [[768, 1024], [844, 390]]) {
        app = await open(width, height); const there = await app.ev(`${JSON.stringify(ACTIONS)}.filter(id => document.getElementById(id).offsetWidth)`);
        assert.deepStrictEqual([there, await app.box('#btn-planner-more')], [ACTIONS, null], `At ${width} px`); await app.close();
    }

    console.log('Phone planner test passed'); stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
