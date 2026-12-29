// On a phone held sideways: the course map and the degree planner show courses that can be reached with a finger, and no button is cut off. Upright phones and tablets keep their own layout.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-sideways-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

const student = fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8');
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
// The app marks Android and iPhone by their browser name, and an iPhone reports its upright screen size also when it is held sideways. Each gets other style rules.
const SIDEWAYS = [
    { name: 'touch-844', width: 844, height: 390 }, { name: 'android-844', width: 844, height: 390, agent: ANDROID }, { name: 'iphone-844', width: 844, height: 390, agent: IPHONE, screen: [390, 844] },
    { name: 'android-667', width: 667, height: 360, agent: ANDROID }, { name: 'iphone-568', width: 568, height: 320, agent: IPHONE, screen: [320, 568] }];

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 11800 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
    closeBrowser = () => command('Browser.close');

    const open = async phone => {
        const { browserContextId } = await command('Target.createBrowserContext'); // storage of its own: the app's second copy (safe_storage.js) would bring back the planner view that the phone before it left
        const { targetId } = await command('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }); const send = (method, params) => command(method, params, sessionId);
        const ev = async e => {
            const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
            if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r.failed || (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text));
            return r.result.value;
        };
        const size = ({ width, height, screen = [width, height] }) => send('Emulation.setDeviceMetricsOverride', { width, height, screenWidth: screen[0], screenHeight: screen[1], deviceScaleFactor: 2, mobile: true });
        await send('Page.bringToFront'); // a tab in the background does not scroll
        await size(phone); await send('Emulation.setTouchEmulationEnabled', { enabled: true }); if (phone.agent) await send('Emulation.setUserAgentOverride', { userAgent: phone.agent }); await send('Page.enable');
        await send('Page.addScriptToEvaluateOnNewDocument', { source: `navigator.serviceWorker.register = () => new Promise(() => {})` }); // on a first visit it reloads the page once, back to the map
        await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*raw.githubusercontent.com*', '*semestero.me*', '*gist.github*', '*cheesefork.cf*', '*technion-sap-info-fetcher*'] }); await send('Network.setBypassServiceWorker', { bypass: true });
        await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
        await ev(`localStorage.clear(); sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(student)})`);
        await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
        for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
        assert(ready, 'The app did not start'); await wait(2500);
        const tab = async name => { await ev(`document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active')); setActiveMainTab('${name}')`); await wait(800); };
        // Drags a finger from the middle of an element and says how far that scrolled it
        const drag = async (selector, x, y) => {
            const at = await ev(`(() => { const e = document.querySelector('${selector}'), r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round((r.top + Math.min(r.bottom, innerHeight)) / 2), left: e.scrollLeft, top: e.scrollTop }; })()`);
            await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y }] });
            for (let i = 1; i <= 10; i++) { await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at.x + x * i / 10, y: at.y + y * i / 10 }] }); await wait(16); }
            await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            let moved; // a slow machine can show the scroll late
            for (let i = 0; i < 10; i++) {
                await wait(500); const now = await ev(`(e => ({ left: e.scrollLeft, top: e.scrollTop }))(document.querySelector('${selector}'))`);
                moved = { x: Math.abs(now.left - at.left), y: Math.abs(now.top - at.top) }; if (moved.x > 40 || moved.y > 40) return moved;
            }
            console.log(`Not scrolled: ${selector}`, JSON.stringify({ at, moved }), await ev(`(() => { const list = []; for (let e = document.elementFromPoint(${at.x}, ${at.y}); e; e = e.parentElement) list.push((e.id || e.className || e.tagName) + ' ' + e.scrollTop + ' of ' + (e.scrollHeight - e.clientHeight) + ' ' + getComputedStyle(e).overflowY); return list.join(' < '); })()`));
            return moved;
        };
        return {
            ev, tab, drag, size, close: () => command('Target.closeTarget', { targetId }),
            picture: async name => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); },
            // How many of these can be touched at their middle
            reachable: selector => ev(`[...document.querySelectorAll('${selector}')].filter(e => { const r = e.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.width && at && e.contains(at); }).length`),
            // Visible buttons that can't be touched, or stick out of the screen
            cutOff: area => ev(`[...document.querySelectorAll('${area} button')].filter(e => { const r = e.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e.offsetWidth && !e.closest('[hidden]') && (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight || !at || !e.contains(at)); }).map(e => e.id || e.textContent.trim())`),
            height: selector => ev(`(r => Math.round(Math.min(r.bottom, innerHeight) - r.top))(document.querySelector('${selector}').getBoundingClientRect())`)
        };
    };

    const problems = [], check = (ok, text) => { if (!ok) problems.push(text); };
    for (const phone of SIDEWAYS) {
        const app = await open(phone), says = text => `${phone.name}: ${text}`;
        await app.tab('curriculum'); await app.ev(`document.getElementById('flowchart-scroll-wrapper').scrollTo(0, 0)`); await app.picture(phone.name + '-map');
        const map = await app.height('#flowchart-scroll-wrapper'); check(map >= phone.height * 0.45, says(`the course map is ${map} px high`));
        const courses = await app.reachable('#flowchart-nodes .fc-node-group'); check(courses >= 1, says(`${courses} courses can be touched on the map`));
        const mapDrag = await app.drag('#flowchart-scroll-wrapper', 0, -100); check(mapDrag.y > 40, says('a finger does not scroll the map'));
        for (const area of ['.hud-header', '.hud-nav-tabs', '.flowchart-toolbar']) { const cut = await app.cutOff(area); check(!cut.length, says(`cut off in ${area}: ${cut}`)); }

        const onTop = await app.ev(`(() => { const [a, b] = ['#stat-item-credits .stat-value', '#stat-item-credits .stat-label'].map(q => { const words = document.createRange(); words.selectNodeContents(document.querySelector(q)); return words.getBoundingClientRect(); }); return a.width > 0 && b.width > 0 && a.left < b.right && b.left < a.right && a.top + 3 < b.bottom && b.top + 3 < a.bottom; })()`);
        check(!onTop, says('the credits and the text under them are on top of each other'));

        await app.tab('planner'); await app.picture(phone.name + '-planner');
        const board = await app.height('#planner-semesters-container'); check(board >= phone.height * 0.6, says(`the semesters are ${board} px high`));
        const cards = await app.reachable('#planner-semesters-container .planner-course-card'); check(cards >= 1, says(`${cards} courses can be touched in the planner`));
        const list = await app.drag('#planner-semesters-container .planner-course-list', 0, -80); check(list.y > 40, says('a finger does not scroll the courses of a semester'));
        // More than half a semester: after a slow drag the list settles on the nearest semester, so a shorter one can end where it began
        const semesters = await app.drag('#planner-semesters-container', 160, 0); check(semesters.x > 40, says('a finger does not scroll to the next semesters'));
        const tools = await app.drag('#planner-header-banner', 150, 0); check(tools.x > 40, says('a finger does not scroll the planner tools'));
        const side = await app.drag('.planner-sidebar', 0, -80); check(side.y > 40, says('a finger does not scroll the course list'));
        const cut = [...await app.cutOff('.planner-mobile-view-tabs'), ...await app.cutOff('.hud-nav-tabs')]; check(!cut.length, says('cut off in the planner: ' + cut));
        for (const [view, shown, hidden] of [['board', '.planner-board-area', '.planner-sidebar'], ['catalog', '.planner-sidebar', '.planner-board-area']]) {
            const widths = await app.ev(`document.getElementById('btn-planner-view-${view}').click(); ['${shown}', '${hidden}'].map(s => document.querySelector(s).offsetWidth)`);
            check(widths[0] > phone.width * 0.9 && !widths[1], says(`the view "${view}" is ${widths} px wide`));
        }
        await app.close();
    }
    assert(!problems.length, '\n' + problems.join('\n'));

    // Upright phones, also while the keyboard leaves little height, and tablets keep their own menu: the name below the icon, or a menu that is higher than the one for sideways phones
    for (const [name, width, height, screen] of [['upright phone', 390, 844], ['upright phone with a keyboard', 390, 340], ['tablet', 820, 1180], ['tablet with a keyboard', 820, 460, [820, 1180]], ['tablet held sideways', 1180, 820]]) {
        const app = await open({ width, height, screen, agent: ANDROID });
        assert.strictEqual(await app.ev(`getComputedStyle(document.documentElement).getPropertyValue('--menu')`), '', 'The layout for sideways phones is used on: ' + name); await app.close();
    }
    console.log('Sideways phone test passed'); stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
