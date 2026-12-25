// The degree statistics window in real Chrome, on tablet, phone and computer: numbers fit their cards, there is space between the cards, the ring has the colors of its legend, and the help and close buttons stand side by side on one line.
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
    browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'sem-stats-')), '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let page; for (let i = 0; i < 40 && !page; i++) { await wait(300); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); } catch {} }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) pending[d.id](d.result || d.error); };
    const send = (method, params = {}) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
    const ev = async e => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result.value;
    await send('Network.enable'); await send('Network.setBypassServiceWorker', { bypass: true }); await send('Network.setBlockedURLs', { urls: ['*cheesefork.cf*', '*technion-sap-info-fetcher*'] }); await send('Page.enable');
    await send('Emulation.setTouchEmulationEnabled', { enabled: true }); await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `navigator.serviceWorker.register = () => new Promise(() => {}); sessionStorage.setItem('ast_auth_prompt_dismissed','true'); localStorage.setItem('ast_onboarding_shown','true'); localStorage.setItem('ast_whats_new_seen','99')` });
    // How far the middle of the help button is above or below the middle of the close button. The close button sits about 1 px lower on purpose: the font draws its × too high
    const levels = async box => { for (let i = 0; i < 30 && !(await ev(`!!document.querySelector('${box} .btn-modal-help')`)); i++) await wait(100);
        return ev(`(() => { const middle = q => { const r = document.querySelector('${box} ' + q).getBoundingClientRect(); return r.top + r.height / 2; }; return Math.abs(middle('.btn-modal-help') - middle('.modal-close')); })()`); };
    const url = `http://127.0.0.1:${server.address().port}/index.html`;
    for (const [width, height] of [[876, 1344], [769, 1100], [1344, 876], [390, 844], [1440, 900]]) {
        const at = `${width}x${height}`;
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 1400 });
        await send('Page.navigate', { url: `${url}?w=${width}` });
        let ready = false; for (let i = 0; i < 300 && !ready; i++) { await wait(200); ready = await ev(`location.search === '?w=${width}' && document.readyState === 'complete' && typeof window.openAnalyticsModal === 'function' && Object.keys(gameState?.courses || {}).length > 0`); } assert(ready, 'The app did not start');
        // Over 100 completed credits is the longest number that the card has to hold
        await ev(`(() => { document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active')); gameState.courses = {};
            for (let i = 0; i < 30; i++) gameState.courses['t' + i] = { code: 't' + i, name: 'קורס ' + i, credits: 3.5, semester: 1 + i % 6, type: 'core', status: 'mastered', grade: 80 + i % 15 };
            gameState.courses.now = { code: 'now', name: 'עכשיו', credits: 5, semester: 7, type: 'core', status: 'active' }; openAnalyticsModal('summary'); })()`);
        await wait(300);
        const summary = await ev(`(() => { const all = q => [...document.querySelectorAll('#analytics-section-summary ' + q)], box = e => e.getBoundingClientRect();
            const text = e => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
            const outside = all('.analytics-kpi-card').filter(c => [...c.children].some(e => text(e).left < box(c).left || text(e).right > box(c).right)).map(c => c.textContent.trim());
            const oneLine = all('.donut-legend-row strong, .analytics-cat-header > :last-child').filter(e => text(e).height > 24).map(e => e.id);
            const probe = document.createElement('i'); document.body.append(probe); const color = c => { probe.style.color = c; return getComputedStyle(probe).color; };
            const ring = [...document.querySelectorAll('#analytics-donut-svg circle')].slice(1).map(c => color(c.getAttribute('stroke'))), legend = all('.donut-legend-dot').slice(0, 2).map(e => getComputedStyle(e).backgroundColor);
            return { credits: document.getElementById('analytics-kpi-credits').textContent, outside, oneLine, ring, legend, gap: box(all('.analytics-mid-split')[0]).top - box(all('.analytics-kpi-grid')[0]).bottom }; })()`);
        assert.strictEqual(summary.credits, '105.0 / 157.5', at); assert.deepStrictEqual(summary.outside, [], `${at}: text outside its card`); assert.deepStrictEqual(summary.oneLine, [], `${at}: a number is broken into two lines`);
        assert.deepStrictEqual(summary.ring, summary.legend, `${at}: the ring and its legend have different colors`); assert(summary.gap >= 12, `${at}: ${summary.gap} px between the cards`);
        const level = await levels('#analytics-modal'); assert(level <= 1.5, `${at}: the help and close buttons are ${level} px out of line`);
        const deep = await ev(`(() => { switchAnalyticsTab('deep'); const p = [...document.querySelectorAll('#analytics-section-deep .analytics-panel')].map(e => e.getBoundingClientRect()); return p[1].top - p[0].bottom; })()`);
        assert(deep >= 12, `${at}, charts: ${deep} px between the cards`);
        await ev(`openGradeSheetFromAnalytics()`); let help; for (let i = 0; i < 30 && !help; i++) { await wait(100); help = await ev(`!!document.querySelector('#modal-grade-sheet .btn-modal-help')`); } assert(help, `${at}: no help button in the grade sheet`);
        const clear = await ev(`(() => { const r = q => document.querySelector('#modal-grade-sheet ' + q).getBoundingClientRect(), h = r('.btn-modal-help'), x = r('.modal-close'), bar = r('.grade-sheet-toolbar');
            return h.left >= x.right && Math.abs(h.top + h.height / 2 - x.top - x.height / 2) <= 1.5 && h.top >= bar.top && h.bottom <= bar.bottom ? '' : JSON.stringify([h, x, bar]); })()`);
        assert.strictEqual(clear, '', `${at}: the help button of the grade sheet is out of place`);
    }
    console.log('The degree statistics window is tidy on every screen'); stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
