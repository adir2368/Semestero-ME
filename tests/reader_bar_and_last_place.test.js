// The chapter bar of the Pangea reader stays clear of the clock and has one kind of icon, and every page opens where the student last was.
// An Android tablet is simulated, and Pangea is replaced by long pages with a picture that loads late.
// An open page also stays as it is while other screens or apps are used.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-reader-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 13900 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
    closeBrowser = () => Promise.race([command('Browser.close'), new Promise(r => setTimeout(r, 3000))]); // a browser that is already gone never answers
    const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }); const send = (method, params) => command(method, params, sessionId);
    const ev = async e => {
        const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
        if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r.failed || (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text));
        return r.result.value;
    };
    const size = async (width, height, hidden = 0) => { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: +process.env.SCALE || 1, mobile: true, screenWidth: width, screenHeight: height + hidden }); await wait(400); };
    const picture = async name => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };

    const pangea = `(${function() {
        const real = window.fetch.bind(window), words = 'הקורה נתונה תחת עומס מפורס, ולכן המומנט משתנה לאורכה. נחשב את מאמצי הגזירה בכל חתך לפי נוסחת ז׳ורבסקי. ';
        // As MathJax draws them: a box as wide as the text, and in it the formula, which sticks out on the left when it is wider
        const formula = (id, width, how) => `<mjx-container id="${id}" jax="CHTML" ${how}><mjx-math style="display: inline-block; width: ${width}px; height: 40px; background: #345"></mjx-math></mjx-container>`, whole = 'display="true" style="display: block; text-align: center; margin: 1em 0"';
        const formulas = formula('short', 150, whole) + formula('long', 700, whole) + `<p>לכן ${formula('inline', 520, '')} וגם ${formula('small', 40, '')}.</p><details id="fold"><summary>הוכחה</summary>${formula('folded', 600, whole)}</details>`;
        const page = name => `<!DOCTYPE html><html style="scroll-behavior: smooth"><head><title>${name}</title><style>body { background: #161618; color: #ddd; font: 18px/1.7 sans-serif; direction: rtl }</style></head><body><article><h1 class="article-title">${name}</h1>
            ${name.includes('_004') ? formulas : ''}<p>פתיחה</p><img id="late" alt="תרשים"><details id="part"><summary>הוכחה</summary><p>${words.repeat(12)}</p></details>
            ${Array.from({ length: 60 }, (x, i) => `<p id="p${i}">פסקה ${i}. ${words.repeat(1 + i % 4)}</p>`).join('')}</article>
            <script>setTimeout(() => { const i = document.getElementById('late'); i.style.cssText = 'display: block; width: 300px; height: 700px; background: #243'; }, 900)</` + `script></body></html>`;
        window.fetch = async (input, init) => {
            const url = String(input.url || input);
            if (!/idofangbentov\.uk/.test(url)) return real(input, init);
            const answer = new Response(page(decodeURI(url).split('/').pop())); Object.defineProperty(answer, 'url', { value: url }); return answer;
        };
    }})();`;
    await size(876, 1370); await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 16; SM-X810) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Safari/537.36' });
    await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*idofangbentov*'] }); await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))})`);
    await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source: `if (window.top === window) { window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {} }; ${pangea} }` });
    const start = async () => {
        await send('Page.navigate', { url: site + '/index.html' }); let ready = false; await wait(500);
        for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
        assert(ready, 'The app did not start'); await wait(2500);
    };
    const open = async () => {
        await start(); await ev(`setActiveMainTab('study')`); await wait(700);
        await ev(`[...document.querySelectorAll('.v333-study-course-card')].find(b => /114052/.test(b.textContent)).click()`); await wait(500);
    };
    const problems = [];
    const step = async (what, fn) => { try { await fn(); console.log('✓', what); } catch (e) { problems.push(what); console.error('✗', what, '\n   ', String(e.message).slice(0, 700)); } };
    const click = sel => ev(`document.querySelector(${JSON.stringify(sel)}).click()`);
    const chapter = async (name, ms = 2200) => { await ev(`[...document.querySelectorAll('#study-workspace [data-v331-open-url]')].find(b => b.dataset.v331OpenUrl.includes('${name}')).click()`); await wait(ms); };
    const inPage = code => ev(`(() => { const w = document.getElementById('v331-study-iframe').contentWindow, d = w.document; ${code} })()`);
    const scrollTo = async (i, extra) => { await inPage(`w.dispatchEvent(new w.Event('touchmove')); w.scrollTo({ top: w.scrollY + d.getElementById('p${i}').getBoundingClientRect().top + ${extra}, behavior: 'instant' });`); await wait(400); };
    const topOf = i => inPage(`return Math.round(d.getElementById('p${i}').getBoundingClientRect().top) + 0`);
    const isAt = async (i, px) => { const top = await topOf(i); assert(Math.abs(top - px) <= 3, `paragraph ${i} is at ${top} instead of ${px}`); };
    const barTop = () => ev(`Math.min(...[...document.querySelectorAll('.v331-study-reader-bar .v339-icon-btn')].filter(b => b.offsetWidth).map(b => b.getBoundingClientRect().top))`);

    await open(); await chapter('PHY2_002');
    await step('the chapter bar has one kind of icon: line drawings of one size, in the middle of their buttons', async () => {
        for (const phase of ['closed', 'open']) {
            if (phase === 'open') for (const b of ['#v335-study-fullscreen-btn', '#v335-study-bookmark-btn', '#v338-study-mark-done-btn', '#v340-toggle-side-checklist']) { await click(b); await wait(400); }
            const all = await ev(`[...document.querySelectorAll('.v331-study-reader-bar .v339-icon-btn')].filter(b => b.offsetWidth).map(b => { const i = b.querySelector('svg'), r = b.getBoundingClientRect(), s = i && i.getBoundingClientRect(); return { id: b.id, name: i && i.querySelector('use').getAttribute('href'), text: b.textContent.trim(), size: s && [s.width, s.height], off: s && [Math.abs(r.left + r.right - s.left - s.right), Math.abs(r.top + r.bottom - s.top - s.bottom)] }; })`);
            assert.equal(all.length, 11); assert.equal(new Set(all.map(b => b.name)).size, 11, 'two buttons share an icon');
            all.forEach(b => { assert(/^#i-reader-/.test(b.name) && !b.text, JSON.stringify(b)); assert.deepEqual(b.size, [20, 20], b.id); assert(Math.max(...b.off) <= 1.5, JSON.stringify(b)); });
            const icon = id => all.find(b => b.id === id).name; const isOpen = phase === 'open';
            assert.equal(icon('v335-study-fullscreen-btn'), isOpen ? '#i-reader-shrink' : '#i-reader-enlarge'); assert.equal(icon('v335-study-bookmark-btn'), isOpen ? '#i-reader-bookmark-on' : '#i-reader-bookmark'); assert.equal(icon('v340-toggle-side-checklist'), isOpen ? '#i-reader-side-open' : '#i-reader-side');
            await picture('bar-' + phase);
        }
        await click('#v340-toggle-side-checklist'); await click('#v335-study-bookmark-btn'); await wait(300);
    });
    await step('in full screen on a tablet the buttons are clear of the clock, and shrinking puts them back', async () => {
        assert(await barTop() >= 36, 'the bar starts at ' + await barTop()); await picture('full-screen');
        await click('#v335-study-fullscreen-btn'); await wait(300); assert.equal(await ev(`document.getElementById('v335-reader-shell').classList.contains('v3312-true-fullscreen')`), false);
    });
    await step('the page reaches the bottom of the reader, with no line of text under it', async () => {
        const gap = await ev(`(() => { const shell = document.getElementById('v335-reader-shell'), body = shell.querySelector('.v3313-reader-body'); return shell.classList.contains('v3312-true-fullscreen') ? 'full screen' : shell.lastElementChild === body && shell.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom; })()`);
        assert(typeof gap === 'number' && gap <= 12, 'under the page: ' + gap); await picture('small-view');
    });
    await step('a phone gets the room only when the app lies under its clock, also while the keyboard is open', async () => {
        await click('#v335-study-fullscreen-btn'); await size(390, 780, 64); assert(await barTop() < 24, 'an empty strip on a phone: ' + await barTop());
        await size(390, 844); assert(await barTop() >= 36, 'the bar starts at ' + await barTop());
        await click('#v340-ai-pangea-btn'); await wait(500); const closeTop = await ev(`document.querySelector('.sm-ai-panel [data-act="close"]').getBoundingClientRect().top`); // on a phone the AI covers the whole screen
        await click('.sm-ai-panel [data-act="close"]'); await wait(300); assert(closeTop >= 32, 'the close button of the AI starts at ' + closeTop);
        await size(390, 500, 344); assert(await barTop() >= 36, 'the bar jumped under the clock with the keyboard open');
        await size(876, 1370); await click('#v335-study-fullscreen-btn');
    });
    await step('a page opened again from the list is at the same line, with a picture that loads late', async () => {
        await scrollTo(20, 37); await isAt(20, -37); await click('#v3310-fs-chapters'); await wait(300);
        await chapter('PHY2_003'); assert.equal(await inPage('return w.scrollY'), 0, 'a new page starts at the top'); await scrollTo(8, 12);
        await click('#v3310-fs-chapters'); await wait(300); await chapter('PHY2_002'); await isAt(20, -37);
    });
    await step('leaving while the page still loads does not lose the place', async () => {
        await click('#v3310-fs-chapters'); await chapter('PHY2_003', 250); await click('#v3310-fs-chapters'); await wait(200); await chapter('PHY2_003'); await isAt(8, -12);
    });
    await step('leaving right after scrolling keeps the last line', async () => {
        await inPage(`w.dispatchEvent(new w.Event('touchmove')); w.scrollTo({ top: w.scrollY + d.getElementById('p30').getBoundingClientRect().top + 5, behavior: 'instant' });`);
        await click('#v3310-fs-chapters'); await wait(200); await chapter('PHY2_003'); await isAt(30, -5);
    });
    await step('an open part of the page and another width do not move the line', async () => {
        await inPage(`d.getElementById('part').open = true`); await wait(100); await scrollTo(25, 0); await click('#v3310-fs-chapters'); await size(1370, 876); await chapter('PHY2_003'); await isAt(25, 0); await size(876, 1370);
    });
    await step('the arrows and the side list return to the line too', async () => {
        await click('#v3310-fs-chapters'); await wait(200); await chapter('PHY2_002'); await isAt(20, -37); await click('#v340-toggle-side-checklist'); await chapter('PHY2_003'); await isAt(25, 0);
        await click('#v331-study-back'); await wait(2200); await isAt(20, -37); await click('#v331-study-fwd'); await wait(2200); await isAt(25, 0);
    });
    await step('scrolling does not count as a change of the saved record', async () => {
        const saved = () => ev(`JSON.stringify([gameState.studyTracking.updatedAt, JSON.parse(localStorage.getItem(getSemesteroStudyStoreKey())).updatedAt])`), before = await saved();
        await scrollTo(40, 0); await wait(700); assert.equal(await saved(), before);
    });
    const shown = () => ev(`(() => { const on = s => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0; }; return currentActiveTab !== 'study' ? 'other' : on('#v331-study-iframe') ? 'page' : on('#v333-study-back-to-courses') ? 'pages' : on('.v333-study-course-card') ? 'courses' : '?'; })()`);
    const tab = async name => { await ev(`setActiveMainTab('${name}')`); await wait(600); };
    const isFull = () => ev(`document.getElementById('v335-reader-shell').classList.contains('v3312-true-fullscreen')`);
    await step('other screens leave the open page as it is: the same line, full screen, a mark on the page and a question being written', async () => {
        await click('#v335-study-fullscreen-btn'); await scrollTo(33, 21); await inPage(`w.untouched = true; d.body.append(d.createElement('mark'))`);
        await ev(`SemesteroStudyPanel.open()`); await wait(300); const width = await inPage('return w.innerWidth'); await scrollTo(33, 21);
        await ev(`(() => { const q = document.getElementById('sm-ai-q'); if (q) q.value = 'שאלה'; })()`);
        for (const other of ['tasks', 'timetable', 'settings', 'planner', 'curriculum']) { await tab(other); assert.equal(await shown(), 'other'); await tab('study'); assert.equal(await shown(), 'page', 'after ' + other); await isAt(33, -21); }
        assert.equal(await inPage(`return w.untouched === true && d.querySelectorAll('mark').length`), 1, 'the page was loaded again'); assert.equal(await isFull(), true); assert.equal(await inPage('return w.innerWidth'), width);
        assert.equal(await ev(`SemesteroStudyPanel.isOpen() && document.getElementById('sm-ai-q').value`), 'שאלה'); await picture('came-back');
    });
    await step('on a phone the AI panel waits with the page, and never covers another screen', async () => {
        await size(390, 844); await wait(300); const over = () => ev(`document.getElementById('sm-ai-panel') ? document.getElementById('sm-ai-panel').parentNode.tagName : ''`);
        assert.equal(await over(), 'BODY'); await tab('tasks'); assert.equal(await over(), ''); await size(390, 800); assert.equal(await over(), ''); await tab('study'); assert.equal(await over(), 'BODY');
        assert.equal(await ev(`document.getElementById('sm-ai-q').value`), 'שאלה'); await ev(`SemesteroStudyPanel.close()`); await size(876, 1370); await click('#v335-study-fullscreen-btn'); await wait(300);
    });
    await step('leaving while the page loads, and turning the tablet on another screen, keep the line', async () => {
        await scrollTo(40, 0); await tab('tasks'); await size(1370, 876); await tab('study'); await isAt(40, 0); await size(876, 1370);
        await click('#v3310-fs-chapters'); await chapter('PHY2_003', 60); await tab('tasks'); await wait(6000); await tab('study'); await wait(300); await isAt(40, 0);
    });
    await step('what changed meanwhile is shown, at the same line', async () => {
        await tab('tasks'); await ev(`(() => { const k = getSemesteroStudyStoreKey(), st = JSON.parse(localStorage.getItem(k)); st.notes[st.courseCode] = 'מהמחשב'; st.updatedAt = Date.now() + 1000; localStorage.setItem(k, JSON.stringify(st)); })()`);
        await tab('study'); await wait(1800); assert.equal(await ev(`document.getElementById('v331-study-notes').value`), 'מהמחשב'); await isAt(40, 0);
    });
    await step('another app does not move the page, and after Android closed Semestero the page opens at the same line', async () => {
        await ev(`(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); })()`); await isAt(40, 0);
        await start(); assert.equal(await shown(), 'page'); await isAt(40, 0); assert.equal(await ev(`JSON.parse(localStorage.getItem(getSemesteroStudyStoreKey())).courseCode`), '114052');
    });
    await step('a second tap on the tab leads to the courses, and a list that was left does not come back as a page', async () => {
        await tab('study'); assert.equal(await shown(), 'courses'); await tab('tasks'); await tab('study'); assert.equal(await shown(), 'courses');
        await ev(`[...document.querySelectorAll('.v333-study-course-card')].find(b => /114052/.test(b.textContent)).click()`); await wait(400); await chapter('PHY2_003'); await isAt(40, 0);
    });
    await step('the list of pages returns to where it was scrolled', async () => {
        const list = code => ev(`(() => { const w = document.getElementById('study-workspace'); ${code} })()`);
        await size(600, 500); await click('#v3310-fs-chapters'); await wait(300); await list('w.scrollTop = 300'); assert.equal(await list('return w.scrollTop'), 300);
        await chapter('PHY2_002', 600); await click('#v3310-fs-chapters'); await wait(300); assert.equal(await list('return w.scrollTop'), 300);
        await click('#v333-study-back-to-courses'); await wait(300); assert.equal(await list('return w.scrollTop'), 0);
    });
    await step('on a phone the page reaches the menu at the bottom', async () => {
        await size(360, 704, 76); await start(); await tab('tasks'); await tab('study'); if (await shown() !== 'page') { await ev(`[...document.querySelectorAll('.v333-study-course-card')].find(b => /114052/.test(b.textContent)).click()`); await wait(400); await chapter('PHY2_004'); }
        const gap = await ev(`document.querySelector('.hud-nav-tabs .nav-tabs-left').getBoundingClientRect().top - document.getElementById('v335-reader-shell').getBoundingClientRect().bottom`); assert(gap >= 0 && gap <= 16, 'between the page and the menu: ' + gap);
    });
    const bars = () => inPage(`return [...d.querySelectorAll('.sm-wide-bar')].map(b => b.previousElementSibling.id)`), left = id => inPage(`return d.getElementById('${id}').scrollLeft`);
    await step('a formula wider than the page gets a bar under it and shows its beginning, the others stay as they are', async () => {
        assert.deepEqual((await bars()).filter(id => id !== 'folded'), ['long', 'inline']); await inPage(`d.getElementById('fold').open = true`); await wait(300); assert.deepEqual(await bars(), ['long', 'inline', 'folded']); await picture('formulas');
        const seen = await inPage(`const f = d.getElementById('long'), box = f.getBoundingClientRect(), math = f.firstElementChild.getBoundingClientRect(), bar = f.nextElementSibling, b = bar.getBoundingClientRect(), t = bar.firstElementChild.getBoundingClientRect(); return { start: math.left - box.left, inside: box.left >= 0 && box.right <= w.innerWidth, under: b.top >= box.bottom, thumb: t.width / b.width, at: t.left - b.left, page: d.documentElement.scrollLeft }`);
        assert(Math.abs(seen.start) <= 1 && seen.inside && seen.under && seen.thumb > 0.1 && seen.thumb < 0.9 && Math.abs(seen.at) <= 1 && seen.page === 0, JSON.stringify(seen));
    });
    await step('the bar moves the formula with a finger, and the formula moves the bar', async () => {
        const at = await ev(`(() => { const o = document.getElementById('v331-study-iframe').getBoundingClientRect(), t = document.getElementById('v331-study-iframe').contentDocument.querySelector('#long + .sm-wide-bar > span').getBoundingClientRect(); return [o.left + t.left + 20, o.top + t.top + 13]; })()`);
        const touch = (type, x) => send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: at[1] }] });
        await touch('touchStart', at[0]); assert.equal(await left('long'), 0, 'it jumped when it was touched'); for (let x = 10; x <= 60; x += 10) await touch('touchMove', at[0] + x); const middle = await left('long'); assert(middle > 60, 'moved by ' + middle);
        for (let x = 80; x <= 400; x += 40) await touch('touchMove', at[0] + x); await touch('touchEnd'); const f = await inPage(`const f = d.getElementById('long'); return [f.scrollLeft, f.scrollWidth - f.clientWidth, w.scrollY]`); assert(Math.abs(f[0] - f[1]) <= 1 && f[2] === 0, 'the end: ' + f); assert.equal(await left('inline'), 0);
        await inPage(`d.getElementById('long').scrollLeft = 0`); await wait(200); assert.equal(await inPage(`const b = d.querySelector('#long + .sm-wide-bar'); return Math.round(b.firstElementChild.getBoundingClientRect().left - b.getBoundingClientRect().left)`), 0);
    });
    await step('formulas that are drawn late get a bar, and on a wide screen the bars go away', async () => {
        await inPage(`const f = d.getElementById('short').cloneNode(true); f.id = 'late-one'; f.firstElementChild.style.width = '800px'; d.getElementById('short').after(f)`); await wait(300); assert.deepEqual(await bars(), ['late-one', 'long', 'inline', 'folded']);
        await size(1370, 876); await wait(300); assert.deepEqual(await bars(), []); assert.equal(await inPage(`return d.querySelectorAll('.sm-wide').length`), 0);
    });
    console.log(problems.length ? `${problems.length} reader checks failed` : 'Reader bar and last place tests passed'); await stop(problems.length ? 1 : 0);
})().catch(e => { console.error('✗', e.message); stop(1); });
