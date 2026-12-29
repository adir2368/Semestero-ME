// The degree planner on a tablet: held upright, the semesters use the whole width and end at two thirds of the screen, and the rules and the course list are under them. Other screens keep their layout.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser; const stop = code => { if (browser) browser.kill(); process.exit(code); };
const student = fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8');
(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => fs.readFile(path.join(ROOT, decodeURIComponent(q.url.split('?')[0])), (e, b) => {
        s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(q.url.split('?')[0])] || 'application/octet-stream' }); s.end(e ? '' : b);
    }));
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const port = +process.env.TEST_PORT || 11900 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'sem-tablet-')), '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let page; for (let i = 0; i < 40 && !page; i++) { await wait(300); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); } catch {} }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) pending[d.id](d.result || d.error); };
    const send = (method, params = {}) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
    const ev = async e => {
        const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
        if (!r.result || r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails || r)); return r.result.value;
    };
    await send('Network.enable'); await send('Network.setBypassServiceWorker', { bypass: true }); await send('Page.enable');
    await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*', '*technion-sap-info-fetcher*', '*raw.githubusercontent.com*', '*semestero.me*'] });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `navigator.serviceWorker.register = () => new Promise(() => {}); sessionStorage.setItem('ast_auth_prompt_dismissed','true'); localStorage.setItem('ast_onboarding_shown','true'); localStorage.setItem('ast_whats_new_seen','99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(student)})` });

    const size = (width, height, touch, screenHeight = height) => send('Emulation.setDeviceMetricsOverride', { width, height, screenWidth: width, screenHeight, deviceScaleFactor: 1, mobile: touch });
    const open = async (width, height, touch) => {
        await send('Emulation.setTouchEmulationEnabled', { enabled: touch }); await size(width, height, touch);
        await send('Emulation.setUserAgentOverride', { userAgent: `Mozilla/5.0 (${touch ? 'Linux; Android 14; SM-X710' : 'Windows NT 10.0; Win64; x64'}) AppleWebKit/537.36 Chrome/120.0 Safari/537.36` }); // the menu is at the bottom on Android
        await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/index.html?w=${width}x${height}` });
        let ready = false; for (let i = 0; i < 300 && !ready; i++) { await wait(200); ready = await ev(`location.search === '?w=${width}x${height}' && document.readyState === 'complete' && typeof window.setActiveMainTab === 'function' && Object.keys(gameState?.courses || {}).length > 0`).catch(() => false); }
        assert(ready, 'The app did not start');
        await ev(`document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active')); setActiveMainTab('planner')`); await wait(700);
    };
    const layout = () => ev(`(() => { const r = s => document.querySelector(s).getBoundingClientRect(), board = r('.planner-board-area'), side = r('.planner-sidebar'), main = document.querySelector('.planner-main-container');
        return { under: side.top >= board.bottom && side.right > board.left + 1, boardWidth: board.width / main.clientWidth, sideWidth: side.width / main.clientWidth,
            whole: [...document.querySelectorAll('.planner-semester-col')].filter(c => (b => b.left >= board.left - 1 && b.right <= board.right + 1)(c.getBoundingClientRect())).length, bottom: board.bottom / innerHeight }; })()`);

    for (const [width, height, atLeast] of [[876, 1220, 3], [800, 1280, 2]]) {
        const at = `Tablet ${width}x${height}: `; await open(width, height, true); const now = await layout();
        assert(now.under, at + 'the rules are not under the semesters');
        assert(now.boardWidth > 0.9 && now.sideWidth > 0.9, at + 'the full width is not used ' + JSON.stringify(now));
        assert(now.whole >= atLeast, at + `only ${now.whole} whole semesters are visible`);
        assert(Math.abs(now.bottom - 2 / 3) < 0.01, at + `the semesters end at ${Math.round(now.bottom * 100)}% of the screen`);
        // Every course of a long semester can be reached inside its column
        const lost = await ev(`(async () => { const lost = []; for (const list of document.querySelectorAll('.planner-course-list')) { const card = list.querySelector('.planner-course-card:last-of-type'); if (!card) continue;
            list.closest('.planner-semester-col').scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' }); list.scrollTo({ top: list.scrollHeight, behavior: 'instant' }); await new Promise(r => setTimeout(r, 50));
            const r = card.getBoundingClientRect(); if (!card.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 4))) lost.push(card.dataset.code); } return lost; })()`);
        assert.deepStrictEqual(lost, [], at + 'the last course of a semester cannot be reached');
        const covered = await ev(`[...document.querySelectorAll('.semester-col-header')].filter(h => { const parts = [...h.querySelectorAll('.semester-col-title, .planner-active-sem-badge, button, .semester-col-credits')].map(e => e.getBoundingClientRect());
            return parts.some((a, i) => parts.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)); }).length`);
        assert.strictEqual(covered, 0, at + 'parts of a semester title cover each other');
        // A finger has at least 44 px on "מבחנים", and the header above it stays low (two lines are 55 px, and 57 with the letters of Windows)
        const small = await ev(`[...document.querySelectorAll('.semester-col-header')].map(h => { const b = h.querySelector('button'); b.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' });
            const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; let high = 0; for (let d = -40; d <= 40; d++) if (b.contains(document.elementFromPoint(x, y + d))) high++; return [high, h.offsetHeight]; }).filter(([high, header]) => high < 44 || header > 58)`);
        assert.deepStrictEqual(small, [], at + 'the exam buttons are hard to hit, or their header is too high');
        const end = await ev(`(() => { const m = document.querySelector('.planner-main-container'); m.scrollTo({ top: m.scrollHeight, behavior: 'instant' }); const b = document.getElementById('btn-open-graduation-clearance'), r = b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })()`);
        assert(end, at + 'scrolling does not reach the end of the rules');
    }
    await size(800, 480, true, 1280); await wait(300); assert((await layout()).under, 'The open keyboard changes the layout');

    for (const [name, width, height, touch] of [['Tablet held sideways', 1280, 800, true], ['Phone held sideways', 844, 390, true], ['Narrow computer window', 876, 900, false]]) {
        await open(width, height, touch);
        // A PC with a physical touchscreen keeps (any-pointer: coarse) true even with touch emulation off; non-touch hosts (and CI) still verify this case.
        if (!touch && await ev(`matchMedia('(any-pointer: coarse)').matches`)) continue;
        assert(!(await layout()).under, name + ': the layout changed');
    }
    console.log('Tablet planner test passed'); stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
