// Changes stay when the app is swiped away right after them. A swipe stops the app without a goodbye, so here the browser is killed, not closed.
// localStorage reaches the disk late, so every change has a second copy in IndexedDB (safe_storage.js).
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn, spawnSync } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
const windows = process.platform === 'win32', profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-kept-')), KEY = 'AIzaTestKey_0123456789', port = +process.env.TEST_PORT || 14300 + process.pid % 300;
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

    const settled = async (ev, what, expression, expected) => { let got; for (let i = 0; i < 50; i++) { got = await ev(expression).catch(() => undefined); if (got === expected) return; await wait(150); } assert.equal(got, expected, what); };
    const grade = `gameState.targetGpa`, setGrade = (ev, value) => ev(`gameState.targetGpa = ${value}; notifyStateChanged({ tab: 'settings' })`);

    // 1. A new AI key and a changed target grade, swiped away two seconds later. The page starts over once, not again and again
    let ev = await openApp(); await setGrade(ev, 91.5); await save(ev, KEY); await wait(2000); await kill();
    ev = await openApp(); await until(ev, 'the key is gone after closing the app', KEY); await settled(ev, 'the change is gone after closing the app', grade, 91.5);
    await settled(ev, 'the AI buttons are hidden', `document.body.classList.contains('v340-ai-connected')`, true);
    await settled(ev, 'Settings asks for the key again', `document.getElementById('ai-settings-key').value`, KEY);
    await ev(`window.sameStart = true`); await wait(2500); assert.equal(await ev(`window.sameStart`), true, 'the page keeps starting over');

    // 2. A newer change wins over the older one, and what was removed stays removed
    await setGrade(ev, 88.5); await wait(1500); await setGrade(ev, 87.5); await ev(`document.querySelector('[data-ai-clear="ai-settings"]').click(); localStorage.setItem('kept_test', 'a')`); await wait(2000); await kill();
    ev = await openApp(); await settled(ev, 'an older change came back', grade, 87.5); await until(ev, 'the removed key came back', ''); assert.equal(await ev(`localStorage.getItem('kept_test')`), 'a');

    // 3. What the browser did write is not replaced by the second copy, also when the app starts with nothing lost
    await ev(`localStorage.setItem('kept_test', 'b')`); await wait(500); await ev(`location.reload()`).catch(() => {}); await wait(2500);
    await settled(ev, 'the last value', `localStorage.getItem('kept_test')`, 'b'); await settled(ev, 'the state', grade, 87.5);

    // 4. Erasing everything on the device erases the second copy too, also after another swipe, and also when the page starts over before the second copy knows of it
    await save(ev, KEY); await ev(`window.SemesteroDialog.confirm = async () => true; localStorage.setItem('kept_big', 'x'); setTimeout(() => { IDBDatabase.prototype.transaction = () => { throw new Error('the page is gone'); }; confirmAndWipeLocalData(); }, 1000); 0`).catch(() => {}); await wait(4500);
    await settled(ev, 'the second copy still holds what was erased', `new Promise(r => { const o = indexedDB.open('semestero_storage', 1); o.onsuccess = () => { const all = o.result.transaction('changes').objectStore('changes').getAllKeys(); all.onsuccess = () => { o.result.close(); r(all.result.filter(k => /^kept_/.test(k)).join()); }; }; })`, '');
    await until(ev, 'the key came back after erasing', ''); await kill();
    ev = await openApp(); await wait(1500); await until(ev, 'the key came back after erasing and closing', ''); assert.equal(await ev(`localStorage.getItem('kept_test')`), null);

    console.log('PASS kept_after_swipe');
    await stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
