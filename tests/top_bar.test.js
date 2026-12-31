// The top bar: one row with one height, centered, in the agreed order, with nothing cut or on top of each other. On a phone the numbers have their own row, on a wide screen they stand in the middle. Every part still opens what it should.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-top-bar-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };
const student = fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8');

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 11800 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', ...(process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
    closeBrowser = () => Promise.race([command('Browser.close'), wait(3000)]);

    // The buttons from the left, the numbers from the left
    const buttons = ['#btn-open-command-palette', '#btn-global-sync', '#btn-open-grade-sheet', '#btn-open-analytics', '#btn-notification-bell'], numbers = ['#stat-item-gpa', '#stat-item-credits', '#stat-item-open-tasks', '#stat-item-completed-courses'];
    const taps = { '#stat-item-gpa': 'openAnalyticsModal', '#stat-item-credits': 'openAnalyticsModal', '#btn-open-analytics': 'openAnalyticsModal', '#stat-item-open-tasks': 'setActiveMainTab', '#stat-item-completed-courses': 'AttendanceHub.openModal', '#btn-open-command-palette': 'openCommandPalette', '#btn-open-grade-sheet': 'openGradeSheetModal', '#hud-char-avatar': 'AuthSync.openAuthModal', '#btn-hud-login-top': 'AuthSync.openAuthModal' };
    for (const [name, width, height, mobile, unit, highest] of [['tablet', 876, 1300, true, 46, 70], ['narrow tablet', 800, 1280, true, 46, 70], ['tablet on its side', 1340, 800, true, 46, 70], ['phone', 384, 800, true, 44, 115], ['narrow phone', 360, 780, true, 44, 115], ['small phone', 340, 700, true, 44, 115], ['computer', 1440, 900, false, 46, 70], ['small window', 780, 800, false, 46, 70]]) {
        const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }); const send = (method, params) => command(method, params, sessionId);
        const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r)); return r.result.value; };
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
        if (mobile) await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' });
        await send('Page.enable'); await send('Network.enable'); await send('Network.setBypassServiceWorker', { bypass: true });
        await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*', '*technion-sap-info-fetcher*'] });
        await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
        await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(student)})`);
        await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
        for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`document.readyState === 'complete' && document.getElementById('stat-credits').textContent === '38.5'`).catch(() => false); }
        assert(ready, name + ': the app did not start'); await wait(800);
        for (const signedIn of [false, true]) { // one page for both, signed out first
        const label = `${name}, ${signedIn ? 'signed in' : 'signed out'}`;
        if (signedIn) await ev(`AuthSync.isLoggedIn = () => true; AuthSync.getActiveUser = () => ({ id: 'someone', name: 'Student', avatar: '🚀' }); AuthSync.updateHudAuthControls()`);
        await wait(200); const account = signedIn ? '#hud-char-avatar' : '#btn-hud-login-top', row = width > 768 ? ['.hud-logo', ...numbers, ...buttons, account] : null;
        const seen = await ev(`(() => { const parts = {}; for (const s of ${JSON.stringify(['.hud-logo', ...numbers, ...buttons, account])}) { const e = document.querySelector(s), b = e.getBoundingClientRect(); parts[s] = { left: b.left, right: b.right, top: b.top, bottom: b.bottom, high: Math.round(b.height), wide: b.width }; }
            const bar = document.querySelector('.hud-header'), b = bar.getBoundingClientRect(), cut = [...bar.querySelectorAll('.stat-label, .stat-value, .degree-title-text')].filter(e => { if (!e.offsetWidth) return false; const words = document.createRange(); words.selectNodeContents(e); const w = words.getBoundingClientRect(), box = (e.closest('.stat-item, .hud-logo')).getBoundingClientRect(); return w.left < box.left || w.right > box.right || w.top < box.top || w.bottom > box.bottom; }).map(e => e.textContent);
            return { parts, cut, high: bar.offsetHeight, top: b.top, bottom: b.bottom, right: b.right, shown: [${JSON.stringify('#hud-char-avatar')}, '#btn-hud-login-top', '#btn-hud-user-chip'].filter(s => { const e = document.querySelector(s); return e && e.offsetWidth; }) }; })()`);
        const p = seen.parts, inOrder = list => list.forEach((s, i) => { if (i) assert(p[list[i - 1]].right <= p[s].left, `${label}: ${s} is not to the right of ${list[i - 1]}`); });
        assert.deepStrictEqual(seen.shown, [account], label + ': one way to the account'); assert.deepStrictEqual(seen.cut, [], label + ': cut text');
        for (const s of [...numbers, ...buttons]) assert.strictEqual(p[s].high, unit, `${label}: ${s} has another height`);
        assert(seen.high <= highest, `${label}: the top is ${seen.high} px high`); assert(p[account].right <= seen.right, label + ': the account is cut');
        for (const list of row ? [row] : [['.hud-logo', ...buttons, account], numbers]) { inOrder(list); const middle = s => (p[s].top + p[s].bottom) / 2; for (const s of list) assert(Math.abs(middle(s) - middle(list[1])) <= 1, `${label}: ${s} is not centered`); }
        const above = Math.min(...Object.values(p).map(b => b.top)) - seen.top, below = seen.bottom - Math.max(...Object.values(p).map(b => b.bottom)); assert(Math.abs(above - below) <= 2, `${label}: ${above} px above and ${below} px below`);
        if (width >= 1240) assert(Math.abs((p['#stat-item-gpa'].left + p['#stat-item-completed-courses'].right) / 2 - width / 2) <= 3, label + ': the numbers are not in the middle');
        if (width >= 1240 && !signedIn) for (const font of ['serif', 'monospace', 'sans-serif']) { // a computer can draw the login button with another font
            const off = await ev(`(() => { const all = document.querySelectorAll('#btn-hud-login-top, #btn-hud-login-top *'), at = s => document.querySelector(s).getBoundingClientRect(); all.forEach(e => e.style.setProperty('font-family', '${font}', 'important')); const x = (at('#stat-item-gpa').left + at('#stat-item-completed-courses').right) / 2 - innerWidth / 2; all.forEach(e => e.style.removeProperty('font-family')); return x; })()`);
            assert(Math.abs(off) <= 1, `${label}: with a ${font} login button the numbers are ${off} px from the middle`); }
        for (const [s, opens] of Object.entries(taps)) { if (!p[s]) continue; // a real press in the middle of the part
            await ev(`(() => { window.opened = []; for (const n of ${JSON.stringify([...new Set(Object.values(taps))])}) { const [a, b] = n.split('.'), owner = b ? window[a] : window; owner[b || a] = () => { opened.push(n); }; } })()`);
            const x = (p[s].left + p[s].right) / 2, y = (p[s].top + p[s].bottom) / 2; for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await wait(60);
            assert.strictEqual(await ev('opened.join()'), opens, `${label}: ${s} opens something else`); }
        console.log(`${label}: ok, ${seen.high} px high`);
        }
        await command('Target.closeTarget', { targetId });
    }
    await stop(0);
})().catch(async e => { console.error('FAILED', e); await stop(1); });
