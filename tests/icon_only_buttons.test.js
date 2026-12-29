// Buttons that show only a symbol, in real Chrome on phone, tablet and computer: each has a name for screen readers and on hover, shows one symbol and no text, and is big enough for a finger.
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
    browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'sem-symbols-')), '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let page; for (let i = 0; i < 40 && !page; i++) { await wait(300); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); } catch {} }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) pending[d.id](d.result || d.error); };
    const send = (method, params = {}) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
    const ev = async e => (await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true })).result.value;
    await send('Network.enable'); await send('Network.setBypassServiceWorker', { bypass: true }); await send('Network.setBlockedURLs', { urls: ['*cheesefork.cf*', '*technion-sap-info-fetcher*'] }); await send('Page.enable');
    await send('Emulation.setTouchEmulationEnabled', { enabled: true }); await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `navigator.serviceWorker.register = () => new Promise(() => {}); sessionStorage.setItem('ast_auth_prompt_dismissed','true'); localStorage.setItem('ast_onboarding_shown','true'); localStorage.setItem('ast_whats_new_seen','99')` });
    const url = `http://127.0.0.1:${server.address().port}/index.html`;
    const SCREENS = {
        tasks: [`setActiveMainTab('tasks')`, ['#btn-add-custom-task', '#btn-toggle-task-filters', '#btn-toggle-hw-collapse']],
        calendar: [`setActiveMainTab('calendar')`, ['#btn-add-cal-event']],
        timetable: [`setActiveMainTab('timetable')`, ['#btn-add-timetable-event', '#btn-tt-overflow-toggle']],
        'office hours': [`setActiveMainTab('timetable'); [...document.querySelectorAll('[data-sched-sub="attendance"]')].find(e => e.checkVisibility()).click()`, ['.btn-quick-course-oh']],
        planner: [`setActiveMainTab('planner')`, []], // its two buttons depend on the width, see below
        grades: [`openGradeSheetModal()`, ['#btn-back-grade-sheet', '#btn-print-grade-sheet']],
        google: [`openGoogleCalendarManagerModal()`, ['.gcal-btn-edit', '.gcal-btn-delete']],
        course: [`openAddCourseModal()`, ['#btn-cheesefork-search']],
        compare: [`openCourseComparisonModal()`, ['[onclick^="CourseWishlist.toggle"]', '[onclick^="window.copyToClipboard"]']],
        faq: [`openFaqModal()`, ['.btn-faq-copy']],
        bug: [`openBugReportModal(); document.getElementById('bug-report-place').hidden = false`, ['#btn-bug-report-place-remove']],
        notifications: [`openNotificationDrawer()`, ['#btn-toggle-drawer-prefs']],
        generator: [`(m => { m.style.display = 'flex'; m.classList.add('active'); })(document.getElementById('modal-timetable-generator'))`, ['#ttg-btn-prev', '#ttg-btn-next']]
    };
    const student = fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('ast_user_state_guest', ${JSON.stringify(student)})` });
    for (const [width, height] of [[390, 844], [876, 1180], [1440, 900]]) {
        const touch = width < 1000; await send('Emulation.setTouchEmulationEnabled', { enabled: touch });
        await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: touch }); await send('Page.navigate', { url: `${url}?w=${width}` });
        let ready = false; for (let i = 0; i < 300 && !ready; i++) { await wait(200); ready = await ev(`location.search === '?w=${width}' && document.readyState === 'complete' && typeof window.openFaqModal === 'function' && Object.keys(gameState?.courses || {}).length > 0`); } assert(ready, 'The app did not start'); await wait(1500);
        for (const [name, [open, buttons]] of Object.entries(SCREENS)) {
            // Every window goes back to how it was at the start
            await ev(`closeNotificationDrawer(); window.atStart ??= new Map([...document.querySelectorAll('.modal-overlay')].map(m => [m, m.classList.contains('active') ? '' : m.style.display])); document.querySelectorAll('.modal-overlay').forEach(m => { m.classList.remove('active'); if (atStart.has(m)) m.style.display = atStart.get(m); else m.remove(); })`);
            await ev(open); await wait(700); // and until the movement of the window is over: while it opens, its buttons are a little smaller
            for (let i = 0; i < 100 && await ev(`document.getAnimations().some(a => a.playState === 'running' && a.effect.getComputedTiming().endTime !== Infinity)`); i++) await wait(100);
            const list = name === 'planner' ? [width === 390 ? '#btn-planner-more' : '#btn-toggle-planner-collapse-main'] : buttons;
            for (const q of list) {
                const b = await ev(`(e => { if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(), text = [];
                    const walk = document.createTreeWalker(e, 4); while (walk.nextNode()) if (!walk.currentNode.parentElement.closest('.sr-only')) text.push(walk.currentNode.data);
                    return { icons: e.querySelectorAll('svg').length, text: text.join('').trim(), title: e.title, name: e.getAttribute('aria-label') || (e.querySelector('.sr-only') || {}).textContent || '', w: r.width, h: r.height, cut: [...document.querySelectorAll('.faq-card')].some(c => c.checkVisibility() && c.scrollHeight > c.clientHeight + 1), hit: e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) }; })([...document.querySelectorAll(${JSON.stringify(q)})].find(e => e.checkVisibility()))`);
                const at = `${width} px, ${name}, ${q}: ${JSON.stringify(b)}`; assert(b, at + ' is not on the screen');
                assert(b.icons === 1 && !b.text || b.text === '→' && !b.icons, at + ': one symbol and no text'); assert(b.title && b.name.trim(), at + ': no name'); assert(b.hit && !b.cut, at + ': covered or cut off');
                assert(b.w >= (touch ? 40 : 32) && b.h >= (touch ? 32 : 28), at + ': too small');
            }
        }
        // The names follow what the button does now
        await ev(`openGradeSheetModal({ returnTarget: { label: 'חזרה למשימות', restore() {} } })`); await wait(300);
        assert.strictEqual(await ev(`(e => e.title + '|' + e.querySelector('.sr-only').textContent)(document.getElementById('btn-back-grade-sheet'))`), 'חזרה למשימות|חזרה למשימות');
        const closed = await ev(`(() => { closeGradeSheetModal(); setActiveMainTab('tasks'); const b = document.getElementById('btn-toggle-task-filters'); b.click(); const one = b.getAttribute('aria-expanded'); b.click(); return [one, b.getAttribute('aria-expanded')].sort().join(); })()`);
        assert.strictEqual(closed, 'false,true', 'The filter button says if the filters are open');
    }
    console.log('The buttons with only a symbol have a name and are easy to hit on every screen'); stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
