// Checks on every screen of a tablet and an upright phone, in real Chrome: the line with the credit, accessibility, bug report and version is there, nothing floats over it, and no empty strip covers the content under the header.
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
    browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'sem-line-')), '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let page; for (let i = 0; i < 40 && !page; i++) { await wait(300); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); } catch {} }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) pending[d.id](d.result || d.error); };
    const send = (method, params = {}) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
    const ev = async e => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result.value;
    await send('Network.enable'); await send('Network.setBypassServiceWorker', { bypass: true }); await send('Network.setBlockedURLs', { urls: ['*cheesefork.cf*', '*technion-sap-info-fetcher*'] }); await send('Page.enable');
    await send('Emulation.setTouchEmulationEnabled', { enabled: true }); await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `navigator.serviceWorker.register = () => new Promise(() => {}); sessionStorage.setItem('ast_auth_prompt_dismissed','true'); localStorage.setItem('ast_onboarding_shown','true'); localStorage.setItem('ast_whats_new_seen','99')` });
    const open = async (width, height, agent) => {
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
        await send('Emulation.setUserAgentOverride', { userAgent: `Mozilla/5.0 (Linux; Android 14; ${agent} Safari/537.36` });
        await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/index.html?w=${width}` });
        let ready = false; for (let i = 0; i < 300 && !ready; i++) { await wait(200); ready = await ev(`location.search === '?w=${width}' && document.readyState === 'complete' && typeof window.setActiveMainTab === 'function' && Object.keys(gameState?.courses || {}).length > 0`); } assert(ready, 'The app did not start');
        await ev(`document.activeElement.blur(); document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'))`);
    };
    // True when a finger on the version number would reach it, so a covered line does not count as visible
    const seen = `(() => { const r = document.getElementById('footer-version-badge').getBoundingClientRect(); const hit = r.width && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!hit && !!hit.closest('#footer-version-badge'); })()`;
    const until = async (expected, what) => { let now; for (let i = 0; i < 50; i++) { now = await ev(seen); if (now === expected) return; await wait(100); } assert.fail(`${what}: the line is ${now ? 'visible' : 'missing'}`); };
    const tabs = ['curriculum', 'planner', 'tasks', 'timetable', 'study', 'settings'];
    for (const [width, height] of [[1280, 800], [800, 1280], [753, 1205]]) {
        await open(width, height, 'SM-X710) AppleWebKit/537.36 Chrome/120.0');
        for (const tab of tabs) { await ev(`setActiveMainTab('${tab}')`); await until(true, `Tablet ${width}x${height}, ${tab}`);
            const strip = await ev(`Math.round([...document.querySelectorAll('.hud-workspace')].find(w => w.offsetHeight).getBoundingClientRect().top - Math.max(0, document.querySelector('header.hud-header').getBoundingClientRect().bottom))`);
            assert(strip < 2, `Tablet ${width}x${height}, ${tab}: ${strip} empty px under the header`); }
    }
    // Back to top is an arrow in the open tab of the menu, because a floating button covered this line and the text above it.
    const arrow = `document.querySelector('.nav-tab.active use').getAttribute('href') === '#i-to-top'`, scrolled = `document.getElementById('settings-workspace').scrollTop`;
    const becomes = async (code, what) => { for (let i = 0; i < 50; i++) { if (await ev(code)) return; await wait(100); } assert.fail(what); };
    const toTop = async device => {
        await ev(`setActiveMainTab('settings'); document.querySelectorAll('#settings-workspace details').forEach(d => d.open = true)`); await becomes(`!(${arrow})`, `${device}: an arrow at the top of the screen`);
        await ev(`document.getElementById('settings-workspace').scrollTo({ top: 900, behavior: 'instant' })`); await becomes(arrow, `${device}: no arrow after scrolling down`);
        await ev(`document.querySelector('.nav-tab.active').click()`); await becomes(`${scrolled} === 0 && !(${arrow})`, `${device}: the arrow does not lead to the top`);
        assert.strictEqual(await ev(`document.getElementById('btn-back-to-top')`), null, `${device}: the floating button is back`);
        await ev(`document.getElementById('footer-report-btn').click()`); await becomes(`document.getElementById('bug-report-modal').checkVisibility()`, `${device}: the bug report does not open from the line`); await ev(`closeBugReportModal()`);
        await ev(`document.getElementById('btn-open-privacy-policy-settings').click()`); await becomes(`document.getElementById('privacy-policy-modal').checkVisibility()`, `${device}: privacy does not open from Settings`); await ev(`closePrivacyPolicyModal()`);
    };
    await toTop('Tablet');
    await ev(`(() => { const i = document.createElement('input'); i.id = 'typing'; document.body.appendChild(i); i.focus(); })()`); await until(false, 'Tablet while typing');
    await ev(`document.getElementById('typing').blur()`); await until(true, 'Tablet after typing');
    const reader = view => ev(`(() => { const key = Object.keys(localStorage).find(k => (localStorage.getItem(k) || '').includes('"viewMode"')); const st = JSON.parse(localStorage.getItem(key)); st.subTab = 'tracker'; st.viewMode = '${view}'; st.readerFullscreen = false; localStorage.setItem(key, JSON.stringify(st)); renderV331StudyWorkspace(); return document.getElementById('study-workspace').classList.contains('v337-fs-mode'); })()`);
    await ev(`setActiveMainTab('study')`); await wait(300); assert.strictEqual(await reader('reader'), true, 'The large reader did not open'); await until(false, 'Tablet in the large reader');
    assert.strictEqual(await reader('courses'), false, 'The large reader did not close'); await until(true, 'Tablet after the large reader');
    await open(390, 844, 'SM-S918B) AppleWebKit/537.36 Chrome/120.0 Mobile');
    for (const tab of tabs) { await ev(`setActiveMainTab('${tab}')`); await until(true, `Phone, ${tab}`);
        const kept = await ev(`parseFloat(getComputedStyle([...document.querySelectorAll('.hud-workspace')].find(w => w.offsetHeight)).paddingBottom)`);
        assert(kept >= 82, `Phone, ${tab}: only ${kept} px kept for the menu and the line, so the line covers content`); }
    await ev(`setActiveMainTab('tasks'); (() => { const i = document.createElement('input'); i.id = 'typing'; document.body.appendChild(i); i.focus(); })()`); await until(false, 'Phone while typing');
    await ev(`document.getElementById('typing').remove()`); await until(true, 'Phone after typing');
    await ev(`setActiveMainTab('study')`); await wait(300); assert.strictEqual(await reader('reader'), true, 'The large reader did not open on the phone'); await until(false, 'Phone in the large reader');
    await reader('courses'); await until(true, 'Phone after the large reader');
    await toTop('Phone');
    await open(844, 390, 'SM-S918B) AppleWebKit/537.36 Chrome/120.0 Mobile'); await ev(`setActiveMainTab('curriculum')`); await until(false, 'Phone held sideways');
    console.log('The line with the version is on every tablet and phone screen'); stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
