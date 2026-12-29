// The login window opens by itself one second after the start. It must not clear, reopen or cover what the student already did.
// The test holds that one timer and fires it by hand, so the result does not depend on how fast the computer is.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'); const wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
const HOLD_TIMER = `(() => { const real = window.setTimeout; window.__autoLogin = []; window.setTimeout = function (fn, ms, ...rest) {
    if (ms === 1000 && String(fn).includes("openAuthModal('login')")) { window.__autoLogin.push(fn); return 0; }
    return real.call(window, fn, ms, ...rest); }; })()`;
let browser; const stop = code => { if (browser) browser.kill(); process.exit(code); };
(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
    const server = http.createServer((q, s) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); s.end(e ? '' : b); }); });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}/index.html`; const dport = +process.env.TEST_PORT || 9800 + process.pid % 400;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + dport, '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'sem-login-start-')), '--no-first-run', '--window-size=420,860', 'about:blank'], { stdio: 'ignore' });
    let t; for (let i = 0; i < 40 && !t; i++) { await wait(300); try { t = (await (await fetch(`http://127.0.0.1:${dport}/json`)).json()).find(x => x.type === 'page'); } catch {} }
    const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const cb = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) cb[d.id]?.(d.result || d.error); };
    const send = (method, params = {}) => new Promise(r => { cb[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
    const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(e + ': ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; };
    const start = async () => {
        await ev(`sessionStorage.clear()`).catch(() => {}); await send('Page.navigate', { url: base });
        for (let i = 0; i < 150; i++) { if (await ev(`location.href.startsWith('http') && window.__autoLogin?.length === 1`).catch(() => false)) return; await wait(200); }
        throw new Error('The automatic login window was never scheduled');
    };
    const secondPasses = () => ev(`window.__autoLogin.forEach(fn => fn())`); const active = i => ev(`document.getElementById('${i}').classList.contains('active')`);
    const ok = async (name, fn) => { await start(); await fn(); console.log('✓', name); };
    await send('Page.enable'); await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*'] }); await send('Page.addScriptToEvaluateOnNewDocument', { source: HOLD_TIMER });

    await ok('a guest who did nothing still gets the login window', async () => {
        assert.equal(await active('auth-modal'), false); await secondPasses(); assert.equal(await active('auth-modal'), true); assert.equal(await ev(`!!document.getElementById('auth-password-input')`), true);
    });
    await ok('text typed in the first second stays, and so does the cursor', async () => {
        await ev(`AuthSync.openAuthModal()`); await ev(`document.getElementById('auth-password-input').value = 'abcd'; document.getElementById('auth-username-input').focus()`); await send('Input.insertText', { text: 'noa@example.com' });
        await secondPasses(); await send('Input.insertText', { text: '.il' });
        assert.equal(await ev(`document.getElementById('auth-username-input').value`), 'noa@example.com.il'); assert.equal(await ev(`document.getElementById('auth-password-input').value`), 'abcd');
    });
    await ok('a window closed in the first second does not come back', async () => {
        await ev(`AuthSync.openAuthModal()`); await ev(`AuthSync.closeAuthModal()`); await secondPasses(); assert.equal(await active('auth-modal'), false);
    });
    await ok('the login window does not cover the sign-up window', async () => {
        await ev(`AuthSync.openAuthModal()`); await ev(`AuthSync.renderAuthModal('register')`); await secondPasses(); assert.equal(await active('auth-modal'), false); assert.equal(await active('onboarding-wizard-modal'), true);
    });
    await ok('privacy can be read from the sign-up window, and what was typed stays', async () => {
        await ev(`AuthSync.openAuthModal()`); await ev(`AuthSync.renderAuthModal('register')`); await ev(`document.getElementById('onboarding-student-name-input').value = 'noa'`);
        const onTop = i => ev(`(() => { const e = document.getElementById('${i}'), r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!hit && e.contains(hit); })()`);
        const becomes = async (i, what) => { for (let n = 0; n < 50; n++) { if (await onTop(i)) return; await wait(100); } assert.fail(what); };
        const open = async () => { await ev(`document.getElementById('btn-signup-privacy').scrollIntoView({ block: 'center', behavior: 'instant' })`); await becomes('btn-signup-privacy', 'The privacy link is covered'); await ev(`document.getElementById('btn-signup-privacy').click()`); await becomes('privacy-close-btn', 'The privacy page is covered by the sign-up window'); };
        const signUpStays = async how => { await becomes('btn-signup-privacy', `${how}: the sign-up window did not come back`); assert.equal(await active('privacy-policy-modal'), false, how); assert.equal(await active('onboarding-wizard-modal'), true, how); assert.equal(await ev(`document.getElementById('onboarding-student-name-input').value`), 'noa', how); };
        await open(); await ev(`document.getElementById('privacy-close-btn').click()`); await signUpStays('Closed with the X');
        await open(); await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await signUpStays('Closed with Escape');
        await open(); await ev(`window.handleMobileBackAction()`); await signUpStays('Closed with the back button of the phone');
    });
    await ok('a student who already logged in is not asked again', async () => {
        await ev(`AuthSync.isLoggedIn = () => true; true`); await secondPasses(); assert.equal(await active('auth-modal'), false);
    });
    console.log('Login window start tests passed'); stop(0);
})().catch(e => { console.error('✗', e); stop(1); });
