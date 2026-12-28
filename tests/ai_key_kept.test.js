// The AI key stays after the app is swiped away right after saving. A swipe stops the app without a goodbye, so here the browser is killed, not closed.
// localStorage reaches the disk late, so the key has a second copy in IndexedDB (ai_assistant.js).
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn, spawnSync } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
const windows = process.platform === 'win32', profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-aikept-')), KEY = 'AIzaTestKey_0123456789', port = +process.env.TEST_PORT || 14300 + process.pid % 300;
let browser = null;
// The browser and all its processes at once, before any of them can still write something
const kill = async () => {
    if (!browser) return; const gone = new Promise(r => browser.on('exit', r));
    if (windows) spawnSync('taskkill', ['/PID', String(browser.pid), '/T', '/F']); else { try { process.kill(-browser.pid, 'SIGKILL'); } catch {} }
    await Promise.race([gone, wait(5000)]); browser = null; await wait(800);
};
const stop = async code => { await kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`;

    // Opens the browser on the same profile and starts the app
    const openApp = async () => {
        browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore', detached: !windows });
        let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
        assert(version, 'The browser did not start');
        const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
        ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
        const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
        const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }); const send = (method, params) => command(method, params, sessionId);
        const ev = async e => {
            const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
            if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r.failed || (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text));
            return r.result.value;
        };
        await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*idofangbentov*', '*cheesefork.cf*', '*technion-sap-info-fetcher*', '*generativelanguage*'] }); await send('Network.setBypassServiceWorker', { bypass: true });
        await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
        for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses && !!window.SemesteroAI`).catch(() => false); }
        assert(ready, 'The app did not start'); return ev;
    };
    const until = async (ev, what, expected) => { let got; for (let i = 0; i < 40; i++) { got = await ev(`SemesteroAI.loadConfig().apiKey`); if (got === expected) return; await wait(150); } assert.equal(got, expected, what); };
    const save = (ev, key) => ev(`SemesteroAI.saveConfig({ provider: 'gemini', apiKey: '${key}', model: 'gemini-3.8-flash' })`);

    // 1. Saved, and swiped away two seconds later
    let ev = await openApp(); await save(ev, KEY); await wait(2000); await kill();
    ev = await openApp(); await until(ev, 'the key is gone after closing the app', KEY);
    assert(await ev(`document.body.classList.contains('v340-ai-connected')`), 'the AI buttons are hidden');
    assert.equal(await ev(`document.getElementById('ai-settings-key').value`), KEY, 'Settings asks for the key again');

    // 2. A changed key and a removed key also stay that way
    await save(ev, KEY + 'new'); await wait(2000); await kill();
    ev = await openApp(); await until(ev, 'the old key came back', KEY + 'new');
    await ev(`document.querySelector('[data-ai-clear="ai-settings"]').click()`); await wait(2000); await kill();
    ev = await openApp(); await wait(1500); await until(ev, 'the removed key came back', '');

    // 3. A key from an older version has no second copy yet: opening the app makes one
    await ev(`SemesteroAI.forgetConfig().then(() => localStorage.setItem('semestero_byok_ai_config', JSON.stringify({ provider: 'gemini', apiKey: '${KEY}old', model: '' })))`);
    await ev(`location.reload()`).catch(() => {}); await wait(3000); await until(ev, 'the older key', KEY + 'old');
    await ev(`localStorage.removeItem('semestero_byok_ai_config')`); await ev(`location.reload()`).catch(() => {}); await wait(3000); await until(ev, 'no second copy of the older key', KEY + 'old');

    // 4. Erasing everything on the device erases the second copy too
    await ev(`window.SemesteroDialog.confirm = async () => true; confirmAndWipeLocalData()`).catch(() => {}); await wait(4000); await until(ev, 'the key came back after erasing', '');

    console.log('PASS ai_key_kept');
    await stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
