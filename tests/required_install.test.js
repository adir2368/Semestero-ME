// Full-screen required-install gate for the Android app (phone and tablet).
// Verifies startup ordering, platform gating, GitHub release asset verification, caching,
// active-use deferral, back/Esc/outside-tap blocking, continue-for-now, return-after-install,
// themes, orientations, large text, and zero emoji.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const wait = ms => new Promise(r => setTimeout(r, ms));
const NOW = require('../package.json').version;
const chrome = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome'
].find(p => p && fs.existsSync(p));
if (!chrome) {
    console.log('SKIPPED: Chrome not found');
    process.exit(0);
}

const TYPES = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.webp': 'image/webp'
};
const LATEST_BASE = 'https://github.com/adir2368/Semestero-ME/releases/latest/download/';
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

let browser;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-req-install-'));
const stop = async code => {
    if (browser) browser.kill();
    await wait(800);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
    process.exit(code);
};

function makeSetup(opts = {}) {
    const {
        bridge = null,
        electron = false,
        online = true,
        cached = null,
        release = null,
        releaseStatus = 200,
        releaseDelayMs = 0,
        deferRelease = false,
        a11y = null,
        suppressAuth = false,
        suppressWhatsNew = false,
        userAgent = null,
        resetStorage = true
    } = opts;

    const lines = [
        `window.__reqTest = { openedUrls: [], releaseCalls: 0, deferred: null, resolveRelease: null };`,
        // 'interactive' comes before app.js and the other deferred files run
        `document.addEventListener('readystatechange', () => { if (document.readyState === 'interactive') { const s = document.getElementById('required-install-screen'); window.__reqTest.early = Boolean(s) && !s.hidden && s.offsetHeight > 0 && document.getElementById('required-install-current-ver').textContent; } });`,
        `navigator.serviceWorker && (navigator.serviceWorker.register = () => new Promise(() => {}));`,
        suppressAuth ? `sessionStorage.setItem('ast_auth_prompt_dismissed', 'true');` : '',
        suppressWhatsNew ? `localStorage.setItem('ast_whats_new_seen', '99.0.0');` : '',
        `localStorage.setItem('ast_onboarding_shown', 'true');`,
        cached ? `localStorage.setItem('semestero_required_apk_ready', ${JSON.stringify(JSON.stringify(cached))});` : '',
        a11y ? `localStorage.setItem('semestero_a11y_prefs', ${JSON.stringify(JSON.stringify(a11y))});` : '',
        `Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => ${Boolean(online)} });`,
        electron ? `window.electronAPI = { openExternal: u => window.__reqTest.openedUrls.push(u) };` : '',
        userAgent ? `Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => ${JSON.stringify(userAgent)} });` : '',
        bridge ? `
            window.__reqBridgeState = {
                version: ${JSON.stringify(bridge.version)},
                tablet: ${Boolean(bridge.tablet)},
                throwVersion: ${Boolean(bridge.throwVersion)},
                noVersionFn: ${Boolean(bridge.noVersionFn)}
            };
            window.Capacitor = {
                isNativePlatform: () => true,
                getPlatform: () => 'android',
                Plugins: {
                    App: {
                        addListener: (name, cb) => {
                            window.__reqTest.capListeners = window.__reqTest.capListeners || {};
                            window.__reqTest.capListeners[name] = window.__reqTest.capListeners[name] || [];
                            window.__reqTest.capListeners[name].push(cb);
                            return Promise.resolve({ remove: () => {} });
                        },
                        exitApp: () => { window.__reqTest.exited = true; }
                    }
                }
            };
            window.SemesteroWidgetBridge = {
                isTabletEdition: () => window.__reqBridgeState.tablet,
                getNativePackageName: () => window.__reqBridgeState.tablet ? 'com.technion.semestero.tablet' : 'com.technion.semestero',
                openExternalUrl: u => window.__reqTest.openedUrls.push(u)
            };
            if (!window.__reqBridgeState.noVersionFn) {
                window.SemesteroWidgetBridge.getNativeApkVersion = () => {
                    if (window.__reqBridgeState.throwVersion) throw new Error('boom');
                    return window.__reqBridgeState.version;
                };
            }
        ` : '',
        `
            const __origFetch = window.fetch;
            window.fetch = (url, init) => {
                const s = String(url);
                if (s.includes('/releases/latest')) {
                    window.__reqTest.releaseCalls++;
                    const makeResp = () => {
                        if (${release === null}) return Promise.reject(new Error('offline'));
                        return Promise.resolve(new Response(${JSON.stringify(JSON.stringify(release))}, {
                            status: ${releaseStatus},
                            headers: { 'content-type': 'application/json' }
                        }));
                    };
                    if (${Boolean(deferRelease)}) {
                        return new Promise((resolve, reject) => {
                            window.__reqTest.resolveRelease = () => makeResp().then(resolve, reject);
                        });
                    }
                    if (${releaseDelayMs} > 0) {
                        return new Promise((resolve, reject) => setTimeout(() => makeResp().then(resolve, reject), ${releaseDelayMs}));
                    }
                    return makeResp();
                }
                if (s.includes('raw.githubusercontent.com') || s.includes('api.github.com') || s.includes('supabase.co') || s.includes('cheesefork') || s.includes('idofangbentov') || s.includes('technion')) {
                    return Promise.reject(new Error('blocked in test'));
                }
                return __origFetch(url, init);
            };
        `
    ];
    return lines.filter(Boolean).join('\n');
}

(async () => {
    const server = http.createServer((q, s) => {
        const clean = decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$/, '/index.html');
        const file = path.join(ROOT, clean);
        if (!file.startsWith(ROOT) || !fs.existsSync(file)) {
            s.writeHead(404, { 'connection': 'close' });
            return s.end();
        }
        const body = fs.readFileSync(file);
        s.writeHead(200, {
            'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
            'content-length': body.length,
            'cache-control': 'no-cache',
            'connection': 'close'
        });
        s.end(body);
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const site = `http://127.0.0.1:${server.address().port}`;
    const port = +process.env.TEST_PORT || 14300 + process.pid % 300;
    browser = spawn(chrome, [
        '--headless=new',
        '--disable-gpu',
        '--remote-debugging-port=' + port,
        '--user-data-dir=' + profile,
        '--no-first-run',
        '--proxy-server=127.0.0.1:9',
        '--proxy-bypass-list=127.0.0.1',
        'about:blank'
    ], { stdio: 'ignore' });

    let page;
    for (let i = 0; i < 60 && !page; i++) {
        await wait(300);
        try {
            page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page');
        } catch {}
    }
    assert(page, 'Chrome page not found');
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise(r => ws.onopen = r);
    let id = 0;
    const pending = {};
    ws.onmessage = m => {
        const d = JSON.parse(m.data);
        if (d.id) {
            pending[d.id](d.result || d.error);
            delete pending[d.id];
        }
    };
    const send = (method, params = {}) => new Promise(r => {
        pending[++id] = r;
        ws.send(JSON.stringify({ id, method, params }));
    });
    const ev = async e => {
        const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
        if (r.exceptionDetails) {
            throw new Error(e + ': ' + JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails.text));
        }
        return r.result ? r.result.value : undefined;
    };
    const until = async (e, what, seconds = 20) => {
        const end = Date.now() + seconds * 1000;
        let lastErr = '';
        do {
            try {
                if (await ev(e)) return;
            } catch (err) {
                lastErr = err.message;
            }
            await wait(150);
        } while (Date.now() < end);
        const diag = await ev(`JSON.stringify({ href: location.href, ready: document.readyState, visit: window.__reqVisit, ver: window.APP_VERSION, hasReq: Boolean(window.RequiredInstall) })`).catch(err => err.message);
        throw new Error(`${what} (diag=${diag}, lastErr=${lastErr}, inflight=${JSON.stringify([...inflight.values()].slice(0, 10))}, ex=${JSON.stringify(exceptions.slice(-5))})`);
    };
    const shotDir = process.env.SHOTS;
    if (shotDir) fs.mkdirSync(shotDir, { recursive: true });
    const picture = async name => {
        if (!shotDir) return;
        const data = await send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(shotDir, name + '.png'), Buffer.from(data.data, 'base64'));
    };

    await send('Page.enable');
    await send('Network.enable');
    await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*', '*cdn.jsdelivr.net*', '*supabase.co*', '*cheesefork*', '*technion*', '*idofangbentov*', '*sentry.io*', '*ntfy.sh*'] });
    const inflight = new Map();
    const exceptions = [];
    ws.addEventListener('message', m => {
        const d = JSON.parse(m.data);
        if (d.method === 'Network.requestWillBeSent') inflight.set(d.params.requestId, d.params.request.url);
        if (d.method === 'Network.loadingFinished' || d.method === 'Network.loadingFailed') inflight.delete(d.params.requestId);
        if (d.method === 'Runtime.exceptionThrown') exceptions.push(d.params.exceptionDetails?.text || 'err');
    });

    let scriptId = null;
    let visitSeq = 0;
    const visit = async (opts, viewport = { width: 390, height: 844, mobile: true }) => {
        await send('Emulation.setDeviceMetricsOverride', {
            width: viewport.width,
            height: viewport.height,
            deviceScaleFactor: viewport.scale || (+process.env.SCALE || 1),
            mobile: viewport.mobile !== false
        });
        if (scriptId) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: scriptId });
        if (opts.resetStorage !== false && visitSeq > 0) {
            await ev(`(async () => {
                localStorage.clear();
                sessionStorage.clear();
                if (window.indexedDB) {
                    await new Promise(resolve => {
                        const req = indexedDB.deleteDatabase('semestero_storage');
                        req.onsuccess = req.onerror = req.onblocked = () => resolve();
                        setTimeout(resolve, 1500);
                    });
                }
            })()`).catch(() => {});
        }
        const seq = ++visitSeq;
        scriptId = (await send('Page.addScriptToEvaluateOnNewDocument', {
            source: `window.__reqVisit = ${seq};\n` + makeSetup(opts)
        })).identifier;
        await send('Page.navigate', { url: `${site}/index.html?qa_req=${seq}` });
        await until(`window.__reqVisit === ${seq} && document.readyState === 'complete' && window.RequiredInstall && window.APP_VERSION === '${NOW}'`, 'app did not load');
    };

    const isOpen = () => ev(`window.RequiredInstall.isOpen()`);
    const PHONE_RELEASE = { tag_name: 'v4.3.0', assets: [{ name: 'Semestero-ME.apk', state: 'uploaded' }] };
    const BOTH_RELEASE = {
        tag_name: 'v4.3.0',
        assets: [
            { name: 'Semestero-ME.apk', state: 'uploaded' },
            { name: 'Semestero-ME-Tablet-Clean.apk', state: 'uploaded' }
        ]
    };
    const OLD_RELEASE = {
        tag_name: 'v4.2.1',
        assets: [
            { name: 'Semestero-ME.apk', state: 'uploaded' },
            { name: 'Semestero-ME-Tablet-Clean.apk', state: 'uploaded' }
        ]
    };
    const CACHED_PHONE = { requiredVersion: '4.3.0', releaseVersion: '4.3.0', filename: 'Semestero-ME.apk', verifiedAt: 1 };
    const CACHED_TABLET = { requiredVersion: '4.3.0', releaseVersion: '4.3.0', filename: 'Semestero-ME-Tablet-Clean.apk', verifiedAt: 1 };

    // 1. Old file (phone 4.2.1) with matching release asset: shows screen, caches positive, checks copy/no emoji
    await visit({ bridge: { version: '4.2.1', tablet: false }, release: PHONE_RELEASE });
    await until(`window.RequiredInstall.isOpen()`, 'required-install screen did not open for old phone APK');
    const info = await ev(`(() => {
        const s = document.getElementById('required-install-screen');
        return {
            text: s.innerText,
            current: document.getElementById('required-install-current-ver').textContent,
            target: document.getElementById('required-install-target-ver').textContent,
            steps: s.querySelectorAll('.required-install-steps li').length,
            mainBtn: document.getElementById('btn-required-install-download').textContent.trim(),
            continueHidden: document.getElementById('btn-required-install-continue').hidden,
            cached: JSON.parse(localStorage.getItem('semestero_required_apk_ready') || 'null'),
            authOpen: document.getElementById('auth-modal')?.classList.contains('active') || false,
            whatsNewOpen: document.getElementById('whats-new-modal')?.classList.contains('active') || false,
            bannerShown: Boolean(document.getElementById('mobile-apk-update-pill')),
            tourOpen: Boolean(document.getElementById('tour-welcome-prompt')),
            hudInert: Boolean(document.querySelector('.hud-container')?.inert)
        };
    })()`);
    assert.equal(info.current, '4.2.1');
    assert.equal(info.target, '4.3.0');
    assert.equal(info.steps, 3);
    assert.equal(info.mainBtn, 'הורדה והתקנה');
    assert.equal(info.continueHidden, true, 'continue button must be hidden before tapping install');
    assert(info.text.includes('נשמרים') && info.text.includes('אין להסיר'), 'must state data stays and not to uninstall');
    assert(!EMOJI_RE.test(info.text), 'required-install screen must not contain emoji: ' + info.text);
    assert.equal(info.cached && info.cached.requiredVersion, '4.3.0');
    assert.equal(info.cached && info.cached.filename, 'Semestero-ME.apk');
    assert.equal(info.hudInert, true, 'background app must be inert while required-install is open');

    // Wait past auth modal (1s) and whats_new (2.5s) timers and offerNew banner check
    await ev(`window.VersionWindow.offerNew('99.0.0', '${NOW}')`);
    await wait(3000);
    const suppressed = await ev(`({
        authOpen: document.getElementById('auth-modal')?.classList.contains('active') || false,
        whatsNewOpen: document.getElementById('whats-new-modal')?.classList.contains('active') || false,
        bannerShown: Boolean(document.getElementById('mobile-apk-update-pill')),
        tourOpen: Boolean(document.getElementById('tour-welcome-prompt'))
    })`);
    assert.deepEqual(suppressed, { authOpen: false, whatsNewOpen: false, bannerShown: false, tourOpen: false }, 'other windows must stay suppressed');

    // Back button, Escape, and outside tap must NOT close it
    await ev(`window.handleMobileBackAction()`);
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await ev(`document.getElementById('required-install-screen').dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
    assert.equal(await isOpen(), true, 'back, Esc, or outside tap closed the required-install screen');

    // Tap main button -> reveals continue button and opens exact phone APK URL
    await ev(`document.getElementById('btn-required-install-download').click()`);
    const afterTap = await ev(`({
        open: window.RequiredInstall.isOpen(),
        continueHidden: document.getElementById('btn-required-install-continue').hidden,
        continueText: document.getElementById('btn-required-install-continue').textContent.trim(),
        urls: window.__reqTest.openedUrls
    })`);
    assert.equal(afterTap.open, true);
    assert.equal(afterTap.continueHidden, false, 'continue button must appear after tapping main button');
    assert.equal(afterTap.continueText, 'להמשיך בינתיים');
    assert.deepEqual(afterTap.urls, [LATEST_BASE + 'Semestero-ME.apk']);

    // Continue lets student in for this opening only
    await ev(`document.getElementById('btn-required-install-continue').click()`);
    assert.equal(await isOpen(), false, 'continue button did not close screen');
    assert.equal(await ev(`Boolean(document.querySelector('.hud-container')?.inert)`), false, 'background stayed inert after continue');

    // Reopen with cached positive and NO network call -> opens immediately at startup
    await visit({ bridge: { version: '4.2.1', tablet: false }, release: null, resetStorage: false });
    const reopened = await ev(`({ open: window.RequiredInstall.isOpen(), calls: window.__reqTest.releaseCalls, early: window.__reqTest.early })`);
    assert.equal(reopened.open, true, 'cached positive must show screen immediately on reopen without waiting for network');
    assert.equal(reopened.early, '4.2.1', 'the screen must be there before the app files run');
    assert.equal(reopened.calls, 0, 'cached positive should not fetch GitHub release at startup');
    console.log('✓ old phone APK shows screen, blocks back/Esc/outside tap, reveals continue after tap, and returns on reopen');

    // 2. Old file (tablet 4.2.1) opens tablet APK URL
    await visit({ bridge: { version: '4.2.1', tablet: true }, release: BOTH_RELEASE });
    await until(`window.RequiredInstall.isOpen()`, 'required-install screen did not open for old tablet APK');
    await ev(`document.getElementById('btn-required-install-download').click()`);
    assert.deepEqual(await ev(`window.__reqTest.openedUrls`), [LATEST_BASE + 'Semestero-ME-Tablet-Clean.apk']);
    console.log('✓ old tablet APK opens Semestero-ME-Tablet-Clean.apk');

    // 3. Current / newer file (4.3.0, 4.4.0) never shows and never calls GitHub release API at startup
    for (const ver of ['4.3.0', '4.4.0']) {
        await visit({ bridge: { version: ver, tablet: false }, release: BOTH_RELEASE, cached: CACHED_PHONE });
        assert.equal(await isOpen(), false, `screen opened for up-to-date APK ${ver}`);
        assert.equal(await ev(`window.__reqTest.early`), false, `screen flashed for up-to-date APK ${ver}`);
        assert.equal(await ev(`window.__reqTest.releaseCalls`), 0, `unexpected GitHub call for ${ver}`);
    }
    console.log('✓ current and newer APKs never show the screen or wait on GitHub');

    // 4. Unknown version never shows
    const unknownCases = [
        { version: '', noVersionFn: false, throwVersion: false },
        { version: null, noVersionFn: false, throwVersion: false },
        { version: '0.0.0', noVersionFn: false, throwVersion: false },
        { version: '4.2.1', noVersionFn: true, throwVersion: false },
        { version: '4.2.1', noVersionFn: false, throwVersion: true }
    ];
    for (const b of unknownCases) {
        await visit({ bridge: { ...b, tablet: false }, release: BOTH_RELEASE, cached: CACHED_PHONE });
        assert.equal(await isOpen(), false, 'screen opened for unknown version: ' + JSON.stringify(b));
        assert.equal(await ev(`window.__reqTest.early`), false, 'screen flashed for unknown version: ' + JSON.stringify(b));
    }
    console.log('✓ unknown APK versions never show the screen');

    // 5. Website (Android UA, no native bridge) never shows
    await visit({
        bridge: null,
        userAgent: 'Mozilla/5.0 (Linux; Android 16; SM-S928B) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36',
        release: BOTH_RELEASE,
        cached: CACHED_PHONE
    });
    assert.equal(await isOpen(), false, 'screen opened on website');
    console.log('✓ website never shows the screen');

    // 6. Windows app (Electron) never shows even if bridge were mocked
    await visit({ bridge: { version: '4.2.1', tablet: false }, electron: true, release: BOTH_RELEASE, cached: CACHED_PHONE });
    assert.equal(await isOpen(), false, 'screen opened in Windows Electron app');
    console.log('✓ Windows app never shows the screen');

    // 7. No internet (offline fetch failure on fresh device, AND navigator.onLine === false even with cache)
    await visit({ bridge: { version: '4.2.1', tablet: false }, online: true, release: null });
    await wait(600);
    assert.equal(await isOpen(), false, 'screen opened when GitHub fetch failed');
    assert.equal(await ev(`localStorage.getItem('semestero_required_apk_ready')`), null, 'failed fetch must not cache positive');

    await visit({ bridge: { version: '4.2.1', tablet: false }, online: false, cached: CACHED_PHONE, release: null });
    assert.equal(await isOpen(), false, 'screen opened when navigator.onLine is false');
    console.log('✓ offline / unreachable GitHub opens the app normally');

    // 8. Release older than required or missing the right device asset
    await visit({ bridge: { version: '4.2.1', tablet: false }, release: OLD_RELEASE });
    await until(`window.__reqTest.releaseCalls > 0`, 'GitHub not checked');
    await wait(400);
    assert.equal(await isOpen(), false, 'screen opened for release older than 4.3.0');
    assert.equal(await ev(`localStorage.getItem('semestero_required_apk_ready')`), null);

    await visit({ bridge: { version: '4.2.1', tablet: false }, release: { tag_name: 'v4.3.0', assets: [{ name: 'Semestero-ME-Tablet-Clean.apk', state: 'uploaded' }] } });
    await until(`window.__reqTest.releaseCalls > 0`, 'GitHub not checked');
    await wait(400);
    assert.equal(await isOpen(), false, 'phone opened screen without Semestero-ME.apk');

    await visit({ bridge: { version: '4.2.1', tablet: true }, release: PHONE_RELEASE });
    await until(`window.__reqTest.releaseCalls > 0`, 'GitHub not checked');
    await wait(400);
    assert.equal(await isOpen(), false, 'tablet opened screen without Semestero-ME-Tablet-Clean.apk');
    console.log('✓ releases without the required version or right device APK do not block');

    // 9. First answer arriving while student is already using the app does not interrupt, shows next opening
    await visit({ bridge: { version: '4.2.1', tablet: false }, release: PHONE_RELEASE, deferRelease: true, suppressAuth: true, suppressWhatsNew: true });
    await ev(`window.pageWasTouched = true; window.__reqTest.resolveRelease();`);
    await until(`Boolean(localStorage.getItem('semestero_required_apk_ready'))`, 'positive answer was not cached during use');
    await wait(300);
    assert.equal(await isOpen(), false, 'screen interrupted an active student session');
    await visit({ bridge: { version: '4.2.1', tablet: false }, release: null, resetStorage: false });
    assert.equal(await isOpen(), true, 'screen did not open on the next opening after caching during use');
    console.log('✓ first answer during use does not interrupt and shows on next opening');

    // Coming back after a short time keeps "continue for now"; after half an hour it is a new opening
    const comeBack = minutes => ev(`(() => { const real = Date.now, set = v => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')); };
        set('hidden'); Date.now = () => real() + ${minutes} * 60000; set('visible'); Date.now = real; return window.RequiredInstall.isOpen(); })()`);
    await ev(`document.getElementById('btn-required-install-download').click(); document.getElementById('btn-required-install-continue').click()`);
    assert.equal(await comeBack(5), false, 'screen returned after a short break');
    assert.equal(await comeBack(31), true, 'screen did not return after a long break');
    console.log('✓ "continue for now" holds for a short break, and the screen returns after a long one');

    // An answer kept for an older required version is not enough: the early screen closes and the app opens
    await visit({ bridge: { version: '4.0.0', tablet: false }, release: null, cached: { ...CACHED_PHONE, requiredVersion: '4.1.0' } });
    assert.equal(await isOpen(), false, 'an answer for another version kept the screen open');
    await visit({ bridge: { version: '4.2.1', tablet: false }, release: null, cached: CACHED_PHONE });

    // 10. Version updated on return closes the screen automatically
    await ev(`window.__reqBridgeState.version = '4.3.0'; document.dispatchEvent(new Event('visibilitychange'));`);
    assert.equal(await isOpen(), false, 'screen did not close automatically when installed version became 4.3.0 on return');
    assert.equal(await ev(`Boolean(document.querySelector('.hud-container')?.inert)`), false, 'background stayed inert after auto-close');
    console.log('✓ screen closes automatically when returning after installing 4.3.0');

    // 11. Layout verification & screenshots: phone & tablet, light & dark, landscape, large text
    const layouts = [
        { name: 'phone_portrait_dark', vp: { width: 390, height: 844, mobile: true, scale: 2 }, a11y: { lightMode: false, largeText: false }, tablet: false },
        { name: 'phone_portrait_light', vp: { width: 390, height: 844, mobile: true, scale: 2 }, a11y: { lightMode: true, largeText: false }, tablet: false },
        { name: 'phone_landscape_dark', vp: { width: 844, height: 390, mobile: true, scale: 2 }, a11y: { lightMode: false, largeText: false }, tablet: false },
        { name: 'tablet_portrait_dark', vp: { width: 768, height: 1024, mobile: false, scale: 2 }, a11y: { lightMode: false, largeText: false }, tablet: true },
        { name: 'tablet_portrait_light', vp: { width: 768, height: 1024, mobile: false, scale: 2 }, a11y: { lightMode: true, largeText: false }, tablet: true },
        { name: 'tablet_landscape_dark', vp: { width: 1024, height: 768, mobile: false, scale: 2 }, a11y: { lightMode: false, largeText: false }, tablet: true },
        { name: 'phone_small_large_text_dark', vp: { width: 340, height: 600, mobile: true, scale: 2 }, a11y: { lightMode: false, largeText: true }, tablet: false },
        { name: 'phone_large_text_light', vp: { width: 390, height: 844, mobile: true, scale: 2 }, a11y: { lightMode: true, largeText: true }, tablet: false }
    ];
    for (const l of layouts) {
        await visit({
            bridge: { version: '4.2.1', tablet: l.tablet },
            cached: l.tablet ? CACHED_TABLET : CACHED_PHONE,
            release: BOTH_RELEASE,
            a11y: l.a11y
        }, l.vp);
        await wait(250);
        const box = await ev(`(() => {
            const s = document.getElementById('required-install-screen');
            const c = s.querySelector('.required-install-card');
            const b = document.getElementById('btn-required-install-download');
            const cr = c.getBoundingClientRect(), br = b.getBoundingClientRect();
            return {
                open: window.RequiredInstall.isOpen(),
                horizOverflow: s.scrollWidth > s.clientWidth + 1,
                cardW: Math.round(cr.width),
                btnH: Math.round(br.height),
                btnInside: br.left >= 0 && br.right <= innerWidth + 1 && br.top >= 0 && br.bottom <= innerHeight && document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2) === b,
                noEmoji: !/[\\u{1F300}-\\u{1FAFF}\\u{2600}-\\u{27BF}]/u.test(s.innerText),
                bg: getComputedStyle(s).backgroundColor,
                cardBg: getComputedStyle(c).backgroundColor
            };
        })()`);
        assert.equal(box.open, true, l.name + ' not open');
        assert.equal(box.horizOverflow, false, l.name + ' has horizontal overflow');
        assert(box.btnH >= 44 && box.btnInside, l.name + ' main button invalid: ' + JSON.stringify(box));
        assert.equal(box.noEmoji, true, l.name + ' contains emoji');
        await picture(l.name);
    }
    console.log('✓ phone & tablet, dark & light, portrait & landscape, and large text layouts all fit cleanly');

    await stop(0);
})().catch(e => {
    console.error('✗', e.message);
    stop(1);
});
