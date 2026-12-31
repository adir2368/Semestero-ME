// A phone must reach a new version: when it arrives right after a page reload, and from the button in the green banner.
// Before that, "מה השתנה?" in the banner must show the changes of the new version, not of the one that is installed.
// Runs the real app in Chrome, from a server that starts to serve "the next version" on request.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms)), NOW = require('../package.json').version, NEXT = '99.0.0';
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };
let browser; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-update-'));
const stop = async code => { if (browser) browser.kill(); await wait(800); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };
(async () => {
    let next = false, nextWorker = false, notes = true;
    const LINE = `<li><strong>v${NEXT} (01/01/2027):</strong> שם קצר: שורה חדשה. עוד שורה. תוקן: משהו שתוקן.</li>`;
    const server = http.createServer((q, s) => {
        const name = decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$/, '/index.html'), file = path.join(ROOT, name);
        if (!file.startsWith(ROOT) || !fs.existsSync(file)) { s.writeHead(404); return s.end(); }
        if (q.url.includes('version_notes') && !notes) { s.writeHead(500); return s.end(); }
        let body = fs.readFileSync(file); const isNext = name === '/sw.js' ? nextWorker : next;
        if (isNext && /\.(html|js|json)$/.test(name)) body = body.toString('utf8').replace(/(<li><strong>v)(?=\d)/, LINE + '$1').split('<li><strong>v' + NOW).map(part => part.split(NOW).join(NEXT)).join('<li><strong>v' + NOW);
        s.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' }); s.end(body);
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 13700 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', '--window-size=412,892', '--proxy-server=127.0.0.1:9', '--proxy-bypass-list=127.0.0.1',
        '--user-agent=Mozilla/5.0 (Linux; Android 16; SM-S928B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36', 'about:blank'], { stdio: 'ignore' });
    let page; for (let i = 0; i < 60 && !page; i++) { await wait(300); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); } catch {} }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) pending[d.id](d.result || d.error); };
    const send = (method, params) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
    const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); return r.result && !r.exceptionDetails ? r.result.value : undefined; };
    const STATE = `(async () => { const r = navigator.serviceWorker && await navigator.serviceWorker.getRegistration(), names = await caches.keys(); return [window.APP_VERSION, document.readyState, 'controlled: ' + !!navigator.serviceWorker.controller,
        'worker: ' + (r ? ['installing', 'waiting', 'active'].filter(k => r[k]).map(k => k + ' ' + r[k].state).join(', ') || 'none' : 'not registered'), 'saved files: ' + (await Promise.all(names.map(async n => (await (await caches.open(n)).keys()).length))).join(', ')].join('; '); })()`;
    const until = async (e, what, seconds = 15) => { const end = Date.now() + seconds * 1000; do { if (await ev(e)) return; await wait(200); } while (Date.now() < end); throw new Error(what + ' (' + await ev(STATE) + ')'); };
    const started = v => until(`document.readyState === 'complete' && window.APP_VERSION === '${v}' && !!navigator.serviceWorker.controller`, 'the app did not start on ' + v, 90); // the worker first saves all files of the app, which can take over 15 seconds on a busy computer

    await send('Page.navigate', { url: site + '/' }); await started(NOW); await wait(6000); await started(NOW);
    next = true;
    await ev(`window.checkRemoteAppVersion(false)`);
    await until(`!!document.getElementById('mobile-update-now')`, 'the banner has no update button');
    assert.equal(await ev(`document.querySelectorAll('#mobile-apk-update-pill a').length`), 0, 'the banner still sends to a file download');

    const rows = () => ev(`(() => { const box = e => e.getBoundingClientRect(), banner = box(document.getElementById('mobile-apk-update-pill')), below = ['.hud-header', 'main'].map(q => box(document.querySelector(q))).filter(b => b.height);
        return banner.top === 0 && banner.height > 40 && below.length > 0 && below.every(b => b.top >= banner.bottom - 1 && b.bottom <= innerHeight); })()`);
    for (const tab of ['tab-tasks', 'tab-curriculum']) { await ev(`document.getElementById('${tab}').click()`); await wait(300); assert.equal(await rows(), true, 'the banner covers part of the page on ' + tab); }

    const tap = id => ev(`document.getElementById('${id}').click()`), isOpen = () => ev(`document.getElementById('version-update-modal').classList.contains('active')`);
    assert.equal(await isOpen(), false, 'the window opened without a tap');
    await tap('mobile-update-details'); await until(`document.querySelectorAll('#update-modal-notes li').length > 0`, 'the list of changes did not load');
    const seen = await ev(`(() => { const box = id => document.getElementById(id).getBoundingClientRect(), notes = document.getElementById('update-modal-notes');
        return { title: document.getElementById('update-modal-title').textContent, under: document.getElementById('update-modal-current-text').textContent, bold: notes.querySelector('li strong').textContent,
            lists: [...notes.querySelectorAll('h3')].map(h => [h.textContent, ...[...h.nextElementSibling.children].map(li => li.textContent)]),
            visible: ['btn-force-refresh-app', 'btn-later-update'].every(id => box(id).height > 40 && box(id).bottom <= innerHeight), bannerOnTop: !!document.elementFromPoint(200, 20).closest('#mobile-apk-update-pill') }; })()`);
    assert.deepEqual(seen, { title: `גרסה ${NEXT} זמינה`, under: `אצלך מותקנת ${NOW}`, bold: 'שם קצר', lists: [['חדש', 'שם קצר: שורה חדשה.', 'עוד שורה.'], ['תוקן', 'משהו שתוקן.']], visible: true, bannerOnTop: false });
    assert.equal(await ev(`caches.keys().then(async names => { for (const n of names) for (const r of await (await caches.open(n)).keys()) if (r.url.includes('version_notes')) return true; return false; })`), false, 'the newer page was saved among the files of this version');
    await tap('btn-later-update'); assert.equal(await isOpen(), false); await ev(`window.checkRemoteAppVersion(false)`);
    assert.equal(await ev(`!!document.getElementById('mobile-apk-update-pill')`), false, 'the banner came back after "not now"');
    notes = false; await ev(`window.checkRemoteAppVersion(true)`); await until(`document.getElementById('update-modal-notes').textContent.includes('לא נטענה')`, 'no message when the list does not load');
    assert(await ev(`document.getElementById('btn-force-refresh-app').offsetHeight > 0`), 'no update button when the list does not load'); await tap('btn-close-version-update-modal');
    notes = true; await ev(`sessionStorage.removeItem('dismissed_apk_banner_${NEXT}')`); await ev(`window.checkRemoteAppVersion(false)`);
    console.log('✓ "מה השתנה?" shows the changes of the new version, and "not now" puts the banner away');
    if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await ev(`localStorage.setItem('update_test', 'kept')`);
    await ev(`document.getElementById('mobile-update-now').click()`);
    await started(NEXT); assert.equal(await ev(`localStorage.getItem('update_test')`), 'kept'); console.log('✓ the button in the banner loads the new version and keeps the data');

    // The required-install screen for an old Android app: only below MIN_REQUIRED_NATIVE_APK_VERSION, returns on reopen, and uses the file of the same device
    next = false; await ev(`window.forceAppUpdate()`); await started(NOW); await wait(6000); await started(NOW);
    const reqCheck = (tablet, installed, tapContinue = false) => ev(`(async () => {
        window.SemesteroWidgetBridge = { isTabletEdition: () => ${tablet}, getNativeApkVersion: ${installed} };
        const filename = ${tablet} ? 'Semestero-ME-Tablet-Clean.apk' : 'Semestero-ME.apk';
        localStorage.setItem('semestero_required_apk_ready', JSON.stringify({ requiredVersion: '4.3.0', releaseVersion: '4.3.0', filename, verifiedAt: Date.now() }));
        window.openExternalUrlOrBrowser = url => { window.openedFile = url; };
        window.openedFile = null;
        window.RequiredInstall.close({ allowForOpening: false });
        const opened = window.RequiredInstall.checkAtStartup();
        if (opened) {
            document.getElementById('btn-required-install-download').click();
            if (${Boolean(tapContinue)}) document.getElementById('btn-required-install-continue').click();
        }
        return window.openedFile;
    })()`);
    const LATEST = 'https://github.com/adir2368/Semestero-ME/releases/latest/download/';
    assert.equal(await reqCheck(false, `() => '4.2.1'`), LATEST + 'Semestero-ME.apk');
    for (const fine of ['4.3.0', '4.4.0', NOW]) assert.equal(await reqCheck(true, `() => '${fine}'`), null, 'the screen appears on ' + fine);
    for (const silent of ['undefined', `() => ''`, `() => null`, `() => '0.0.0'`, `() => { throw new Error('x'); }`]) assert.equal(await reqCheck(true, silent), null, 'the screen appears when the app says no version: ' + silent);
    assert.equal(await reqCheck(true, `() => '4.2.1'`, true), LATEST + 'Semestero-ME-Tablet-Clean.apk');
    assert.equal(await ev(`(() => { window.RequiredInstall.close({ allowForOpening: false }); return window.RequiredInstall.checkAtStartup(); })()`), false, 'continue for now did not last for this opening');
    await ev(`window.forceAppUpdate()`); await started(NOW); await wait(1500);
    assert.equal(await reqCheck(true, `() => '4.2.1'`), LATEST + 'Semestero-ME-Tablet-Clean.apk', 'the screen did not return on the next opening');
    const under = installed => ev(`(async () => { window.SemesteroWidgetBridge = { getNativeApkVersion: ${installed} }; await window.checkRemoteAppVersion(true); const t = document.getElementById('update-modal-current-text').textContent; window.VersionWindow.close(); return t; })()`);
    assert.equal(await under(`() => '3.5.25'`), `מותקנת ${NOW} · קובץ ההתקנה: 3.5.25`); assert.equal(await under('undefined'), `מותקנת ${NOW} · קובץ ההתקנה: ישן, לא מדווח גרסה`);
    await ev(`localStorage.removeItem('semestero_required_apk_ready'); delete window.SemesteroWidgetBridge`); console.log('✓ the required-install screen appears only when the app says a version below 4.3.0, returns on reopen, and leads to the file of the same device');

    // Back to this version, then the next one arrives less than 5 seconds after a reload
    next = false; await ev(`window.forceAppUpdate()`); await started(NOW); await wait(6000); await started(NOW);
    next = nextWorker = true;
    await ev(`sessionStorage.setItem('sw_last_controller_reload', String(Date.now() + 1500)); navigator.serviceWorker.getRegistration().then(r => { r.update(); return true; })`);
    await started(NEXT); console.log('✓ an update right after a reload is not skipped');
    await stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
