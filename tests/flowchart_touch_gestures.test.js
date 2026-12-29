// Course Map touch gestures on phone & tablet (single tap = prereqs, tap empty = clear,
// double tap = course details, long press = drag to another semester) plus desktop mouse regression check.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const wait = ms => new Promise(r => setTimeout(r, ms));
const NOW = require('../package.json').version;
const chrome = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome'
].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }

const TYPES = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.webp': 'image/webp'
};

const SETUP = `
    sessionStorage.setItem('ast_auth_prompt_dismissed', 'true');
    localStorage.setItem('ast_onboarding_shown', 'true');
    localStorage.setItem('ast_whats_new_seen', '99.0.0');
    window.__fcTouchTestInit = true;
`;

const BASE_PORT = (+process.env.TEST_PORT || (14600 + (process.pid % 200)));

async function withPage(site, port, opts, fn) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-fctouch-'));
    const browser = spawn(chrome, [
        '--headless=new',
        '--remote-debugging-port=' + port,
        '--user-data-dir=' + profile,
        '--no-first-run',
        `--window-size=${opts.width},${opts.height}`,
        '--proxy-server=127.0.0.1:9',
        '--proxy-bypass-list=127.0.0.1',
        'about:blank'
    ], { stdio: 'ignore' });

    const cleanup = async () => {
        try { browser.kill(); } catch {}
        await wait(400);
        try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 }); } catch {}
    };

    try {
        let page;
        for (let i = 0; i < 60 && !page; i++) {
            await wait(250);
            try {
                const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
                page = list.find(x => x.type === 'page');
            } catch {}
        }
        assert.ok(page, `Chrome page did not start on port ${port}`);

        const ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise(r => ws.onopen = r);
        let id = 0;
        const pending = {};
        ws.onmessage = m => {
            const d = JSON.parse(m.data);
            if (d.id && pending[d.id]) pending[d.id](d.result || d.error);
        };
        const send = (method, params = {}) => new Promise(r => {
            pending[++id] = r;
            ws.send(JSON.stringify({ id, method, params }));
        });
        const ev = async e => {
            const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
            if (r.exceptionDetails) throw new Error(e + ': ' + JSON.stringify(r.exceptionDetails.exception));
            return r.result && r.result.value;
        };
        const until = async (e, what, tries = 80) => {
            for (let i = 0; i < tries; i++) {
                if (await ev(e).catch(() => false)) return;
                await wait(200);
            }
            throw new Error(what);
        };

        await send('Page.enable');
        await send('Emulation.setDeviceMetricsOverride', {
            width: opts.width,
            height: opts.height,
            deviceScaleFactor: 1,
            mobile: Boolean(opts.mobile)
        });
        if (opts.touch) {
            await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
            await send('Emulation.setEmitTouchEventsForMouse', { enabled: false });
        } else {
            await send('Emulation.setTouchEmulationEnabled', { enabled: false });
        }
        await send('Page.addScriptToEvaluateOnNewDocument', { source: SETUP });
        await send('Page.navigate', { url: `${site}/index.html?qa_flowchart_touch=${port}` });
        await until(
            `document.readyState === 'complete' && window.APP_VERSION === '${NOW}' && typeof window.switchTab === 'function' && typeof window.renderFlowchartTree === 'function' && window.DegreePlanner && typeof window.DegreePlanner.checkCourseMove === 'function'`,
            'the app did not start', 300
        );

        await ev(`switchTab('curriculum');`);
        await until(
            `(() => { const vp = document.getElementById('flowchart-viewport'); const nodes = document.querySelectorAll('.fc-node-group').length; const bands = document.querySelectorAll('.fc-semester-band[data-sem]').length; return vp && vp.offsetHeight > 0 && nodes >= 5 && bands >= 4 && window.flowchartInitialZoomDone === true; })()`,
            'course map flowchart did not render'
        );
        // Ensure initial zoom/center timer and modals settle before measuring node bounds
        await ev(`document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'));`);
        await wait(500);

        // Down and up go out together: waiting in between turned the tap into a long press (420 ms) on a busy computer
        const touchTap = async (x, y) => {
            send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
            await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await wait(200);
        };

        const touchLongDrag = async (fromX, fromY, toX, toY, expectGhost) => {
            await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fromX, y: fromY, id: 1 }] });
            await wait(540);
            const hasGhost = await ev(`Boolean(document.getElementById('fc-touch-drag-ghost'))`);
            assert.equal(hasGhost, expectGhost, expectGhost ? 'expected drag ghost after long press' : 'drag ghost must not appear for completed course');
            const steps = 5;
            for (let i = 1; i <= steps; i++) {
                const x = fromX + ((toX - fromX) * i) / steps;
                const y = fromY + ((toY - fromY) * i) / steps;
                await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y, id: 1 }] });
                await wait(45);
            }
            await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await wait(260);
        };

        const scrollAndGetNodeCenter = async (code) => {
            let last = null, p = null;
            for (let i = 0; i < 40; i++) {
                p = await ev(`(() => {
                    const ng = document.querySelector('.fc-node-group[data-code="${code}"]');
                    if (!ng) return null;
                    ng.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
                    const r = ng.getBoundingClientRect();
                    const x = r.left + r.width / 2;
                    const y = r.top + r.height / 2;
                    const hit = document.elementFromPoint(x, y);
                    return { x, y, w: r.width, h: r.height, ok: Boolean(hit && (hit === ng || ng.contains(hit))) };
                })()`);
                if (p && p.ok && last && Math.abs(p.x - last.x) < 1 && Math.abs(p.y - last.y) < 1 && Math.abs(p.w - last.w) < 1) {
                    return p;
                }
                last = p;
                await wait(150);
            }
            assert.ok(p && p.ok, `course node ${code} is not tappable at ${JSON.stringify(p)}`);
            return p;
        };

        const findEmptyCanvasPoint = async () => {
            const p = await ev(`(() => {
                const wrap = document.getElementById('flowchart-scroll-wrapper');
                const wr = wrap.getBoundingClientRect();
                for (let ry = 0.08; ry <= 0.92; ry += 0.08) {
                    for (let rx = 0.08; rx <= 0.92; rx += 0.08) {
                        const x = wr.left + wr.width * rx;
                        const y = wr.top + wr.height * ry;
                        const el = document.elementFromPoint(x, y);
                        if (el && wrap.contains(el) && !el.closest('.fc-node-group') && !el.closest('.fc-sem-add-btn') && !el.closest('button')) {
                            return { x, y };
                        }
                    }
                }
                return null;
            })()`);
            assert.ok(p, 'could not find empty canvas tap point inside flowchart-scroll-wrapper');
            return p;
        };

        const findTestCandidate = async () => {
            const cand = await ev(`(() => {
                const bands = [...document.querySelectorAll('.fc-semester-band[data-sem]')].map(b => parseFloat(b.getAttribute('data-sem'))).filter(n => !isNaN(n));
                const nodes = [...document.querySelectorAll('.fc-node-group[data-code]')];
                for (const ng of nodes) {
                    const code = ng.getAttribute('data-code');
                    const c = gameState.courses && gameState.courses[code];
                    if (!c) continue;
                    const done = c.status === 'mastered' || c.isExempt === true || (c.grade !== undefined && c.grade !== null && c.grade !== '' && Number(c.grade) >= 55);
                    if (done) continue;
                    if (!Array.isArray(c.prerequisites) || c.prerequisites.length === 0) continue;
                    const srcSem = Number(c.semester) === 9 ? 2.5 : (Number(c.semester) || 1);
                    const sorted = [...bands].filter(s => s !== srcSem).sort((a, b) => Math.abs(a - srcSem) - Math.abs(b - srcSem));
                    const validSem = sorted.find(s => DegreePlanner.checkCourseMove(code, s).valid);
                    const invalidSem = sorted.find(s => !DegreePlanner.checkCourseMove(code, s).valid);
                    if (validSem !== undefined && invalidSem !== undefined) {
                        return { code, srcSem, validSem, invalidSem };
                    }
                }
                return null;
            })()`);
            assert.ok(cand, 'could not find a non-completed course with prereqs + valid & invalid target semesters');
            return cand;
        };

        const alignNodeAndBand = async (code, targetSem) => {
            const coords = await ev(`(() => {
                const wrap = document.getElementById('flowchart-scroll-wrapper');
                const ng = document.querySelector('.fc-node-group[data-code="${code}"]');
                const band = document.querySelector('.fc-semester-band[data-sem="${targetSem}"]');
                if (!wrap || !ng || !band) return null;
                ng.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
                const nr = ng.getBoundingClientRect();
                const br = band.getBoundingClientRect();
                const wr = wrap.getBoundingClientRect();
                const midY = (nr.top + nr.bottom + br.top + br.bottom) / 4;
                const wrapCenterY = (wr.top + wr.bottom) / 2;
                wrap.scrollTop += (midY - wrapCenterY);
                const nr2 = ng.getBoundingClientRect();
                const br2 = band.getBoundingClientRect();
                const hit = document.elementFromPoint(nr2.left + nr2.width / 2, nr2.top + nr2.height / 2);
                const toY = br2.top + br2.height / 2;
                return {
                    fromX: nr2.left + nr2.width / 2,
                    fromY: nr2.top + nr2.height / 2,
                    toX: Math.min(Math.max(nr2.left + nr2.width / 2, wr.left + 20), wr.right - 20),
                    toY,
                    nodeVisible: Boolean(hit && (hit === ng || ng.contains(hit))),
                    bandVisible: toY >= wr.top + 4 && toY <= wr.bottom - 4,
                    wrapH: wr.height,
                    nodeTop: nr2.top,
                    bandTop: br2.top,
                    bandBottom: br2.bottom
                };
            })()`);
            assert.ok(coords && coords.nodeVisible && coords.bandVisible, `cannot fit node ${code} and band ${targetSem} together: ${JSON.stringify(coords)}`);
            return coords;
        };

        await fn({ send, ev, until, touchTap, touchLongDrag, scrollAndGetNodeCenter, findEmptyCanvasPoint, findTestCandidate, alignNodeAndBand });
        try { ws.close(); } catch {}
    } finally {
        await cleanup();
    }
}

async function runTouchProfile(site, port, label, opts, fullDragChecks) {
    await withPage(site, port, { ...opts, touch: true, mobile: true }, async ({ send, ev, until, touchTap, touchLongDrag, scrollAndGetNodeCenter, findEmptyCanvasPoint, findTestCandidate, alignNodeAndBand }) => {
        const cand = await findTestCandidate();
        if (fullDragChecks) {
            // Ensure fit-width mode so adjacent semester rows are comfortably visible together for dragging
            await ev(`if (typeof fitFlowchartToWidth === 'function') fitFlowchartToWidth();`);
            await ev(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
            await wait(250);
        }

        // 1. Single tap pins prerequisites & dependents highlight, does NOT open course modal
        const p1 = await scrollAndGetNodeCenter(cand.code);
        await touchTap(p1.x, p1.y);
        const afterTap1 = await ev(`(() => ({
            hasHighlight: document.getElementById('flowchart-svg').classList.contains('has-highlight'),
            pinned: window._pinnedFlowchartCode,
            targetHighlighted: Boolean(document.querySelector('.fc-node-group[data-code="${cand.code}"].highlighted-target')),
            modalOpen: document.getElementById('course-modal').classList.contains('active')
        }))()`);
        assert.deepEqual(afterTap1, {
            hasHighlight: true,
            pinned: cand.code,
            targetHighlighted: true,
            modalOpen: false
        }, `${label}: single tap failed (${JSON.stringify(afterTap1)})`);

        // 1b. Redraw keeps pinned highlight; missing pinned code clears pin & highlight
        await ev(`renderFlowchartTree();`);
        await wait(100);
        const afterRedraw = await ev(`(() => ({
            hasHighlight: document.getElementById('flowchart-svg').classList.contains('has-highlight'),
            pinned: window._pinnedFlowchartCode,
            targetHighlighted: Boolean(document.querySelector('.fc-node-group[data-code="${cand.code}"].highlighted-target'))
        }))()`);
        assert.deepEqual(afterRedraw, {
            hasHighlight: true,
            pinned: cand.code,
            targetHighlighted: true
        }, `${label}: redraw lost pinned highlight (${JSON.stringify(afterRedraw)})`);

        // 1c. The whole chain is lit in both directions, with one color and one number for each step
        await ev(`highlightFlowchartPath('034054')`);
        await wait(400); // the card colors fade in
        const chain = await ev(`(() => {
            const info = code => {
                const ng = document.querySelector('.fc-node-group[data-code="' + code + '"]');
                const badge = ng.querySelectorAll('.fc-step-badge text');
                return [badge.length === 1 ? badge[0].textContent : badge.length, getComputedStyle(ng.querySelector('.fc-node-rect')).stroke];
            };
            const chain = {};
            for (const code of ['104041', '034028', '034053', '034054', '034371', '034379', '034380', '114051']) chain[code] = info(code);
            const line = document.querySelector('.fc-beam[data-from="034379"][data-to="034380"]');
            chain.line = line && line.classList.contains('highlighted') && line.style.getPropertyValue('--fc-step-color');
            return chain;
        })()`);
        const steps = codes => codes.map(code => chain[code][0]);
        assert.deepEqual(steps(['104041', '034028', '034053', '034054', '034371', '034379', '034380', '114051']), ['3', '2', '1', 0, '1', '2', '3', 0], `${label}: wrong step numbers (${JSON.stringify(chain)})`);
        assert.equal(new Set(['104041', '034028', '034053', '034054', '034371', '034379', '034380'].map(code => chain[code][1])).size, 7, `${label}: two steps share a color (${JSON.stringify(chain)})`);
        assert.equal(chain.line, '#fb923c', `${label}: the line to the third step ahead has the wrong color`);

        await ev(`window._pinnedFlowchartCode = 'NO_SUCH_COURSE_999'; renderFlowchartTree();`);
        await wait(100);
        const afterMissingRedraw = await ev(`(() => ({
            hasHighlight: document.getElementById('flowchart-svg').classList.contains('has-highlight'),
            pinned: window._pinnedFlowchartCode || null
        }))()`);
        assert.deepEqual(afterMissingRedraw, {
            hasHighlight: false,
            pinned: null
        }, `${label}: redraw did not clear missing pinned course`);

        // Re-pin for step 2
        await touchTap(p1.x, p1.y);

        // 2. Tap empty canvas clears highlight
        const emptyPt = await findEmptyCanvasPoint();
        await touchTap(emptyPt.x, emptyPt.y);
        const afterEmpty = await ev(`(() => ({
            hasHighlight: document.getElementById('flowchart-svg').classList.contains('has-highlight') || Boolean(document.querySelector('.fc-step-badge')),
            pinned: window._pinnedFlowchartCode || null
        }))()`);
        assert.deepEqual(afterEmpty, { hasHighlight: false, pinned: null }, `${label}: tapping empty canvas did not clear highlight`);

        // 3. Double tap (tap once to pin, tap again on same course) opens Course Details modal
        const p2 = await scrollAndGetNodeCenter(cand.code);
        await touchTap(p2.x, p2.y);
        const pinnedAgain = await ev(`window._pinnedFlowchartCode`);
        assert.equal(pinnedAgain, cand.code, `${label}: first tap of double-tap did not pin course`);
        await touchTap(p2.x, p2.y);
        await until(`document.getElementById('course-modal').classList.contains('active')`, `${label}: second tap did not open course details modal`, 25);
        await wait(250);
        const afterTap2 = await ev(`document.getElementById('course-modal').classList.contains('active')`);
        assert.equal(afterTap2, true, `${label}: synthetic click closed course details modal`);

        // Capture a visible button position inside #course-modal for tap-through checks (1)-(3)
        const modalBtnRect = await ev(`(() => {
            const btn = document.getElementById('course-modal-close');
            if (!btn) return null;
            const r = btn.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
        })()`);
        assert.ok(modalBtnRect && modalBtnRect.w > 0 && modalBtnRect.h > 0, `${label}: course modal close button has no layout rect`);
        await ev(`document.getElementById('course-modal-close').click();`);
        await wait(200);

        if (fullDragChecks && label.startsWith('phone portrait')) {
            const tapThroughOnce = async (delayMs, busyMs) => {
                await ev(`(() => {
                    window.__t19BtnClicks = 0;
                    const btn = document.getElementById('course-modal-close');
                    if (window.__t19ClickSpy) btn.removeEventListener('click', window.__t19ClickSpy, true);
                    window.__t19ClickSpy = () => { window.__t19BtnClicks++; };
                    btn.addEventListener('click', window.__t19ClickSpy, true);
                    window.__t19Opened = false;
                    window.__t19OpenedAt = window.__t19ThirdAt = null;
                    window.__t19TouchSpy = (e) => { if (window.__t19OpenedAt !== null && window.__t19ThirdAt === null) window.__t19ThirdAt = e.timeStamp; };
                    window.addEventListener('touchstart', window.__t19TouchSpy, { capture: true, passive: true });
                    const orig = window.openCourseDetails;
                    window.__t19OrigOpen = orig;
                    window.openCourseDetails = function(...args) {
                        window.__t19OpenedAt = performance.now();
                        const res = orig.apply(this, args);
                        window.__t19Opened = true;
                        const end = Date.now() + ${busyMs};
                        while (Date.now() < end) {}
                        return res;
                    };
                })()`);
                const pt = await scrollAndGetNodeCenter(cand.code);
                // Down and up go out together, in both taps: waiting in between turned a tap into a long press (420 ms) on a busy computer
                // First tap pins
                send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pt.x, y: pt.y, id: 1 }] });
                await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
                for (let i = 0; i < 50 && !(await ev(`String(window._pinnedFlowchartCode || '') === ${JSON.stringify(String(cand.code))}`)); i++) await wait(100);
                await wait(120);
                // Second tap opens modal (do not await touchEnd ack before sending the third touch)
                send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pt.x, y: pt.y, id: 1 }] });
                const pEnd = send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
                if (delayMs > 0) await wait(delayMs);
                // Third touch directly over #course-modal-close
                await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: modalBtnRect.x, y: modalBtnRect.y, id: 2 }] });
                await wait(40);
                await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
                await pEnd;
                await wait(180);
                const state = await ev(`(() => {
                    if (window.__t19OrigOpen) {
                        window.openCourseDetails = window.__t19OrigOpen;
                        window.__t19OrigOpen = null;
                    }
                    const btn = document.getElementById('course-modal-close');
                    const open = document.getElementById('course-modal').classList.contains('active');
                    const clicks = window.__t19BtnClicks || 0;
                    const shieldLeft = Boolean(document.getElementById('fc-tap-shield'));
                    if (btn && window.__t19ClickSpy) btn.removeEventListener('click', window.__t19ClickSpy, true);
                    window.removeEventListener('touchstart', window.__t19TouchSpy, true);
                    const gap = window.__t19ThirdAt === null ? null : Math.round(window.__t19ThirdAt - window.__t19OpenedAt);
                    return { open, clicks, shieldLeft, opened: window.__t19Opened, gap };
                })()`);
                assert.ok(state.opened, `${label}: T19 the second tap did not open the course window`);
                return state;
            };

            // The shield covers the first moments after the window opens. A busy computer can send the third touch later than asked,
            // when the shield is rightly gone, so such a try is repeated. A touch that came in time is always judged.
            const checkTapThrough = async (delayMs, busyMs) => {
                for (let attempt = 1; attempt <= 8; attempt++) {
                    const state = await tapThroughOnce(delayMs, busyMs);
                    if (state.gap !== null && state.gap <= delayMs + 100) return state;
                    console.log(`${label}: T19 the third touch came ${state.gap} ms after opening instead of ${delayMs}, trying again`);
                    await wait(900);
                    await ev(`if (document.getElementById('course-modal').classList.contains('active')) document.getElementById('course-modal-close').click();`);
                    await wait(150);
                }
                assert.fail(`${label}: T19 the third touch never came within ${delayMs + 100} ms`);
            };

            // (1) Third touch 30, 100, and 250 ms after second tap
            for (const d of [30, 100, 250]) {
                const res = await checkTapThrough(d, 0);
                assert.equal(res.open, true, `${label}: T19(1) third touch at ${d}ms closed course modal (clicks=${res.clicks})`);
                assert.equal(res.clicks, 0, `${label}: T19(1) third touch at ${d}ms clicked modal button (clicks=${res.clicks})`);
                await wait(900);
                await ev(`if (document.getElementById('course-modal').classList.contains('active')) document.getElementById('course-modal-close').click();`);
                await wait(150);
            }

            // (2) Same with page busy for 300 ms while modal opens
            for (const d of [30, 100, 250]) {
                const res = await checkTapThrough(d, 300);
                assert.equal(res.open, true, `${label}: T19(2) busy 300ms + third touch at ${d}ms closed course modal (clicks=${res.clicks})`);
                assert.equal(res.clicks, 0, `${label}: T19(2) busy 300ms + third touch at ${d}ms clicked modal button (clicks=${res.clicks})`);
                await wait(900);
                if (d === 250) {
                    // (3) One second later the button works via real touch and no shield is left
                    const shieldNow = await ev(`Boolean(document.getElementById('fc-tap-shield'))`);
                    assert.equal(shieldNow, false, `${label}: T19(3) tap shield was still left after 1s`);
                    await touchTap(modalBtnRect.x, modalBtnRect.y);
                    await wait(150);
                    const stillOpen = await ev(`document.getElementById('course-modal').classList.contains('active')`);
                    assert.equal(stillOpen, false, `${label}: T19(3) modal close button did not work 1s after opening`);
                } else {
                    await ev(`if (document.getElementById('course-modal').classList.contains('active')) document.getElementById('course-modal-close').click();`);
                    await wait(150);
                }
            }
        }

        if (fullDragChecks) {
            // 4. Long press & drag to a valid semester moves the course
            const validCoords = await alignNodeAndBand(cand.code, cand.validSem);
            await touchLongDrag(validCoords.fromX, validCoords.fromY, validCoords.toX, validCoords.toY, true);
            const afterValidDrag = await ev(`(() => {
                const c = gameState.courses['${cand.code}'];
                const planEntry = Array.isArray(gameState.degreePlan)
                    ? gameState.degreePlan.find(s => Number(s.semester) === Number(${cand.validSem}))
                    : null;
                const inPlan = Boolean(planEntry && (planEntry.courses || []).some(x => {
                    const keys = DegreePlanner.getNormalizedCodes(x.code, x.altCode);
                    return keys.includes('${cand.code}') || x.code === '${cand.code}' || x.altCode === '${cand.code}';
                }));
                return {
                    semester: Number(c.semester),
                    inPlan,
                    modalOpen: document.getElementById('course-modal').classList.contains('active'),
                    ghostLeft: Boolean(document.getElementById('fc-touch-drag-ghost'))
                };
            })()`);
            assert.deepEqual(afterValidDrag, {
                semester: Number(cand.validSem),
                inPlan: true,
                modalOpen: false,
                ghostLeft: false
            }, `${label}: valid long-press drag failed (${JSON.stringify(afterValidDrag)})`);

            // 5. Long press & drag to an invalid semester is refused and shows a message
            await ev(`const pt = document.getElementById('planner-active-toast'); if (pt) pt.remove();`);
            const invalidCoords = await alignNodeAndBand(cand.code, cand.invalidSem);
            await touchLongDrag(invalidCoords.fromX, invalidCoords.fromY, invalidCoords.toX, invalidCoords.toY, true);
            const afterInvalidDrag = await ev(`(() => {
                const pt = document.getElementById('planner-active-toast');
                return {
                    semester: Number(gameState.courses['${cand.code}'].semester),
                    modalOpen: document.getElementById('course-modal').classList.contains('active'),
                    ghostLeft: Boolean(document.getElementById('fc-touch-drag-ghost')),
                    toastText: pt ? pt.textContent.trim() : ''
                };
            })()`);
            assert.equal(afterInvalidDrag.semester, Number(cand.validSem), `${label}: invalid long-press drag must keep previous semester`);
            assert.equal(afterInvalidDrag.modalOpen, false, `${label}: invalid long-press drag must not open modal`);
            assert.equal(afterInvalidDrag.ghostLeft, false, `${label}: invalid long-press drag left ghost`);
            assert.ok(afterInvalidDrag.toastText.length > 0, `${label}: invalid long-press drag did not show a toast message`);

            // 5b. Dropping outside scrollWrap cancels without moving the course
            const outsideCoords = await alignNodeAndBand(cand.code, cand.invalidSem);
            await touchLongDrag(outsideCoords.fromX, outsideCoords.fromY, outsideCoords.fromX, 2, true);
            const afterOutsideDrag = await ev(`(() => ({
                semester: Number(gameState.courses['${cand.code}'].semester),
                ghostLeft: Boolean(document.getElementById('fc-touch-drag-ghost'))
            }))()`);
            assert.deepEqual(afterOutsideDrag, {
                semester: Number(cand.validSem),
                ghostLeft: false
            }, `${label}: dropping outside the map should cancel without moving`);

            // 5c. A second finger (pinch) cancels an active drag without moving
            const pinchCoords = await alignNodeAndBand(cand.code, cand.validSem);
            await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pinchCoords.fromX, y: pinchCoords.fromY, id: 1 }] });
            await wait(540);
            const ghostBeforePinch = await ev(`Boolean(document.getElementById('fc-touch-drag-ghost'))`);
            assert.equal(ghostBeforePinch, true, `${label}: expected drag ghost before pinch cancel`);
            await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: pinchCoords.fromX, y: pinchCoords.fromY, id: 1 }, { x: pinchCoords.fromX + 40, y: pinchCoords.fromY + 20, id: 2 }] });
            await wait(120);
            await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await wait(200);
            const afterPinch = await ev(`(() => ({
                semester: Number(gameState.courses['${cand.code}'].semester),
                ghostLeft: Boolean(document.getElementById('fc-touch-drag-ghost'))
            }))()`);
            assert.deepEqual(afterPinch, {
                semester: Number(cand.validSem),
                ghostLeft: false
            }, `${label}: pinch did not cancel drag cleanly`);

            // 6. Completed course blocks drag, shows a toast, and does not open modal
            await ev(`document.querySelectorAll('.ast-toast').forEach(el => el.remove());`);
            const doneInfo = await ev(`(() => {
                const bands = [...document.querySelectorAll('.fc-semester-band[data-sem]')].map(b => parseFloat(b.getAttribute('data-sem'))).filter(n => !isNaN(n));
                const nodes = [...document.querySelectorAll('.fc-node-group[data-code]')];
                for (const ng of nodes) {
                    const code = ng.getAttribute('data-code');
                    const c = gameState.courses && gameState.courses[code];
                    if (c && c.status === 'mastered') {
                        const srcSem = Number(c.semester) === 9 ? 2.5 : (Number(c.semester) || 1);
                        const otherSem = bands.find(s => s !== srcSem);
                        if (otherSem !== undefined) return { code, srcSem, otherSem };
                    }
                }
                const firstCode = nodes[0].getAttribute('data-code');
                const fc = gameState.courses[firstCode];
                fc.status = 'mastered';
                renderFlowchartTree();
                const srcSem = Number(fc.semester) === 9 ? 2.5 : (Number(fc.semester) || 1);
                const otherSem = bands.find(s => s !== srcSem);
                return { code: firstCode, srcSem, otherSem };
            })()`);
            const doneCoords = await alignNodeAndBand(doneInfo.code, doneInfo.otherSem);
            await touchLongDrag(doneCoords.fromX, doneCoords.fromY, doneCoords.toX, doneCoords.toY, false);
            const afterDoneDrag = await ev(`(() => ({
                semester: Number(gameState.courses['${doneInfo.code}'].semester),
                modalOpen: document.getElementById('course-modal').classList.contains('active'),
                toastCount: document.querySelectorAll('.ast-toast').length
            }))()`);
            assert.equal(afterDoneDrag.semester, Number(doneInfo.srcSem), `${label}: completed course should not move`);
            assert.equal(afterDoneDrag.modalOpen, false, `${label}: completed course should not open modal on long press`);
            assert.ok(afterDoneDrag.toastCount >= 1, `${label}: completed course long press did not show a toast message`);
        }

        console.log(`✓ ${label}: single tap pins prerequisites, tap empty clears, double tap opens details${fullDragChecks ? ', long press drags valid/invalid/completed properly' : ''}`);
    });
}

(async () => {
    const server = http.createServer((q, s) => {
        const cleanPath = decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$/, '/index.html');
        const file = path.join(ROOT, cleanPath);
        if (!file.startsWith(ROOT) || !fs.existsSync(file)) { s.writeHead(404); return s.end(); }
        s.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
        s.end(fs.readFileSync(file));
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const site = `http://127.0.0.1:${server.address().port}`;

    try {
        await runTouchProfile(site, BASE_PORT, 'phone portrait (390x844)', { width: 390, height: 844 }, true);
        await runTouchProfile(site, BASE_PORT + 1, 'tablet portrait (768x1024)', { width: 768, height: 1024 }, true);
        await runTouchProfile(site, BASE_PORT + 2, 'tablet landscape (1024x768)', { width: 1024, height: 768 }, false);

        // Desktop mouse regression: hover highlights, move off clears, single click opens details immediately
        await withPage(site, BASE_PORT + 3, { width: 1280, height: 800, mobile: false, touch: false }, async ({ send, ev, until, scrollAndGetNodeCenter, findEmptyCanvasPoint, findTestCandidate }) => {
            const cand = await findTestCandidate();
            const pt = await scrollAndGetNodeCenter(cand.code);
            await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
            await until(`document.getElementById('flowchart-svg').classList.contains('has-highlight')`, 'desktop mouse hover did not highlight prerequisites', 25);

            const empty = await findEmptyCanvasPoint();
            await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: empty.x, y: empty.y });
            await until(`!document.getElementById('flowchart-svg').classList.contains('has-highlight')`, 'desktop mouse leave did not clear highlight', 25);

            await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
            await wait(100);
            await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
            await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
            await until(`document.getElementById('course-modal').classList.contains('active')`, 'desktop single click did not open course details modal', 25);
            await ev(`document.getElementById('course-modal-close').click();`);
            await wait(150);

            // Desktop mouse respects an active pin on hover, and clicking empty canvas clears it
            await ev(`window._pinnedFlowchartCode = '${cand.code}'; highlightFlowchartPath('${cand.code}');`);
            await ev(`window._fcLastTouchAt = 0;`);
            await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: empty.x, y: empty.y });
            await wait(100);
            const stillPinnedAfterLeave = await ev(`document.getElementById('flowchart-svg').classList.contains('has-highlight') && window._pinnedFlowchartCode === '${cand.code}'`);
            assert.equal(stillPinnedAfterLeave, true, 'desktop mouse leave cleared pinned highlight');
            await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: empty.x, y: empty.y, button: 'left', clickCount: 1 });
            await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: empty.x, y: empty.y, button: 'left', clickCount: 1 });
            await until(`!document.getElementById('flowchart-svg').classList.contains('has-highlight') && !window._pinnedFlowchartCode`, 'desktop mouse click on empty canvas did not clear pinned highlight', 25);

            console.log('✓ desktop mouse (1280x800): hover highlights, leave clears, single click opens details, respects pin');
        });
    } finally {
        server.close();
    }
})().catch(e => {
    console.error('✗', e.message);
    process.exit(1);
});
