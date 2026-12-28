// In every window that has both, the help button and the close button stand side by side on one line, in real Chrome on tablet, phone and computer.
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
    browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'sem-buttons-')), '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let page; for (let i = 0; i < 40 && !page; i++) { await wait(300); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); } catch {} }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) pending[d.id](d.result || d.error); };
    const send = (method, params = {}) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
    const ev = async e => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result.value;
    await send('Network.enable'); await send('Network.setBypassServiceWorker', { bypass: true }); await send('Network.setBlockedURLs', { urls: ['*cheesefork.cf*', '*technion-sap-info-fetcher*'] }); await send('Page.enable');
    await send('Emulation.setTouchEmulationEnabled', { enabled: true }); await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `navigator.serviceWorker.register = () => new Promise(() => {}); sessionStorage.setItem('ast_auth_prompt_dismissed','true'); localStorage.setItem('ast_onboarding_shown','true'); localStorage.setItem('ast_whats_new_seen','99')` });
    const url = `http://127.0.0.1:${server.address().port}/index.html`;
    for (const [width, height] of [[876, 1344], [390, 844], [1440, 900]]) {
        const at = `${width}x${height}`;
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 1400 });
        await send('Page.navigate', { url: `${url}?w=${width}` });
        let ready = false; for (let i = 0; i < 300 && !ready; i++) { await wait(200); ready = await ev(`location.search === '?w=${width}' && document.readyState === 'complete' && typeof window.openAnalyticsModal === 'function' && Object.keys(gameState?.courses || {}).length > 0`); } assert(ready, 'The app did not start');
        await ev(`document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'))`);
        // The course window has a third button in that row and its own places, so it is not measured here
        const seen = await ev(`(async () => { const found = [];
            for (const box of document.querySelectorAll('.modal-overlay[id]:not(#course-modal)')) {
                const before = box.style.cssText; box.style.setProperty('display', 'flex', 'important'); box.classList.add('active');
                let help; for (let i = 0; i < 15 && !help; i++) { await new Promise(r => setTimeout(r, 40)); help = box.querySelector('.btn-modal-help'); }
                await Promise.all(box.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})));
                const close = box.querySelector('.modal-close');
                if (help && help.offsetWidth && close && close.offsetWidth) { const h = help.getBoundingClientRect(), c = close.getBoundingClientRect();
                    found.push({ id: box.id, off: Math.abs(h.top + h.height / 2 - c.top - c.height / 2), gap: h.left - c.right }); }
                box.classList.remove('active'); box.style.cssText = before;
            } return found; })()`);
        for (const id of ['add-course-modal', 'modal-add-custom-task', 'moodle-sync-modal', 'modal-miluim-rights', 'past-exams-modal', 'modal-gcal-sync-manager', 'modal-timetable-generator', 'auth-modal']) assert(seen.some(w => w.id === id), `${at}: ${id} was not measured`);
        // The close button sits about 1 px lower on purpose: the font draws its × too high
        assert.deepStrictEqual(seen.filter(w => w.off > 1.5 || w.gap < 0 || w.gap > 20), [], `${at}: help and close are not side by side`);
    }
    console.log('Help and close stand side by side in every window'); stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
