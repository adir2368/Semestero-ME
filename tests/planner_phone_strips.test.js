// Android phone degree planner & study tracker spacing:
// - Planner and study tracker start 6px from the top (not 36px) when is-capacitor + is-android-native are on <html>.
// - Bottom of .planner-main-container touches the bottom line (28px, on top of the 56px bottom menu: 666 at 750 high, 484 at 568 high) in all 3 views, open and folded.
// - Scrolled to the end, the last item is fully visible above the line and can be tapped.
// - With mobile-keyboard-open set, no empty strip stays at the bottom (8px).
// - With the green update banner (#mobile-apk-update-pill) showing, nothing overlaps.
// - Tablets (876x1220), iPhone top spacing, and other screens' bottom spacing stay unchanged.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }

let browser, closeBrowser = async () => {};
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-planner-strips-'));
const stop = async code => {
    try { await closeBrowser(); } catch {}
    await wait(800);
    if (browser) browser.kill();
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
    process.exit(code);
};

const student = fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8');
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 15; SM-S928B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const SHOTS_DIR = process.env.SHOTS || '';
const SAVE_BEFORE = process.env.BEFORE_SHOTS === '1';

if (SHOTS_DIR) fs.mkdirSync(SHOTS_DIR, { recursive: true });

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        if (file === '/sw.js') { s.writeHead(404); return s.end(); }
        fs.readFile(path.join(ROOT, file), (e, b) => {
            s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
            s.end(e ? '' : b);
        });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const site = `http://127.0.0.1:${server.address().port}`;
    const port = +process.env.TEST_PORT || 31500 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    let version;
    for (let i = 0; i < 60 && !version; i++) {
        await wait(300);
        try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {}
    }
    assert(version, 'Chrome DevTools did not start');
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise(r => ws.onopen = r);
    let id = 0;
    const pending = {};
    ws.onmessage = m => {
        const d = JSON.parse(m.data);
        if (d.id && pending[d.id]) {
            pending[d.id](d.result || { failed: d.error });
            delete pending[d.id];
        }
    };
    const command = (method, params = {}, sessionId) => new Promise(r => {
        pending[++id] = r;
        ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
    closeBrowser = () => Promise.race([command('Browser.close'), new Promise(r => setTimeout(r, 3000))]); // a browser that is already gone never answers

    async function openPage({ width, height, ua, capacitorPlatform = 'android', deviceScaleFactor = 2, touch = true }) {
        const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
        const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
        const send = (method, params = {}) => command(method, params, sessionId);
        const ev = async e => {
            const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
            if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r.failed || (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text));
            return r.result.value;
        };
        await send('Emulation.setDeviceMetricsOverride', { width, height, screenWidth: width, screenHeight: height, deviceScaleFactor, mobile: touch });
        await send('Emulation.setTouchEmulationEnabled', { enabled: touch });
        await send('Emulation.setUserAgentOverride', { userAgent: ua });
        await send('Page.enable');
        await send('Network.enable');
        await send('Network.setBypassServiceWorker', { bypass: true });
        await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*', '*technion-sap-info-fetcher*', '*raw.githubusercontent.com*', '*semestero.me*', '*idofangbentov*'] });

        if (capacitorPlatform) {
            await send('Page.addScriptToEvaluateOnNewDocument', {
                source: `window.Capacitor = { isNativePlatform: () => true, getPlatform: () => ${JSON.stringify(capacitorPlatform)}, Plugins: {} };`
            });
        }

        await send('Page.navigate', { url: site + '/blank' });
        for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
        await ev(`localStorage.clear(); sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(student)})`);
        await send('Page.navigate', { url: site + '/index.html' });

        let ready = false;
        for (let i = 0; i < 300 && !ready; i++) {
            await wait(200);
            ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof window.setActiveMainTab === 'function' && typeof gameState !== 'undefined' && Object.keys(gameState.courses || {}).length > 0`).catch(() => false);
        }
        assert(ready, 'The app did not start');
        await wait(1200);
        await ev(`document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'));`);

        const tapAt = async (x, y) => {
            await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
            await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await wait(350);
        };
        const tapEl = async selector => {
            const pt = await ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); if (!r.width || !r.height) return null; return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top, bottom: r.bottom }; })()`);
            assert(pt, 'Element not visible to tap: ' + selector);
            await tapAt(pt.x, pt.y);
            return pt;
        };
        const shot = async name => {
            if (!SHOTS_DIR) return;
            const res = await send('Page.captureScreenshot', { format: 'png' });
            fs.writeFileSync(path.join(SHOTS_DIR, name + '.png'), Buffer.from(res.data, 'base64'));
        };
        return { send, ev, tapAt, tapEl, shot, close: () => command('Target.closeTarget', { targetId }) };
    }

    // Helper: capture before-fix screenshots at 384x750 when BEFORE_SHOTS=1
    if (SAVE_BEFORE) {
        const app = await openPage({ width: 384, height: 750, ua: ANDROID_UA, capacitorPlatform: 'android' });
        await app.ev(`setActiveMainTab('planner')`);
        await wait(700);
        await app.shot('planner_384x750_before');
        await app.ev(`(() => { const m = document.querySelector('.planner-main-container'); m.scrollTo({ top: m.scrollHeight, behavior: 'instant' }); })()`);
        await wait(300);
        await app.shot('planner_384x750_end_before');
        await app.ev(`setActiveMainTab('study')`);
        await wait(700);
        await app.shot('study_384x750_before');
        await app.close();
    }

    const failures = [];
    const check = (cond, msg) => { if (!cond) failures.push(msg); };

    // 1. Android Capacitor phone tests at 384x750 and 320x568
    for (const [width, height] of [[384, 750], [320, 568]]) {
        const tag = `Android ${width}x${height}`;
        const app = await openPage({ width, height, ua: ANDROID_UA, capacitorPlatform: 'android' });

        // Confirm required classes on <html>
        const htmlClasses = await app.ev(`({ cap: document.documentElement.classList.contains('is-capacitor'), android: document.documentElement.classList.contains('is-android-native') })`);
        assert(htmlClasses.cap && htmlClasses.android, `${tag}: expected is-capacitor and is-android-native on <html>, got ${JSON.stringify(htmlClasses)}`);

        // Planner top 6px
        await app.ev(`setActiveMainTab('planner')`);
        await wait(700);
        const plannerTop = await app.ev(`(() => {
            const ws = document.getElementById('planner-workspace');
            const w = document.querySelector('.planner-wrapper');
            return { padTop: getComputedStyle(ws).paddingTop, wrapperTop: Math.round(w.getBoundingClientRect().top) };
        })()`);
        check(plannerTop.padTop === '6px', `${tag}: planner paddingTop is ${plannerTop.padTop} (expected 6px)`);
        check(plannerTop.wrapperTop === 6, `${tag}: .planner-wrapper top is ${plannerTop.wrapperTop} (expected 6)`);
        if (width === 384) await app.shot('planner_384x750_after');

        // Study tracking top 6px
        await app.ev(`setActiveMainTab('study')`);
        await wait(700);
        const studyTop = await app.ev(`(() => {
            const ws = document.getElementById('study-workspace');
            const c = document.getElementById('v331-study-container');
            return { padTop: getComputedStyle(ws).paddingTop, containerTop: Math.round(c.getBoundingClientRect().top) };
        })()`);
        check(studyTop.padTop === '6px', `${tag}: study paddingTop is ${studyTop.padTop} (expected 6px)`);
        check(studyTop.containerTop === 6, `${tag}: #v331-study-container top is ${studyTop.containerTop} (expected 6)`);
        if (width === 384) await app.shot('study_384x750_after');

        // Back to planner: check all 3 views x header open/folded
        await app.ev(`setActiveMainTab('planner')`);
        await wait(600);
        await app.ev(`if (document.getElementById('planner-header-banner').classList.contains('collapsed')) window.togglePlannerHeaderCollapse();`);
        await wait(250);

        const expectedMenuTop = height - 56 - 28; // the bottom line (credit, version) is on top of the menu
        for (const folded of [false, true]) {
            if (folded) {
                await app.ev(`if (!document.getElementById('planner-header-banner').classList.contains('collapsed')) window.togglePlannerHeaderCollapse();`);
                await wait(300);
            }
            const isCollapsed = await app.ev(`document.getElementById('planner-header-banner').classList.contains('collapsed')`);
            check(isCollapsed === folded, `${tag}: header collapsed=${isCollapsed}, expected ${folded}`);

            for (const view of ['both', 'board', 'catalog']) {
                await app.ev(`document.getElementById('btn-planner-view-${view}').click()`);
                await wait(250);
                const m = await app.ev(`(() => {
                    const wrapper = document.querySelector('.planner-wrapper');
                    const main = document.querySelector('.planner-main-container');
                    const side = document.querySelector('.planner-sidebar');
                    const menu = document.querySelector('.app-global-footer');
                    const mr = main.getBoundingClientRect();
                    const nr = menu.getBoundingClientRect();
                    return {
                        view: wrapper.getAttribute('data-mobile-view'),
                        mainBottom: mr.bottom,
                        menuTop: nr.top,
                        mainPadBottom: getComputedStyle(main).paddingBottom,
                        sidePadBottom: getComputedStyle(side).paddingBottom
                    };
                })()`);
                const ctx = `${tag} [${folded ? 'folded' : 'open'}/${view}]`;
                check(m.view === view, `${ctx}: data-mobile-view=${m.view}`);
                check(Math.round(m.menuTop) === expectedMenuTop, `${ctx}: menuTop=${m.menuTop} (expected ${expectedMenuTop})`);
                check(Math.abs(m.mainBottom - m.menuTop) <= 0.5, `${ctx}: mainBottom=${m.mainBottom} does not touch menuTop=${m.menuTop}`);
                check(m.mainPadBottom === '12px', `${ctx}: .planner-main-container paddingBottom=${m.mainPadBottom} (expected 12px)`);
                check(m.sidePadBottom === '12px', `${ctx}: .planner-sidebar paddingBottom=${m.sidePadBottom} (expected 12px)`);
            }
        }

        // Open header again for interactive scroll/tap tests
        await app.ev(`if (document.getElementById('planner-header-banner').classList.contains('collapsed')) window.togglePlannerHeaderCollapse();`);
        await wait(250);

        // Scrolled to end: both and catalog views
        for (const view of ['both', 'catalog']) {
            await app.ev(`document.getElementById('btn-planner-view-${view}').click();`);
            await wait(250);
            // Reset catalog filter to ALL
            await app.ev(`document.querySelector('#planner-elective-filters .filter-pill[data-category="ALL"]').click();`);
            await wait(250);
            await app.ev(`(() => { const m = document.querySelector('.planner-main-container'); m.scrollTo({ top: m.scrollHeight, behavior: 'instant' }); })()`);
            await wait(250);
            if (width === 384 && view === 'both') await app.shot('planner_384x750_end_after');

            const loadMoreCheck = await app.ev(`(() => {
                const btn = document.getElementById('btn-catalog-load-more');
                const main = document.querySelector('.planner-main-container').getBoundingClientRect();
                const menu = document.querySelector('.app-global-footer').getBoundingClientRect();
                const count = document.querySelectorAll('#planner-available-electives-list .planner-pool-item').length;
                if (!btn) return { exists: false, count };
                const r = btn.getBoundingClientRect();
                const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                return { exists: true, count, top: r.top, bottom: r.bottom, mainTop: main.top, menuTop: menu.top, hitOk: !!hit && btn.contains(hit), x: r.left + r.width / 2, y: r.top + r.height / 2 };
            })()`);
            if (loadMoreCheck.exists) {
                const ctx = `${tag} [scroll-end/${view}/load-more]`;
                check(loadMoreCheck.top >= loadMoreCheck.mainTop - 0.5 && loadMoreCheck.bottom <= loadMoreCheck.menuTop + 0.5, `${ctx}: not fully visible (${loadMoreCheck.top}..${loadMoreCheck.bottom} vs ${loadMoreCheck.mainTop}..${loadMoreCheck.menuTop})`);
                check(loadMoreCheck.hitOk, `${ctx}: covered by another element`);
                await app.tapAt(loadMoreCheck.x, loadMoreCheck.y);
                await wait(350);
                const newCount = await app.ev(`document.querySelectorAll('#planner-available-electives-list .planner-pool-item').length`);
                check(newCount > loadMoreCheck.count, `${ctx}: tap did not load more (${loadMoreCheck.count} -> ${newCount})`);
            }

            // Filter to SPORTS (no load-more button) and verify final .planner-pool-item + .btn-add-to-plan
            await app.ev(`document.querySelector('#planner-elective-filters .filter-pill[data-category="SPORTS"]').click();`);
            await wait(300);
            if (height < 600) {
                // On 320x568 the unfolded 3.5.28 header leaves only ~146px for the list, less than the item plus legacy pool bottom padding; fold header so the full item fits when scrolled to end.
                await app.ev(`if (!document.getElementById('planner-header-banner').classList.contains('collapsed')) window.togglePlannerHeaderCollapse();`);
                await wait(250);
            }
            await app.ev(`(() => { const m = document.querySelector('.planner-main-container'); m.scrollTo({ top: m.scrollHeight, behavior: 'instant' }); })()`);
            await wait(250);
            const lastItem = await app.ev(`(() => {
                const items = [...document.querySelectorAll('#planner-available-electives-list .planner-pool-item')];
                if (!items.length) return null;
                const last = items[items.length - 1];
                const btn = last.querySelector('.btn-add-to-plan');
                const main = document.querySelector('.planner-main-container').getBoundingClientRect();
                const menu = document.querySelector('.app-global-footer').getBoundingClientRect();
                const lr = last.getBoundingClientRect();
                const br = btn ? btn.getBoundingClientRect() : null;
                const hit = br ? document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2) : null;
                return {
                    itemTop: lr.top, itemBottom: lr.bottom, mainTop: main.top, menuTop: menu.top,
                    hasBtn: !!btn, hitOk: !!(btn && hit && btn.contains(hit)),
                    btnTop: br ? br.top : null, btnBottom: br ? br.bottom : null,
                    hitTag: hit ? (hit.tagName + '#' + hit.id + '.' + (typeof hit.className === 'string' ? hit.className : '')) : 'null',
                    bx: br ? br.left + br.width / 2 : 0, by: br ? br.top + br.height / 2 : 0
                };
            })()`);
            const ctx = `${tag} [scroll-end/${view}/SPORTS-last]`;
            check(!!lastItem, `${ctx}: no SPORTS items found`);
            if (lastItem) {
                check(lastItem.itemTop >= lastItem.mainTop - 0.5 && lastItem.itemBottom <= lastItem.menuTop + 0.5, `${ctx}: last item not fully visible above menu (${lastItem.itemTop}..${lastItem.itemBottom} vs ${lastItem.mainTop}..${lastItem.menuTop})`);
                check(lastItem.hitOk, `${ctx}: .btn-add-to-plan is covered (hit=${lastItem.hitTag}, btn=${lastItem.btnTop}..${lastItem.btnBottom}, mainTop=${lastItem.mainTop}, menuTop=${lastItem.menuTop})`);
                if (lastItem.hitOk) {
                    await app.tapAt(lastItem.bx, lastItem.by);
                    await wait(300);
                    const modalOpen = await app.ev(`!!document.querySelector('#planner-sem-picker-modal.active')`);
                    check(modalOpen, `${ctx}: tapping .btn-add-to-plan did not open #planner-sem-picker-modal`);
                    if (modalOpen) {
                        await app.ev(`document.getElementById('planner-sem-picker-modal')?.remove();`);
                        await wait(200);
                    }
                }
            }
            if (height < 600) {
                await app.ev(`if (document.getElementById('planner-header-banner').classList.contains('collapsed')) window.togglePlannerHeaderCollapse();`);
                await wait(200);
            }
            await app.ev(`document.querySelector('#planner-elective-filters .filter-pill[data-category="ALL"]').click();`);
            await wait(200);
        }

        // Scrolled to end: board view
        if (height < 600) {
            await app.ev(`if (!document.getElementById('planner-header-banner').classList.contains('collapsed')) window.togglePlannerHeaderCollapse();`);
            await wait(250);
        }
        await app.ev(`document.getElementById('btn-planner-view-board').click();`);
        await wait(250);
        const boardCard = await app.ev(`(async () => {
            const main = document.querySelector('.planner-main-container');
            main.scrollTo({ top: main.scrollHeight, behavior: 'instant' });
            const list = [...document.querySelectorAll('.planner-course-list')].find(l => l.querySelector('.btn-card-move'));
            if (!list) return null;
            list.scrollTo({ top: list.scrollHeight, behavior: 'instant' });
            await new Promise(r => setTimeout(r, 80));
            const cards = [...list.querySelectorAll('.planner-course-card')].filter(c => c.querySelector('.btn-card-move'));
            const card = cards[cards.length - 1];
            card.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' });
            main.scrollTo({ top: main.scrollHeight, behavior: 'instant' });
            list.scrollTo({ top: list.scrollHeight, behavior: 'instant' });
            await new Promise(r => setTimeout(r, 80));
            const cr = card.getBoundingClientRect();
            const btn = card.querySelector('.btn-card-move');
            const br = btn ? btn.getBoundingClientRect() : null;
            const mainRect = main.getBoundingClientRect();
            const menuRect = document.querySelector('.app-global-footer').getBoundingClientRect();
            const cardHit = document.elementFromPoint(cr.left + cr.width / 2, cr.top + cr.height / 2);
            const btnHit = br ? document.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2) : null;
            return {
                cardTop: cr.top, cardBottom: cr.bottom, mainTop: mainRect.top, menuTop: menuRect.top,
                cardHitOk: !!cardHit && card.contains(cardHit),
                btnHitOk: !!(btn && btnHit && btn.contains(btnHit)),
                btnTop: br ? br.top : null, btnBottom: br ? br.bottom : null,
                btnHitTag: btnHit ? (btnHit.tagName + '#' + btnHit.id + '.' + (typeof btnHit.className === 'string' ? btnHit.className : '')) : 'null',
                bx: br ? br.left + br.width / 2 : 0, by: br ? br.top + br.height / 2 : 0
            };
        })()`);
        const bctx = `${tag} [scroll-end/board]`;
        check(!!boardCard, `${bctx}: no course card found`);
        if (boardCard) {
            check(boardCard.cardTop >= boardCard.mainTop - 0.5 && boardCard.cardBottom <= boardCard.menuTop + 0.5, `${bctx}: last card not fully visible (${boardCard.cardTop}..${boardCard.cardBottom} vs ${boardCard.mainTop}..${boardCard.menuTop})`);
            check(boardCard.cardHitOk, `${bctx}: last card is covered`);
            check(boardCard.btnHitOk, `${bctx}: .btn-card-move is covered (hit=${boardCard.btnHitTag}, btn=${boardCard.btnTop}..${boardCard.btnBottom}, card=${boardCard.cardTop}..${boardCard.cardBottom}, mainTop=${boardCard.mainTop}, menuTop=${boardCard.menuTop})`);
            if (boardCard.btnHitOk) {
                await app.tapAt(boardCard.bx, boardCard.by);
                await wait(300);
                const sheetOpen = await app.ev(`!!document.querySelector('.planner-action-sheet-overlay.active')`);
                check(sheetOpen, `${bctx}: tapping .btn-card-move did not open action sheet`);
                if (sheetOpen) {
                    await app.ev(`document.getElementById('sheet-btn-cancel')?.click();`);
                    await wait(200);
                }
            }
        }

        // Back to both view for keyboard & banner checks
        if (height < 600) {
            await app.ev(`if (document.getElementById('planner-header-banner').classList.contains('collapsed')) window.togglePlannerHeaderCollapse();`);
            await wait(200);
        }
        await app.ev(`document.getElementById('btn-planner-view-both').click(); document.querySelector('.planner-main-container').scrollTo({ top: 0, behavior: 'instant' });`);
        await wait(250);

        // Keyboard open check (both html and body classes; fold header on 320px so the open 3.5.28 header doesn't exceed the 380px viewport)
        if (width < 360) {
            await app.ev(`if (!document.getElementById('planner-header-banner').classList.contains('collapsed')) window.togglePlannerHeaderCollapse();`);
            await wait(250);
        }
        await app.send('Emulation.setDeviceMetricsOverride', { width, height: 380, screenWidth: width, screenHeight: height, deviceScaleFactor: 2, mobile: true });
        for (const target of ['documentElement', 'body']) {
            await app.ev(`document.${target}.classList.add('mobile-keyboard-open');`);
            await wait(250);
            const kb = await app.ev(`(() => {
                const ws = document.getElementById('planner-workspace');
                const main = document.querySelector('.planner-main-container');
                const menu = document.querySelector('.nav-tabs-left');
                return {
                    menuDisplay: getComputedStyle(menu).display,
                    wsPadBottom: getComputedStyle(ws).paddingBottom,
                    gap: Math.round(innerHeight - main.getBoundingClientRect().bottom)
                };
            })()`);
            const kctx = `${tag} [keyboard/${target}]`;
            check(kb.menuDisplay === 'none', `${kctx}: menu display=${kb.menuDisplay} (expected none)`);
            check(kb.wsPadBottom === '8px', `${kctx}: #planner-workspace paddingBottom=${kb.wsPadBottom} (expected 8px)`);
            check(kb.gap === 8, `${kctx}: bottom gap=${kb.gap} (expected 8)`);
            if (width === 384 && target === 'documentElement') await app.shot('planner_384_keyboard_after');
            await app.ev(`document.${target}.classList.remove('mobile-keyboard-open');`);
            await wait(150);
        }
        await app.send('Emulation.setDeviceMetricsOverride', { width, height, screenWidth: width, screenHeight: height, deviceScaleFactor: 2, mobile: true });
        await app.ev(`if (document.getElementById('planner-header-banner').classList.contains('collapsed')) window.togglePlannerHeaderCollapse();`);
        await wait(250);

        // Green update banner check on planner and study
        await app.ev(`window.VersionWindow.offerNew('99.0.0', window.APP_VERSION);`);
        await wait(300);
        const bannerPlanner = await app.ev(`(() => {
            const b = document.getElementById('mobile-apk-update-pill');
            if (!b) return null;
            const br = b.getBoundingClientRect();
            const wr = document.querySelector('.planner-wrapper').getBoundingClientRect();
            const mr = document.querySelector('.planner-main-container').getBoundingClientRect();
            const nr = document.querySelector('.app-global-footer').getBoundingClientRect();
            const btns = ['#mobile-update-details', '#mobile-update-now', '.update-banner-close'].every(sel => {
                const el = b.querySelector(sel);
                if (!el) return false;
                const r = el.getBoundingClientRect();
                const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
                return !!hit && el.contains(hit);
            });
            return { top: br.top, height: br.height, bottom: br.bottom, wrapperTop: wr.top, mainBottom: mr.bottom, menuTop: nr.top, btns };
        })()`);
        const pctx = `${tag} [banner/planner]`;
        check(!!bannerPlanner, `${pctx}: banner not shown`);
        if (bannerPlanner) {
            check(bannerPlanner.top === 0 && bannerPlanner.height > 40, `${pctx}: invalid banner rect ${JSON.stringify(bannerPlanner)}`);
            check(bannerPlanner.btns, `${pctx}: banner buttons covered`);
            check(bannerPlanner.wrapperTop >= bannerPlanner.bottom - 0.5, `${pctx}: planner overlaps banner (${bannerPlanner.wrapperTop} < ${bannerPlanner.bottom})`);
            check(Math.abs(bannerPlanner.mainBottom - bannerPlanner.menuTop) <= 0.5, `${pctx}: mainBottom=${bannerPlanner.mainBottom} vs menuTop=${bannerPlanner.menuTop}`);
        }
        if (width === 384) await app.shot('planner_384x750_banner_after');

        await app.ev(`setActiveMainTab('study')`);
        await wait(500);
        const bannerStudy = await app.ev(`(() => {
            const b = document.getElementById('mobile-apk-update-pill');
            if (!b) return null;
            const br = b.getBoundingClientRect();
            const sr = document.getElementById('v331-study-container').getBoundingClientRect();
            const ws = document.getElementById('study-workspace').getBoundingClientRect();
            return { top: br.top, height: br.height, bottom: br.bottom, studyTop: sr.top, wsBottom: ws.bottom, ih: innerHeight };
        })()`);
        const sctx = `${tag} [banner/study]`;
        check(!!bannerStudy, `${sctx}: banner not shown`);
        if (bannerStudy) {
            check(bannerStudy.studyTop >= bannerStudy.bottom - 0.5, `${sctx}: study overlaps banner (${bannerStudy.studyTop} < ${bannerStudy.bottom})`);
            check(bannerStudy.wsBottom <= bannerStudy.ih + 0.5, `${sctx}: study bottom past viewport`);
        }
        await app.ev(`window.VersionWindow.hideBanner();`);
        await wait(150);

        // Other screens' bottom spacing stays unchanged (82px)
        if (width === 384) {
            const others = await app.ev(`['notion-tasks-workspace', 'timetable-workspace', 'settings-workspace'].map(id => [id, getComputedStyle(document.getElementById(id)).paddingBottom])`);
            for (const [id, pb] of others) {
                check(pb === '82px', `${tag}: #${id} paddingBottom changed to ${pb} (expected 82px)`);
            }
        }

        await app.close();
    }

    // 2. Tablet 876x1220 unchanged (Android UA + is-capacitor + is-android-native)
    {
        const app = await openPage({ width: 876, height: 1220, ua: ANDROID_UA, capacitorPlatform: 'android', deviceScaleFactor: 1, touch: true });
        await app.ev(`setActiveMainTab('planner')`);
        await wait(700);
        const t = await app.ev(`(() => {
            const ws = document.getElementById('planner-workspace');
            const board = document.querySelector('.planner-board-area').getBoundingClientRect();
            const side = document.querySelector('.planner-sidebar').getBoundingClientRect();
            return {
                padTop: getComputedStyle(ws).paddingTop,
                padBottom: getComputedStyle(ws).paddingBottom,
                under: side.top >= board.bottom && side.right > board.left + 1,
                bottomRatio: board.bottom / innerHeight
            };
        })()`);
        // Unchanged from v3.5.28: html.is-mobile-device .hud-workspace sets padding: 4px 4px 86px 4px
        check(t.padTop === '4px', `Tablet 876x1220: #planner-workspace paddingTop=${t.padTop} (expected 4px)`);
        check(t.padBottom === '86px', `Tablet 876x1220: #planner-workspace paddingBottom=${t.padBottom} (expected 86px)`);
        check(t.under, `Tablet 876x1220: rules are not under semesters`);
        check(Math.abs(t.bottomRatio - 2 / 3) < 0.01, `Tablet 876x1220: board ends at ${Math.round(t.bottomRatio * 100)}% (expected ~67%)`);
        await app.close();
    }

    // 3. iPhone top spacing unchanged (390x844, is-iphone, with and without is-capacitor)
    {
        const app = await openPage({ width: 390, height: 844, ua: IPHONE_UA, capacitorPlatform: 'ios', deviceScaleFactor: 2, touch: true });
        await app.ev(`setActiveMainTab('planner')`);
        await wait(500);
        const ip = await app.ev(`(() => {
            const html = document.documentElement;
            const ws = document.getElementById('planner-workspace');
            const withCap = getComputedStyle(ws).paddingTop;
            html.classList.remove('is-capacitor');
            const withoutCap = getComputedStyle(ws).paddingTop;
            return { isIphone: html.classList.contains('is-iphone'), isAndroid: html.classList.contains('is-android-native'), withCap, withoutCap };
        })()`);
        check(ip.isIphone && !ip.isAndroid, `iPhone 390x844: unexpected html classes ${JSON.stringify(ip)}`);
        check(ip.withCap === '36px', `iPhone 390x844 (capacitor): paddingTop=${ip.withCap} (expected 36px)`);
        check(ip.withoutCap === '44px', `iPhone 390x844 (safari): paddingTop=${ip.withoutCap} (expected 44px)`);
        await app.close();
    }

    if (failures.length) {
        console.error('✗ Planner phone strips test FAILED (' + failures.length + ' checks):\n - ' + failures.join('\n - '));
        await stop(1);
    }
    console.log('Planner phone strips test passed');
    await stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
