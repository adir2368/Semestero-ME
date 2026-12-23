// Guards the startup and planner speed fixes: the page classes that replaced body:has(...), and the remembered course codes.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
assert(!css.includes('body:has('), 'styles.css uses body:has(...) again, which slows down every change on the page');
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser; const stop = code => { if (browser) browser.kill(); process.exit(code); };
(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, r) => fs.readFile(path.join(ROOT, decodeURIComponent(q.url.split('?')[0])), (e, d) => { r.writeHead(e ? 404 : 200, { 'Content-Type': types[path.extname(q.url.split('?')[0])] || 'application/octet-stream' }); r.end(d); }));
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'startup-speed-'));
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-sandbox', 'about:blank'], { stdio: 'ignore' });
    const portFile = path.join(profile, 'DevToolsActivePort'); for (let i = 0; i < 150 && !fs.existsSync(portFile); i++) await wait(200); await wait(200);
    const port = fs.readFileSync(portFile, 'utf8').split('\n')[0], page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page');
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r; }); let id = 0; const waiting = new Map();
    ws.onmessage = e => { const d = JSON.parse(e.data); if (waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } };
    const send = (method, params = {}) => new Promise(r => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
    const ev = async expression => { const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text); return result.result.value; };
    await send('Page.enable'); await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*'] });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); } catch (e) {}` }); // the login window opens by itself one second after the start, or later on a slow computer
    await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/index.html` });
    for (let i = 0; i < 150 && !await ev(`document.readyState === 'complete' && !!window.DegreePlanner && Object.keys(gameState?.courses || {}).length > 0 && !!document.getElementById('peek-overlay')`).catch(() => false); i++) await wait(200);

    const wrong = await ev(`(async () => {
        const old = { 'sem-modal-open': 'body:has(.modal-overlay.active, .modal-overlay[style*="display: flex"], .modal-backdrop.active, .modal-backdrop[style*="display: flex"], #course-comparison-modal.active, #academic-faq-modal.active)',
            'sem-focus-window': 'body:has(.modal-overlay.active, .modal-overlay[style*="display: flex"], .modal-overlay[style*="display: block"], #peek-overlay.active)', 'sem-bulk-open': 'body:has(.tasks-bulk-actions-bar.active)' };
        const wrong = [], check = async (step, expected) => { await new Promise(r => setTimeout(r, 0)); const now = Object.keys(old).filter(n => document.body.classList.contains(n)), before = Object.keys(old).filter(n => document.body.matches(old[n])); if (String(now) !== String(before) || (expected !== undefined && String(now) !== expected)) wrong.push([step, now, before]); };
        document.querySelectorAll('.modal-overlay, .modal-backdrop').forEach(m => { m.classList.remove('active'); m.style.display = 'none'; }); await check('all closed', '');
        const add = (cls, id) => { const el = document.createElement('div'); el.className = cls; if (id) el.id = id; document.body.appendChild(el); return el; };
        for (const cls of ['modal-overlay', 'modal-backdrop']) { const el = add(cls); await check(cls + ' closed', '');
            el.classList.add('active'); await check(cls + ' active'); el.classList.remove('active'); await check(cls + ' inactive', '');
            for (const d of ['flex', 'block', 'none']) { el.style.display = d; await check(cls + ' ' + d); }
            el.style.display = 'flex'; el.remove(); await check(cls + ' removed while open', ''); }
        const inner = document.createElement('div'); inner.innerHTML = '<section><div class="modal-overlay active"></div></section>'; document.body.appendChild(inner); await check('added while open', 'sem-modal-open,sem-focus-window'); inner.remove(); await check('removed inside a parent', '');
        const peek = document.getElementById('peek-overlay'); peek.classList.add('active'); await check('side panel', 'sem-focus-window'); peek.classList.remove('active');
        const bar = document.getElementById('tasks-bulk-actions-bar'); bar.classList.add('active'); await check('selected tasks bar', 'sem-bulk-open'); bar.classList.remove('active'); await check('all closed again', '');
        return wrong; })()`);
    assert.deepStrictEqual(wrong, [], 'the page classes differ from the rules they replaced');
    console.log('✓ page classes match the old rules for windows, the side panel and the selected-tasks bar');

    const codes = await ev(`(() => { const ask = () => getTechnionCourseCodeVariants('114051', '01140051'), first = ask(), copy = first.slice(); first.push('broken'); first.shift(); const kept = String(ask()) === String(copy);
        const course = { code: '999001', prereqs: ['999002'] }, check = map => DegreePlanner.checkPrerequisites(course, 3, map).valid;
        return { kept, missing: check({}), placed: check({ '999002': 1 }), missingAgain: check({}) }; })()`);
    assert.deepStrictEqual(codes, { kept: true, missing: false, placed: true, missingAgain: false });
    console.log('✓ remembered course codes stay correct, and prerequisites follow the plan');

    const search = await ev(`(async () => { await ensureCheeseForkDatabase(); const sample = findCheeseForkCourse('01040041') || findCheeseForkCourse('104041'), twice = q => [findCheeseForkCourse(q), findCheeseForkCourse(q)].map(c => c ? c.name : null);
        return { known: !!sample, byName: twice(sample.name).every(n => n === sample.name), unknown: twice('no such course at all') }; })()`);
    assert.deepStrictEqual(search, { known: true, byName: true, unknown: [null, null] });
    console.log('✓ remembered catalogue searches give the same answer again');
    stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
