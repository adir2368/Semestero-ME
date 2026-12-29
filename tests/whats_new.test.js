// The "new update" window opens once per student, only for an announced version, and the notifications card shows the same announcement.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-news-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 12900 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
    closeBrowser = () => Promise.race([command('Browser.close'), new Promise(r => setTimeout(r, 3000))]); // a browser that is already gone never answers
    const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }); const send = (method, params) => command(method, params, sessionId);
    const ev = async e => {
        let timer; const silent = new Promise((_, no) => { timer = setTimeout(() => no(new Error('The page did not answer for 30 s: ' + e.slice(0, 120))), 30000); });
        const r = await Promise.race([send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }), silent]).finally(() => clearTimeout(timer));
        if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r.failed || (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text));
        return r.result.value;
    };
    const size = async (width, height) => { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 900 }); await wait(400); };
    const picture = async name => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };

    await size(390, 844); await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*'] }); await send('Network.setBypassServiceWorker', { bypass: true });
    const visit = async (stored, dismissedLogin = true) => {
        await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
        // The blank page is outside the app, so it also deletes the second copy of the storage (safe_storage.js)
        if (stored) await ev(`(async () => { await new Promise(r => { const all = indexedDB.deleteDatabase('semestero_storage'); all.onsuccess = all.onerror = r; }); localStorage.clear(); sessionStorage.clear(); const s = ${JSON.stringify(stored)}; Object.keys(s).forEach(k => localStorage.setItem(k, s[k])); })()`);
        await ev(dismissedLogin ? `sessionStorage.setItem('ast_auth_prompt_dismissed', 'true')` : `sessionStorage.removeItem('ast_auth_prompt_dismissed')`);
        await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
        for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && !!window.WhatsNew && !!getGlobalGameState().courses`).catch(() => false); }
        assert(ready, 'The app did not start');
    };
    const isOpen = () => ev(`document.getElementById('whats-new-modal').classList.contains('active')`), seen = () => ev(`localStorage.getItem('ast_whats_new_seen')`);
    // On a busy computer the first start takes long. The short times below are for when it must stay closed
    const opens = async (ms = 30000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(200)) if (await isOpen()) return true; return false; };
    const release = require('../package.json').version, student = extra => ({ ast_user_state_guest: JSON.stringify({ ...state, ...extra }) });
    const problems = [], step = async (what, fn) => { try { await fn(); console.log('✓', what); } catch (e) { problems.push(what); console.error('✗', what, '\n   ', String(e.message).slice(0, 500)); } };

    await step('it opens for a returning student, fits a phone, and does not come back after it is closed', async () => {
        await visit(student()); assert(await opens(), 'did not open'); await wait(500); await picture('window');
        const r = await ev(`(() => { const a = WhatsNew.announcement, b = document.querySelector('#whats-new-modal .modal-content').getBoundingClientRect(), i = document.querySelector('#whats-new-items img');
            return { announced: a.version, inside: b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight, items: document.querySelectorAll('#whats-new-items li').length === a.items.length, picture: !a.picture || (!!i && i.naturalWidth === a.picture.width && i.naturalHeight === a.picture.height && !!i.alt) }; })()`);
        assert(r.inside && r.items && r.picture, JSON.stringify(r));
        assert(r.announced.localeCompare(release, 'en', { numeric: true }) <= 0, 'announced a version that is not out: ' + r.announced);
        assert.equal(await seen(), null); await ev(`document.querySelector('#whats-new-modal .modal-close').click()`); assert.equal(await isOpen(), false); assert.equal(await seen(), r.announced);
        await ev(`saveState()`); assert.equal(await ev(`JSON.parse(localStorage.getItem('ast_user_state_guest')).whatsNewSeen`), r.announced);
        await visit(null); assert.equal(await opens(5000), false, 'opened a second time');
    });
    await step('Escape and the phone back button close it for good', async () => {
        for (const how of [`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))`, `handleMobileBackAction()`]) {
            await ev(`localStorage.removeItem('ast_whats_new_seen')`); await visit(student()); assert(await opens()); await ev(how); assert.equal(await isOpen(), false, how); assert(await seen(), how);
        }
    });
    await step('a student who missed older announcements sees the latest one', async () => { await visit({ ...student(), ast_whats_new_seen: '3.0.9' }); assert(await opens()); });
    await step('it stays away when another device already showed it, and from a new student', async () => {
        await visit(student({ whatsNewSeen: release })); assert.equal(await opens(5000), false, 'other device'); assert(await seen());
        await visit({}); assert.equal(await opens(5000), false, 'new student'); assert(await seen());
    });
    await step('it waits for the login window and for typing', async () => {
        await visit(student(), false); assert.equal(await opens(5000), false, 'over the login window'); assert(await ev(`document.getElementById('auth-modal').classList.contains('active')`));
        await ev(`AuthSync.closeAuthModal(); const i = document.createElement('input'); i.id = 'typing'; document.body.append(i); i.focus()`); assert.equal(await opens(3000), false, 'while typing');
        await ev(`document.getElementById('typing').blur()`); assert(await opens(), 'did not open afterwards'); await ev(`WhatsNew.close()`);
    });
    await step('the card in the notifications panel shows the same announcement and opens the window', async () => {
        await ev(`openNotificationDrawer()`); await wait(500); await picture('card');
        const r = await ev(`({ badge: document.getElementById('notif-system-update-badge').textContent, text: document.getElementById('notif-system-update-desc').textContent, a: WhatsNew.announcement })`);
        assert.equal(r.badge, 'v' + r.a.version); r.a.items.forEach(i => assert(r.text.includes(i.title), i.title));
        await ev(`document.getElementById('notif-system-update-card').click()`); assert.equal(await isOpen(), true);
    });
    console.log(problems.length ? `${problems.length} failed` : 'All passed'); await stop(problems.length ? 1 : 0);
})().catch(e => { console.error(e); stop(1); });
