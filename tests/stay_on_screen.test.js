// A student who opens the app and moves to another screen must stay there. The files of a new version arrive a moment after the app
// opens, and the page used to load again at that moment: the study tracker jumped back to the course map, and typed words were lost.
// Runs the real app in Chrome as a phone, a tablet and a computer. The server holds back the last file of the service worker, so each
// check decides when "a moment after" is, and nothing depends on the speed of this computer.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms)), NOW = require(path.join(ROOT, 'package.json')).version;
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };
const ANDROID = 'Mozilla/5.0 (Linux; Android 16; SM-S928B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
const DEVICES = [['phone', 412, 892, ANDROID], ['tablet', 1280, 800, ANDROID.replace('Mobile ', '')], ['computer', 1440, 900, null]];
const STATE = fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8');
let browser; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-stay-'));
const stop = async code => { if (browser) browser.kill(); await wait(800); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

(async () => {
    let live = NOW, held = null, release = () => {};
    const hold = () => { held = new Promise(r => { release = () => { held = null; r(); }; }); };
    const server = http.createServer(async (q, s) => {
        const name = decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$/, '/index.html'), file = path.join(ROOT, name);
        if (name === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        if (!file.startsWith(ROOT) || !fs.existsSync(file)) { s.writeHead(404); return s.end(); }
        if (name === '/widgets.html' && held) await held;
        let body = fs.readFileSync(file); if (live !== NOW && /\.(html|js|json)$/.test(name)) body = body.toString('utf8').split(NOW).join(live);
        s.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' }); s.end(body);
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 14200 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', '--proxy-server=127.0.0.1:9', '--proxy-bypass-list=127.0.0.1', 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
    const problems = [];

    for (const [device, width, height, userAgent] of DEVICES) {
        live = NOW; release();
        const { browserContextId } = await command('Target.createBrowserContext'); let send, ev, targetId;
        const until = async (e, what) => { for (let i = 0; i < 400; i++) { if (await ev(e)) return; await wait(150); } throw new Error(what); };
        const newTab = async () => {
            const old = targetId; ({ targetId } = await command('Target.createTarget', { url: 'about:blank', browserContextId }));
            const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }); send = (method, params) => command(method, params, sessionId);
            ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); return r.result && !r.exceptionDetails ? r.result.value : undefined; };
            if (old) await command('Target.closeTarget', { targetId: old });
            await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: Boolean(userAgent) });
            await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source: `sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_whats_new_seen', '999')` }); // without the login window and the "new update" window
            if (userAgent) { await send('Emulation.setUserAgentOverride', { userAgent }); await send('Emulation.setTouchEmulationEnabled', { enabled: true }); }
        };
        // Closes the app and opens it again. "opened" is lost when the page loads again.
        const open = async expected => {
            await newTab(); await send('Page.navigate', { url: site + '/' });
            await until(`document.readyState === 'complete' && window.APP_VERSION === '${expected}' && !!window.gameState && !!gameState.courses`, 'the app did not start on ' + expected); await ev('window.opened = true');
        };
        const tap = async selector => {
            const at = await ev(`(() => { const b = document.querySelector('${selector}').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
            if (userAgent) { await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] }); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
            else for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
        };
        const moveTo = async tab => { await tap('#tab-' + tab); await until(`window.currentActiveTab === '${tab}'`, `a tap did not open ${tab}`); };
        const workerIs = v => until(`navigator.serviceWorker.getRegistration().then(async r => !!navigator.serviceWorker.controller && !!r.active && r.active.state === 'activated' && !r.installing && !r.waiting && (await caches.keys()).includes('semestero-me-v${v}'))`, 'the files of ' + v + ' did not arrive');
        // Like coming back to the app. The app also looks by itself when it opens, and the browser joins a second look to one that is still
        // running. That one may have read the old version just before the new one went live, so it is waited for first.
        const lookForNew = () => ev(`navigator.serviceWorker.getRegistration().then(async r => { await r.update().catch(() => {}); r.update().catch(() => {}); })`);
        const stayedOn = async tab => { await wait(1500); assert.equal(await ev('window.opened'), true, 'the page loaded again'); assert.equal(await ev('window.currentActiveTab'), tab); };
        const check = async (what, fn) => { try { await fn(); console.log('✓', device + ':', what); } catch (e) { problems.push(what); console.error('✗', device + ':', what, '\n   ', e.message); } };

        await newTab(); await send('Page.navigate', { url: site + '/blank' }); await until(`location.pathname === '/blank'`, 'no blank page');
        await ev(`localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '999'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(STATE)})`);

        await check('the very first opening keeps the screen', async () => { hold(); await open(NOW); await moveTo('study'); release(); await workerIs(NOW); await stayedOn('study'); });
        await check('opening again keeps the screen', async () => { await open(NOW); await moveTo('tasks'); await workerIs(NOW); await stayedOn('tasks'); });
        await check('the first opening after a new version keeps the screen', async () => { live = '99.0.0'; hold(); await open(live); await moveTo('study'); release(); await workerIs(live); await stayedOn('study'); });
        await check('a new version that arrives during use keeps the screen, the typed words and the scroll, and offers the update', async () => {
            await open('99.0.0'); await moveTo('settings'); live = '99.1.0';
            await ev(`(() => { const screen = document.getElementById('settings-workspace'); screen.querySelectorAll('details').forEach(d => { d.open = true; });
                const field = [...screen.querySelectorAll('input[type="text"], textarea')].find(e => e.offsetHeight > 0 && !e.readOnly && !e.disabled); field.value = ''; field.focus(); window.halfTyped = field; })()`);
            await send('Input.insertText', { text: 'חצי מיל' }); const now = () => ev(`[halfTyped.value, Math.round(document.getElementById('settings-workspace').scrollTop)]`);
            await until(`(() => { const screen = document.getElementById('settings-workspace'); if (screen.scrollTop === 240) return true; screen.scrollTo({ top: 240, behavior: 'instant' }); })()`, 'the screen did not scroll'); // focus() may still be scrolling
            await wait(300); assert.deepEqual(await now(), ['חצי מיל', 240]);
            await lookForNew(); await workerIs(live); await until(`!!document.getElementById('mobile-update-now')`, 'the update is not offered');
            await ev('window.checkRemoteAppVersion(false)'); await stayedOn('settings');
            assert.deepEqual(await now(), ['חצי מיל', 240]); await ev(`halfTyped.blur()`); await until(`!document.querySelector('.mobile-keyboard-open')`, 'the keyboard layout stayed'); await wait(700); // the tab bar comes back
        });
        await check('the update button returns to the same screen', async () => {
            await moveTo('study'); await tap('#mobile-update-now'); await until(`window.APP_VERSION === '99.1.0' && document.readyState === 'complete' && !window.opened`, 'the new version did not load');
            await until(`window.currentActiveTab === 'study' && document.getElementById('study-workspace').offsetHeight > 0`, 'another screen opened');
        });
        await check('a page that nobody touched still updates by itself', async () => {
            await open('99.1.0'); await workerIs('99.1.0'); live = '99.2.0'; await lookForNew();
            await until(`window.APP_VERSION === '99.2.0' && document.readyState === 'complete'`, 'it stayed on the old version'); await until(`window.currentActiveTab === 'study'`, 'another screen opened');
        });
        await command('Target.disposeBrowserContext', { browserContextId });
    }
    console.log(problems.length ? `${problems.length} checks failed` : 'Stay on screen tests passed'); await stop(problems.length ? 1 : 0);
})().catch(e => { console.error('✗', e.message); stop(1); });
