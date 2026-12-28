// On Android, MoodleSync.fetchIcsFeed must use CapacitorHttp first so opening the app never blocks the screen,
// never fall back to the blocking Java SemesteroWidgetBridge.fetchMoodleIcs when CapacitorHttp fails,
// keep the expired-link error for 401/403/"Invalid authentication", run at most one automatic download per opening per link,
// allow changed links and manual syncs immediately, and keep the old bridge working when CapacitorHttp does not exist.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { spawn } = require('child_process');

const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }

let browser, closeBrowser = async () => {};
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-moodle-phone-'));
const stop = async code => {
    closeBrowser();
    await wait(1500);
    if (browser) browser.kill();
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
    process.exit(code);
};

const DAY = 86400000;
const stamp = days => new Date(Date.now() + days * DAY).toISOString().replace(/[-:]|\.\d+/g, '');
const makeIcs = (id, title, days = 5) =>
    `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:${id}@moodle26.technion.ac.il\r\nSUMMARY:${title}\r\nCATEGORIES:00340035.200\r\nDTSTART:${stamp(days)}\r\nDTEND:${stamp(days)}\r\nEND:VEVENT\r\nEND:VCALENDAR`;

const LINK_1 = 'https://moodle26.technion.ac.il/calendar/export_execute.php?userid=111&authtoken=aaa111&preset_what=all&preset_time=recentupcoming';
const LINK_FAIL = 'https://moodle26.technion.ac.il/calendar/export_execute.php?userid=222&authtoken=bbb222&preset_what=all&preset_time=recentupcoming';
const LINK_2 = 'https://moodle26.technion.ac.il/calendar/export_execute.php?userid=333&authtoken=ccc333&preset_what=all&preset_time=recentupcoming';
const EXPIRED_MSG = 'אימות שגוי מול מודל (טוקן פג תוקף). הפק קישור חדש במודל.';

const ICS_1 = makeIcs(9101, 'תרגיל בית 1 - התחלה מהירה', 5);
const ICS_CHANGED = makeIcs(9102, 'תרגיל בית 2 - קישור חדש', 6);
const ICS_MANUAL = makeIcs(9103, 'תרגיל בית 3 - סנכרון ידני', 7);
const ICS_LEGACY = makeIcs(9104, 'תרגיל בית 4 - גשר ישן', 8);

const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));
state.moodleCalendarUrl = LINK_1;
Object.assign(state.courses['034035'], { status: 'active', tasks: [] });
const moodleCfg = { url: LINK_1, autoSync: true, lastSyncTimestamp: null, lastSyncCount: 0 };

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => {
            s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
            s.end(e ? '' : b);
        });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const site = `http://127.0.0.1:${server.address().port}`;
    const port = +process.env.TEST_PORT || (13800 + process.pid % 300);

    browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let version;
    for (let i = 0; i < 60 && !version; i++) {
        await wait(300);
        try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {}
    }
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise(r => ws.onopen = r);
    let id = 0;
    const pending = {};
    ws.onmessage = m => {
        const d = JSON.parse(m.data);
        if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; }
    };
    const command = (method, params = {}, sessionId) => new Promise(r => {
        pending[++id] = r;
        ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
    closeBrowser = () => Promise.race([command('Browser.close'), new Promise(r => setTimeout(r, 3000))]); // a browser that is already gone never answers
    const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params) => command(method, params, sessionId);
    const ev = async e => {
        const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
        if (r.failed || r.exceptionDetails) {
            throw new Error(JSON.stringify(r.failed || (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text));
        }
        return r.result.value;
    };
    const until = async (expr, what, tries = 100, stepMs = 100) => {
        for (let i = 0; i < tries; i++) {
            if (await ev(expr).catch(() => false)) return;
            await wait(stepMs);
        }
        throw new Error(what);
    };

    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await send('Network.enable');
    await send('Network.setBlockedURLs', {
        urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*idofangbentov*', '*cheesefork*', '*technion.ac.il*']
    });
    await send('Network.setBypassServiceWorker', { bypass: true });

    await send('Page.navigate', { url: site + '/blank' });
    for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true');
        localStorage.setItem('ast_onboarding_shown', 'true');
        localStorage.setItem('ast_whats_new_seen', '99');
        localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))});
        localStorage.setItem('atlas_me_moodle_sync_guest', ${JSON.stringify(JSON.stringify(moodleCfg))});
        localStorage.setItem('ast_moodle_calendar_url_guest', ${JSON.stringify(LINK_1)});`);

    await send('Page.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `
            window.capCalls = [];
            window.capFinished = 0;
            window.bridgeCalls = [];
            window.capHandler = opts => new Promise(resolve => {
                window.finishDownload = () => {
                    window.capFinished++;
                    resolve({ status: 200, data: ${JSON.stringify(ICS_1)} });
                };
            });
            window.bridgeAnswer = '';
            window.Capacitor = {
                isNativePlatform: () => true,
                getPlatform: () => 'android',
                Plugins: {
                    CapacitorHttp: {
                        get: opts => {
                            window.capCalls.push({ url: opts && opts.url, at: Date.now() });
                            return Promise.resolve().then(() => window.capHandler(opts));
                        }
                    }
                }
            };
            window.SemesteroWidgetBridge = {
                fetchMoodleIcs: url => {
                    window.bridgeCalls.push(url);
                    return window.bridgeAnswer;
                }
            };
        `
    });

    const problems = [];
    const step = async (what, fn) => {
        try { await fn(); console.log('✓', what); }
        catch (e) { problems.push(what); console.error('✗', what, '\n   ', String(e.message).slice(0, 500)); }
    };

    const openedAt = Date.now();
    await send('Page.navigate', { url: site + '/index.html' });
    await until(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses && !!window.MoodleSync`, 'The app did not start', 200, 150);

    // The download lasts until the test ends it: with a fixed time, a slow computer was still opening the page when it finished
    await step('during a slow CapacitorHttp download on open: fetchMoodleIcs is unused, tab tap works, only 1 download in first 10 s, and Moodle tasks appear', async () => {
        await until(`window.capCalls.length === 1`, 'Startup CapacitorHttp download did not start', 80, 100);
        assert.equal(await ev('window.capFinished'), 0, 'Download finished too early to test responsiveness');
        assert.deepEqual(await ev('window.bridgeCalls'), [], 'fetchMoodleIcs must never be called when CapacitorHttp exists');

        // Tap another tab while the background download is still in flight
        const at = await ev(`(() => {
            const b = document.getElementById('tab-tasks');
            const r = b.getBoundingClientRect();
            const x = r.left + r.width / 2, y = r.top + r.height / 2;
            return { x, y, free: b.contains(document.elementFromPoint(x, y)) };
        })()`);
        assert(at.free, 'tasks tab is covered during startup download');
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y }] });
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await until(`currentActiveTab === 'tasks' && document.getElementById('notion-tasks-workspace').offsetHeight > 0`, 'Tasks tab did not open during the download', 40, 50);
        assert.equal(await ev('window.capFinished'), 0, 'Tab tap should finish before the download completes');

        // Trigger auth_ready as well so app_init, startup (2.5 s), and auth_ready all fire inside the opening window
        await ev(`void MoodleSync.triggerThrottledAutoSync('auth_ready')`); // not awaited: it can wait for the running download
        await ev('window.finishDownload()');

        // Wait until the full first 10 s after opening have elapsed
        const remaining = 10200 - (Date.now() - openedAt);
        if (remaining > 0) await wait(remaining);

        assert.equal(await ev('window.capFinished'), 1, 'The download should have finished');
        assert.equal(await ev('window.capCalls.length'), 1, 'Expected exactly 1 download in the first 10 s');
        assert.deepEqual(await ev('window.bridgeCalls'), [], 'fetchMoodleIcs must never be called');

        const titles = await ev(`gameState.courses['034035'].tasks.map(t => t.title)`);
        assert(titles.includes('תרגיל בית 1 - התחלה מהירה'), 'Moodle task missing from state: ' + JSON.stringify(titles));
        await until(`document.getElementById('notion-tasks-table-body') && document.getElementById('notion-tasks-table-body').innerText.includes('תרגיל בית 1 - התחלה מהירה')`, 'Moodle task did not render in Tasks tab', 40, 100);
    });

    await step('CapacitorHttp failure does not fall back to fetchMoodleIcs and failed attempt is remembered in memory', async () => {
        const before = await ev('window.capCalls.length');
        await ev(`(() => {
            window.capHandler = () => new Promise((_, reject) => setTimeout(() => reject(new Error('Network unreachable')), 30));
            MoodleSync.config.url = ${JSON.stringify(LINK_FAIL)};
            MoodleSync.saveConfig();
        })()`);
        await ev(`MoodleSync.triggerThrottledAutoSync('auth_ready')`);
        assert.equal(await ev('window.capCalls.length'), before + 1, 'Changed failing link should attempt once');
        assert.deepEqual(await ev('window.bridgeCalls'), [], 'Must not fall back to fetchMoodleIcs when CapacitorHttp rejects');

        await ev(`(async () => {
            await MoodleSync.triggerThrottledAutoSync('app_init', true);
            await MoodleSync.triggerThrottledAutoSync('startup');
            await MoodleSync.triggerThrottledAutoSync('auth_ready');
            await MoodleSync.triggerThrottledAutoSync('visibility');
        })()`);
        assert.equal(await ev('window.capCalls.length'), before + 1, 'Failed attempt must be remembered per link');

        // HTTP 500 via manual sync must also not fall back to fetchMoodleIcs or show CORS error
        await ev(`window.capHandler = () => Promise.resolve({ status: 500, data: 'Internal Server Error' });`);
        await ev(`MoodleSync.openModal();`);
        await ev(`MoodleSync.sync({ isSilent: false })`);
        assert.equal(await ev('window.capCalls.length'), before + 2, 'Manual sync should still run on failing link');
        assert.deepEqual(await ev('window.bridgeCalls'), [], 'Must not fall back to fetchMoodleIcs on HTTP 500');
        const statusText = await ev(`document.getElementById('modal-moodle-sync-status').textContent`);
        assert(statusText.includes('שגיאה בסנכרון:'), 'Expected sync error text, got: ' + statusText);
        assert(!statusText.includes('CORS'), 'Must not fall through to CORS message on CapacitorHttp failure');
    });

    await step('401, 403, and Invalid authentication preserve the expired Moodle link message without throwing or falling back', async () => {
        for (const resp of [
            { status: 401, data: 'Unauthorized' },
            { status: 403, data: 'Forbidden' },
            { status: 200, data: 'Invalid authentication' }
        ]) {
            await ev(`window.capHandler = () => Promise.resolve(${JSON.stringify(resp)});`);
            await ev(`MoodleSync.sync({ isSilent: false })`);
            const statusText = await ev(`document.getElementById('modal-moodle-sync-status').textContent`);
            assert(statusText.includes(EXPIRED_MSG), `Expected expired message for ${JSON.stringify(resp)}, got: ${statusText}`);
            assert.deepEqual(await ev('window.bridgeCalls'), [], 'Must not fall back to fetchMoodleIcs on expired link');
        }
        await ev(`MoodleSync.closeModal()`);
    });

    await step('changed link runs immediately once and blocks duplicate opening/passive triggers', async () => {
        const before = await ev('window.capCalls.length');
        await ev(`(() => {
            window.capHandler = () => Promise.resolve({ status: 200, data: ${JSON.stringify(ICS_CHANGED)} });
            MoodleSync.config.url = ${JSON.stringify(LINK_2)};
            MoodleSync.saveConfig();
        })()`);
        await ev(`MoodleSync.triggerThrottledAutoSync('auth_ready')`);
        assert.equal(await ev('window.capCalls.length'), before + 1, 'Changed link must download immediately');
        assert.equal(await ev('window.capCalls[window.capCalls.length - 1].url'), LINK_2);
        const titles = await ev(`gameState.courses['034035'].tasks.map(t => t.title)`);
        assert(titles.includes('תרגיל בית 2 - קישור חדש'), 'Changed-link task missing: ' + JSON.stringify(titles));

        await ev(`(async () => {
            await MoodleSync.triggerThrottledAutoSync('startup');
            await MoodleSync.triggerThrottledAutoSync('focus');
        })()`);
        assert.equal(await ev('window.capCalls.length'), before + 1, 'Same changed link must not re-download immediately');
    });

    await step('manual sync always runs at once even right after auto-sync on the same link', async () => {
        const before = await ev('window.capCalls.length');
        await ev(`(() => {
            window.capHandler = () => Promise.resolve({ status: 200, data: ${JSON.stringify(ICS_MANUAL)} });
            MoodleSync.openModal();
            document.getElementById('modal-btn-moodle-sync').click();
        })()`);
        await until(`gameState.courses['034035'].tasks.some(t => t.title === 'תרגיל בית 3 - סנכרון ידני')`, 'Manual sync task did not arrive', 60, 100);
        assert.equal(await ev('window.capCalls.length'), before + 1, 'Manual sync must trigger immediately');
        assert.deepEqual(await ev('window.bridgeCalls'), [], 'Manual sync must still use CapacitorHttp');
    });

    await step('without CapacitorHttp plugin, legacy fetchMoodleIcs path still works including 401 message', async () => {
        await ev(`(() => {
            delete window.Capacitor.Plugins.CapacitorHttp;
            delete window.Capacitor.CapacitorHttp;
            window.bridgeAnswer = ${JSON.stringify(ICS_LEGACY)};
        })()`);
        await ev(`MoodleSync.sync({ isSilent: false })`);
        assert.deepEqual(await ev('window.bridgeCalls'), [LINK_2], 'Expected legacy fetchMoodleIcs to be called once with LINK_2');
        const titles = await ev(`gameState.courses['034035'].tasks.map(t => t.title)`);
        assert(titles.includes('תרגיל בית 4 - גשר ישן'), 'Legacy bridge task missing: ' + JSON.stringify(titles));

        await ev(`window.bridgeAnswer = 'ERROR: HTTP 401';`);
        await ev(`MoodleSync.sync({ isSilent: false })`);
        const statusText = await ev(`document.getElementById('modal-moodle-sync-status').textContent`);
        assert(statusText.includes(EXPIRED_MSG), 'Legacy bridge 401 must keep expired-link message, got: ' + statusText);
    });

    console.log(problems.length ? `${problems.length} moodle phone sync checks failed` : 'Moodle phone sync tests passed');
    await stop(problems.length ? 1 : 0);
})().catch(e => { console.error('✗', e.message); stop(1); });
