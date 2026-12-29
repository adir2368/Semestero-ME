// In every window a finger can scroll to the last button, in real Chrome on an upright phone, a small phone and a phone on its side.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser; const stop = code => { if (browser) browser.kill(); process.exit(code); };
(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => fs.readFile(path.join(ROOT, decodeURIComponent(q.url.split('?')[0])), (e, b) => {
        s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(q.url.split('?')[0])] || 'application/octet-stream' }); s.end(e ? '' : b);
    }));
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const port = +process.env.TEST_PORT || 9900 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'sem-last-button-')), '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let page; for (let i = 0; i < 40 && !page; i++) { await wait(300); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); } catch {} }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) pending[d.id](d.result || d.error); };
    const send = (method, params = {}) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
    const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); assert(!r.exceptionDetails, r.exceptionDetails?.exception?.description); return r.result.value; };
    await send('Network.enable'); await send('Network.setBypassServiceWorker', { bypass: true }); await send('Network.setBlockedURLs', { urls: ['*cheesefork.cf*', '*technion-sap-info-fetcher*'] }); await send('Page.enable');
    await send('Emulation.setTouchEmulationEnabled', { enabled: true }); await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `navigator.serviceWorker.register = () => new Promise(() => {}); sessionStorage.setItem('ast_auth_prompt_dismissed','true'); localStorage.setItem('ast_onboarding_shown','true'); localStorage.setItem('ast_whats_new_seen','99')` });
    const url = `http://127.0.0.1:${server.address().port}/index.html`;
    for (const [width, height] of [[411, 840], [360, 640], [840, 380]]) {
        const at = `${width}x${height}`;
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
        await send('Page.navigate', { url: `${url}?w=${width}` });
        let ready = false; for (let i = 0; i < 300 && !ready; i++) { await wait(200); ready = await ev(`location.search === '?w=${width}' && document.readyState === 'complete' && typeof window.openAnalyticsModal === 'function' && Object.keys(gameState?.courses || {}).length > 0`); } assert(ready, 'The app did not start');
        const seen = await ev(`(async () => { const found = [], pause = ms => new Promise(r => setTimeout(r, ms));
            document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'));
            // How many pixels of a button stay hidden after scrolling only what a finger can scroll (scrollIntoView would also move what is cut off)
            const hidden = button => {
                for (let a = button.parentElement; a; a = a.parentElement) if (/auto|scroll/.test(getComputedStyle(a).overflowY)) { const b = button.getBoundingClientRect(), r = a.getBoundingClientRect(); a.scrollTop += b.top - r.top - (a.clientHeight - b.height) / 2; }
                const b = button.getBoundingClientRect(); let top = 0, bottom = innerHeight;
                for (let a = button.parentElement; a; a = a.parentElement) { if (getComputedStyle(a).overflowY !== 'visible') { const r = a.getBoundingClientRect(); top = Math.max(top, r.top); bottom = Math.min(bottom, r.bottom); } if (getComputedStyle(a).position === 'fixed') break; }
                return Math.round(Math.max(b.bottom - bottom, top - b.top)); };
            const measure = async (name, box) => { await pause(60);
                await Promise.all(box.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})));
                const buttons = [...box.querySelectorAll('button, input, select')].filter(b => b.checkVisibility() && b.offsetWidth && b.offsetHeight);
                found.push({ name, buttons: buttons.length, cut: buttons.filter(b => hidden(b) > 3).map(b => b.id || b.textContent.trim().slice(0, 40)) }); };
            for (const box of document.querySelectorAll('.modal-overlay[id]:not(#auth-modal), .a11y-modal-overlay[id], .privacy-modal-overlay[id]')) {
                const before = box.style.cssText; box.style.setProperty('display', 'flex', 'important'); box.classList.add('active');
                await measure(box.id, box); box.classList.remove('active'); box.style.cssText = before; }
            const account = document.getElementById('auth-modal');
            for (const tab of ['login', 'register', 'reset_password', 'integrations']) { AuthSync.openAuthModal(tab); await measure(tab, account); }
            AuthSync.isLoggedIn = () => true; AuthSync.getActiveUser = () => ({ id: 'student_test', name: 'Student', email: 'student@example.com', avatar: '🎓' });
            AuthSync.openAuthModal('new_password'); await measure('new_password', account);
            AuthSync.openAuthModal(); await measure('account', account); AuthSync.toggleIntegrationsHub(); await measure('account with connections open', account); AuthSync.closeAuthModal();
            openCommandPalette(); await measure('search', document.getElementById('command-palette-modal')); closeCommandPalette();
            setActiveMainTab('planner'); let card; for (let i = 0; i < 50 && !card; i++) { await pause(100); card = document.querySelector('.btn-card-move'); } const add = document.createElement('button'); add.className = 'btn-add-to-plan';
            add.dataset.code = Object.keys(PLANNER_CATALOG.ALL_COURSES_MAP).find(c => !DegreePlanner.isCourseCompleted(c)); card.parentElement.append(add); add.click(); add.remove();
            await measure('choose a semester', document.getElementById('planner-sem-picker-modal'));
            return found; })()`);
        for (const name of ['past-exams-modal', 'notion-icon-picker-modal', 'login', 'account', 'account with connections open', 'choose a semester']) assert(seen?.some(w => w.name === name && w.buttons > 2), `${at}: ${name} was not measured`);
        assert.deepStrictEqual(seen.filter(w => w.cut.length), [], `${at}: buttons are cut off`);
    }
    console.log('The last button of every window can be reached'); stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
