// The top bar: the picture and the five buttons have one size, nothing is cut or overlaps, and it stays low. On a tablet the numbers stand beside the progress.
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

    for (const [name, width, height, mobile, unit, highest] of [['tablet', 876, 1300, true, 40, 125], ['tablet on its side', 1340, 800, true, 40, 75], ['phone', 384, 800, true, 32, 160], ['small phone', 340, 700, true, 32, 180], ['computer', 1440, 900, false, 36, 76], ['small window', 1100, 800, false, 36, 76]]) {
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
        for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`document.readyState === 'complete' && document.getElementById('char-level').textContent.startsWith('24.4')`).catch(() => false); }
        assert(ready, name + ': the app did not start'); await wait(800);
        const seen = await ev(`(() => { const box = e => { const b = e.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, size: Math.round(b.width) + 'x' + Math.round(b.height) }; }, one = s => box(document.querySelector(s));
            const words = document.createRange(); words.selectNodeContents(document.getElementById('char-level'));
            return { high: document.querySelector('.hud-header').offsetHeight, buttons: [...document.querySelectorAll('.hud-card-actions .btn-hud-bell, #btn-global-sync')].filter(b => b.offsetWidth).map(b => ({ id: b.id, ...box(b) })),
                picture: one('#hud-char-avatar'), info: one('.char-info'), bar: one('#hud-xp-bar-container'), credits: one('#xp-text'), percent: box(words), card: one('.character-card'), stats: one('.hud-stats') }; })()`);
        assert.strictEqual(seen.buttons.length, 5, name + ': five buttons');
        for (const b of [...seen.buttons, seen.picture]) assert.strictEqual(b.size, `${unit}x${unit}`, `${name}: ${b.id || 'the picture'} has another size`);
        assert(seen.high <= highest, `${name}: the top is ${seen.high} px high`);
        for (const part of ['credits', 'percent']) assert(seen[part].left >= seen.bar.left && seen[part].right <= seen.bar.right, `${name}: ${part} is cut`);
        assert(seen.percent.bottom <= seen.bar.top + 3, name + ': the percentage covers the bar');
        assert(Math.max(...seen.buttons.map(b => b.right)) <= seen.info.left && seen.info.right <= seen.picture.left, name + ': parts overlap');
        if (name.startsWith('tablet')) assert(seen.stats.right <= seen.card.left && Math.abs(seen.stats.top - seen.card.top) < 1 && Math.abs(seen.stats.bottom - seen.card.bottom) < 1, name + ': the numbers are not beside the progress');
        console.log(`${name}: ok, ${seen.high} px high`); await command('Target.closeTarget', { targetId });
    }
    await stop(0);
})().catch(async e => { console.error('FAILED', e); await stop(1); });
