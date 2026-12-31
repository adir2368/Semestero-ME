// Course Map drag below last semester -> creates new regular semester ("סמסטר חדש"),
// supports touch/pen/mouse, bottom-edge auto-scroll, undo, empty drag-semester auto-removal,
// restart persistence, planner/filter/stats/course-window/grade-sheet/backup support for semester 9+,
// and two-device sync (Wi-Fi + cloud).
const http = require('http'), net = require('net'), fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), assert = require('assert');
const { spawn } = require('child_process');
const { createCloudDb } = require('./helpers/cloud_db');
const { device } = require('./helpers/device');
const { createWifiServer } = require('../wifi_server');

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
    if (navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {});
`;

const BASE_PORT = (+process.env.TEST_PORT || (15200 + (process.pid % 200)));

async function withPage(site, port, opts, fn) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-mapnew-'));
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
        await wait(350);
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
        const until = async (e, what, tries = 100) => {
            for (let i = 0; i < tries; i++) {
                if (await ev(e).catch(() => false)) return;
                await wait(150);
            }
            throw new Error(what);
        };

        await send('Page.enable');
        await send('Network.enable');
        await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*'] });
        await send('Network.setBypassServiceWorker', { bypass: true });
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
        await send('Page.addScriptToEvaluateOnNewDocument', { source: SETUP + (opts.initScript || '') });
        const openMap = async () => {
            await send('Page.navigate', { url: `${site}/index.html?qa_map_new_sem=${port}` });
            await until(
                `document.readyState === 'complete' && window.APP_VERSION === '${NOW}' && typeof window.switchTab === 'function' && window.DegreePlanner && typeof window.DegreePlanner.moveCourseToNewSemester === 'function'`,
                'the app did not start', 300
            );
            await ev(`switchTab('curriculum');`);
            await until(
                `(() => { const vp = document.getElementById('flowchart-viewport'); return vp && vp.offsetHeight > 0 && document.querySelectorAll('.fc-node-group').length >= 5 && window.flowchartInitialZoomDone === true; })()`,
                'course map did not render'
            );
            await ev(`document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active'));`);
            await wait(450);
        };
        await openMap();
        await fn({ send, ev, until, openMap });
        try { ws.close(); } catch {}
    } finally {
        await cleanup();
    }
}

async function pickCandidates(ev) {
    const res = await ev(`(() => {
        const nodes = [...document.querySelectorAll('.fc-node-group[data-code]')];
        let valid = null, invalid = null;
        for (const ng of nodes) {
            const code = ng.getAttribute('data-code');
            const c = gameState.courses && gameState.courses[code];
            if (!c) continue;
            const done = c.status === 'mastered' || c.isExempt === true || (c.grade !== undefined && c.grade !== null && c.grade !== '' && Number(c.grade) >= 55);
            if (done) continue;
            const check = DegreePlanner.checkCourseMove(code, 9);
            const srcSem = Number(c.semester) || 1;
            if (!valid && check.valid && srcSem <= 6) {
                valid = { code, srcSem, name: c.name };
            }
            if (!invalid && !check.valid) {
                invalid = { code, srcSem, name: c.name, message: check.message };
            }
            if (valid && invalid) break;
        }
        return { valid, invalid };
    })()`);
    assert.ok(res && res.valid, `no valid candidate for semester 9 found: ${JSON.stringify(res)}`);
    assert.ok(res && res.invalid, `no invalid candidate for semester 9 found: ${JSON.stringify(res)}`);
    return res;
}

async function scrollNodeIntoView(ev, code) {
    const p = await ev(`(() => {
        const ng = document.querySelector('.fc-node-group[data-code="${code}"]');
        if (!ng) return null;
        ng.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        const r = ng.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
    })()`);
    assert.ok(p && p.w > 0 && p.h > 0, `node ${code} not visible`);
    return p;
}

async function getDropzoneCenter(ev) {
    const p = await ev(`(() => {
        const wrap = document.getElementById('flowchart-scroll-wrapper');
        const dz = document.getElementById('fc-new-semester-dropzone');
        if (!wrap || !dz) return null;
        const wr = wrap.getBoundingClientRect();
        const dr = dz.getBoundingClientRect();
        return {
            x: Math.min(Math.max(dr.left + dr.width / 2, wr.left + 20), wr.right - 20),
            y: dr.top + dr.height / 2,
            top: dr.top,
            bottom: dr.bottom,
            wrapTop: wr.top,
            wrapBottom: wr.bottom,
            text: dz.textContent.trim(),
            classes: dz.className
        };
    })()`);
    return p;
}

async function runSyncCheck() {
    const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/sample_student_state.json'), 'utf8'));
    const validCode = '034383'; // regular winter/spring course or fallback found dynamically below
    const cloud = await createCloudDb({ students: [{ id: 'st_map9', name: 'map9', email: 'm9@x.com', password: 'pass-m9', state: JSON.parse(JSON.stringify(sample)) }] });
    await cloud.close();
    const login = async () => {
        const d = device(cloud);
        assert.equal(await d.A.loginWithPassword('m9@x.com', 'pass-m9'), true);
        d.net.status = 402;
        return d;
    };
    const pc = await login(), phone = await login();
    const loadPlannerAndWifi = (d, extra) => {
        const catalogSrc = fs.readFileSync(path.join(ROOT, 'planner_catalog.js'), 'utf8');
        const plannerSrc = fs.readFileSync(path.join(ROOT, 'planner_module.js'), 'utf8');
        const wifiSrc = ['wifi_history', 'wifi_host', 'wifi_sync'].map(f => fs.readFileSync(path.join(ROOT, f + '.js'), 'utf8')).join('\n');
        Object.assign(d.win, {
            TextEncoder, TextDecoder, Uint8Array, DataView, Blob, btoa, atob,
            CustomEvent: class {}, setInterval: () => 0, requestAnimationFrame: fn => setTimeout(fn, 0),
            saveState: () => { d.A.saveActiveUserState(d.win.gameState, { skipCloudSync: true }); return true; },
            nextSemesteroSyncTs: () => { d._ts = Math.max(Date.now(), (d._ts || 0) + 1); return d._ts; },
            renderFlowchartTree: () => {}, renderUI: () => {}, updateHud: () => {}, notifyStateChanged: () => {}
        }, extra);
        d.win.document.dispatchEvent = () => {};
        d.win.document.addEventListener = () => {};
        d.win.document.activeElement = { matches: () => false };
        vm.runInContext(catalogSrc, d.win);
        vm.runInContext(plannerSrc, d.win);
        vm.runInContext(wifiSrc, d.win);
        d.win.DegreePlanner.init(true);
    };

    const probe = net.createServer();
    const port = await new Promise(r => probe.listen(0, () => { const p = probe.address().port; probe.close(() => r(p)); }));
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-map9-wifi-'));
    const file = path.join(folder, 'wifi.dat');
    const server = createWifiServer({ file, port, account: async () => pc.win.WifiSync.account(), onSync: async q => JSON.parse(JSON.stringify(pc.win.WifiSync.receive(JSON.parse(JSON.stringify(q))))) });
    loadPlannerAndWifi(pc, { electronAPI: { wifiStatus: async () => server.status(), wifiChanged: async () => server.tellDevices() } });
    server.start();

    const line = (text) => new Promise((done, fail) => {
        const s = net.connect(port, '127.0.0.1'); let got = '', sent = false;
        s.on('error', fail);
        s.on('data', d => { got += d; if (!got.endsWith('\n')) return; if (!text || sent) { done(got.trim()); s.destroy(); } else { sent = true; got = ''; s.write(text + '\n'); } });
    });
    const results = {};
    loadPlannerAndWifi(phone, {
        SemesteroWidgetBridge: {
            wifiTake: id => results[id],
            wifiAsk: async (id, host, text) => {
                try { results[id] = !host ? JSON.stringify([{ host: '127.0.0.1', hello: JSON.parse(await line('')) }]) : await line(text); } catch { results[id] = ''; }
                phone.win.WifiSync.nativeDone(id);
            }
        }
    });
    const input = { value: '' }; let pairButton = null;
    const boxes = {
        'settings-card-wifi': {},
        'wifi-sync-content': { replaceChildren(...c) { pairButton = c.find(x => x && ['חבר', 'סנכרן עכשיו'].includes(x.textContent)) || pairButton; } },
        'wifi-code-input': input
    };
    const origGetEl = phone.win.document.getElementById;
    phone.win.document.getElementById = id => boxes[id] || origGetEl(id);
    phone.win.document.createElement = () => ({ append(...c) { pairButton = c.find(x => x && x.textContent === 'חבר') || pairButton; }, setAttribute() {}, classList: { toggle() {} } });
    const pairCode = server.startPairing().code;
    await phone.win.WifiSync.render();
    input.value = pairCode;
    await phone.win.WifiSync.render();
    await pairButton.onclick();
    assert.equal(server.status().devices.length, 1, 'Wi-Fi pairing failed');

    // Pick a real valid course from Device 1 that can move to Semester 9
    const chosenCode = Object.keys(pc.win.gameState.courses).find(code => {
        const c = pc.win.gameState.courses[code];
        if (!c || c.status === 'mastered' || (c.grade && Number(c.grade) >= 55)) return false;
        return pc.win.DegreePlanner.checkCourseMove(code, 9).valid;
    }) || validCode;

    const moveRes = pc.win.DegreePlanner.moveCourseToNewSemester(chosenCode);
    assert.equal(moveRes.ok, true, `moveCourseToNewSemester failed on device 1 for ${chosenCode}`);
    assert.equal(moveRes.createdSemester, 9);

    await phone.win.WifiSync.sync(false);
    const phonePlan9 = (phone.win.gameState.degreePlan || []).find(s => Number(s.semester) === 9);
    assert.ok(phonePlan9, 'Device 2 did not receive Semester 9 in degreePlan over Wi-Fi');
    assert.equal(phonePlan9.createdByMapDrag, true, 'Device 2 lost createdByMapDrag flag');
    assert.equal(Number(phone.win.gameState.courses[chosenCode].semester), 9, 'Device 2 course semester did not sync to 9');
    phone.win.DegreePlanner.adoptPlanFromState(phone.win.gameState.degreePlan, phone.win.gameState.degreePlanUnassigned);
    assert.ok(phone.win.DegreePlanner.getCustomPlan().find(s => Number(s.semester) === 9), 'Device 2 lost Semester 9 after adoptPlanFromState');

    // Also test Undo propagating over Wi-Fi and cloud
    pc.win.DegreePlanner.undoMoveToNewSemester(chosenCode, moveRes.previousSemester, 9);
    await phone.win.WifiSync.sync(false);
    assert.ok(!(phone.win.gameState.degreePlan || []).find(s => Number(s.semester) === 9), 'Device 2 kept Semester 9 after undo synced');
    assert.equal(Number(phone.win.gameState.courses[chosenCode].semester), Number(moveRes.previousSemester), 'Device 2 course did not revert after undo synced');

    // Cloud propagation check (move to 9 again, sync to cloud, pull on phone)
    const moveRes2 = pc.win.DegreePlanner.moveCourseToNewSemester(chosenCode);
    assert.equal(moveRes2.ok, true);
    pc.net.status = 0;
    await pc.A.syncToCloud(pc.win.gameState);
    phone.net.status = 0;
    await phone.A.pullLatestStateFromCloud(false);
    assert.ok((phone.win.gameState.degreePlan || []).find(s => Number(s.semester) === 9), 'Device 2 did not receive Semester 9 from cloud');
    assert.equal(Number(phone.win.gameState.courses[chosenCode].semester), 9, 'Device 2 course semester did not update to 9 from cloud');

    server.close();
    fs.rmSync(folder, { recursive: true, force: true });
    console.log('✓ two-device sync (Wi-Fi + cloud): Semester 9 creation, flag, and undo propagate cleanly');
}

async function runLegacySummerAndTitleChecks(site) {
    const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/sample_student_state.json'), 'utf8'));
    const buildOldSummerState = (includeRegularNine = false) => {
        const s = JSON.parse(JSON.stringify(sample));
        // Remove 104041 from any existing semester and place in legacy summer semester: 9
        let c104 = null;
        s.degreePlan.forEach(sem => {
            const idx = (sem.courses || []).findIndex(c => c && (c.code === '104041' || c.code === '01040041' || c.altCode === '104041'));
            if (idx !== -1) c104 = sem.courses.splice(idx, 1)[0];
        });
        if (!c104) c104 = { code: '01040041', altCode: '104041', name: 'חדו״א 1מ׳', credits: 5, type: 'mandatory', prereqs: [] };
        s.degreePlan.push({ semester: 9, isSummer: true, type: 'summer', courses: [c104] });
        if (!s.courses['104041']) s.courses['104041'] = { id: '104041', code: '104041', altCode: '01040041', name: 'חדו״א 1מ׳', credits: 5, tasks: [] };
        s.courses['104041'].semester = 9;
        s.courses['104041'].status = 'mastered';
        s.courses['104041'].grade = 92;

        if (includeRegularNine) {
            let c034 = null;
            s.degreePlan.forEach(sem => {
                if (sem.isSummer) return;
                const idx = (sem.courses || []).findIndex(c => c && (c.code === '034383' || c.code === '00340383' || c.altCode === '034383'));
                if (idx !== -1) c034 = sem.courses.splice(idx, 1)[0];
            });
            if (!c034) c034 = { code: '00340383', altCode: '034383', name: 'מתודולוגיות פיתוח הנדסי 2', credits: 0.5, type: 'mandatory', prereqs: [] };
            s.degreePlan.push({ semester: 9, isSummer: false, title: 'סמסטר 9', targetCredits: 20, courses: [c034] });
            if (!s.courses['034383']) s.courses['034383'] = { id: '034383', code: '034383', altCode: '00340383', name: 'מתודולוגיות פיתוח הנדסי 2', credits: 0.5, tasks: [] };
            s.courses['034383'].semester = 9;
            s.courses['034383'].status = 'available';
        }
        return s;
    };

    const seedScript = (stateObj) => `
        if (!localStorage.getItem('__seeded_legacy_summer')) {
            localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(stateObj))});
            localStorage.setItem('__seeded_legacy_summer', '1');
        }
    `;

    // A. Old summer data at start (real Chrome)
    const oldSummerState = buildOldSummerState(false);
    await withPage(site, BASE_PORT + 2, { width: 1280, height: 800, mobile: false, touch: false, initScript: seedScript(oldSummerState) }, async ({ ev }) => {
        const atStart = await ev(`(() => {
            const c = gameState.courses['104041'];
            const plan25 = (gameState.degreePlan || []).find(s => Number(s.semester) === 2.5 && s.isSummer);
            const plan9 = (gameState.degreePlan || []).find(s => Number(s.semester) === 9);
            return {
                courseSem: Number(c && c.semester),
                hasPlan25With104041: Boolean(plan25 && (plan25.courses || []).some(x => x.code === '104041' || x.code === '01040041' || x.altCode === '104041')),
                hasPlan9: Boolean(plan9),
                plan25Title: plan25 ? (plan25.title || '') : '',
                mapHas25: Boolean(document.querySelector('.fc-semester-band[data-sem="2.5"]')),
                mapHas9: Boolean(document.querySelector('.fc-semester-band[data-sem="9"]')),
                stats25: getSemesterStats(2.5).gpa,
                stats9: getSemesterStats(9).gpa
            };
        })()`);
        assert.equal(atStart.courseSem, 2.5, `old summer at start: course 104041 must move to 2.5, got ${JSON.stringify(atStart)}`);
        assert.equal(atStart.hasPlan25With104041, true, `old summer at start: plan entry 2.5 must hold 104041, got ${JSON.stringify(atStart)}`);
        assert.equal(atStart.hasPlan9, false, `old summer at start: no semester 9 entry should remain, got ${JSON.stringify(atStart)}`);
        assert.equal(atStart.mapHas25, true, 'old summer at start: map must show semester 2.5');
        assert.equal(atStart.mapHas9, false, 'old summer at start: map must NOT show semester 9');
        assert.equal(atStart.stats25, 92, 'old summer at start: getSemesterStats(2.5) must include 104041 (92)');
        assert.equal(atStart.stats9, 0, 'old summer at start: getSemesterStats(9) must be 0');

        // Planner shows 2.5 (year א׳, NOT ב׳) and no 9
        await ev(`switchTab('planner');`);
        await wait(250);
        const plannerCheck = await ev(`(() => {
            const col25 = document.querySelector('.planner-semester-col[data-semester="2.5"]');
            const col9 = document.querySelector('.planner-semester-col[data-semester="9"]');
            return { has25: Boolean(col25), has9: Boolean(col9), title25: col25 ? (col25.querySelector('.semester-col-title')?.textContent || '') : '' };
        })()`);
        assert.equal(plannerCheck.has25, true, 'planner must show 2.5 column for legacy summer');
        assert.equal(plannerCheck.has9, false, 'planner must NOT show 9 column for legacy summer');
        assert.ok(plannerCheck.title25.includes('א׳') && !plannerCheck.title25.includes('ב׳'), `summer 2.5 title must be year א׳, got: "${plannerCheck.title25}"`);

        // Task semester filter must not show 9
        await ev(`switchTab('tasks');`);
        await wait(200);
        assert.equal(await ev(`Boolean(document.querySelector('#notion-semester-filter-popover .notion-sem-opt-cb[data-sem="9"]'))`), false, 'task filter must NOT show semester 9 for legacy summer');

        // GradeSheet places 104041 in 2.5 (סמסטר קיץ א׳), not 9
        const gs = await ev(`(() => {
            const d = GradeSheet.getTranscriptData();
            return {
                s25: d.semesters.find(s => Number(s.semester) === 2.5),
                s9: d.semesters.find(s => Number(s.semester) === 9)
            };
        })()`);
        assert.ok(gs.s25 && gs.s25.courses.some(c => c.code === '104041'), `GradeSheet must list 104041 under 2.5, got: ${JSON.stringify(gs)}`);
        assert.ok(gs.s25.name.includes('קיץ א׳'), `GradeSheet 2.5 name must include קיץ א׳, got: ${gs.s25.name}`);
        assert.ok(!gs.s9 || !gs.s9.courses.some(c => c.code === '104041'), 'GradeSheet must NOT list 104041 under semester 9');

        // B. Old summer from a backup file (with plan), backup without plan, and adoptPlanFromState
        const backupJson = JSON.stringify(oldSummerState);
        const afterBackup = await ev(`(() => {
            replaceStateFromBackup(validateAndSanitizeImportedRevision(${JSON.stringify(backupJson)}));
            const c = gameState.courses['104041'];
            const p25 = (gameState.degreePlan || []).find(s => Number(s.semester) === 2.5 && s.isSummer);
            const p9 = (gameState.degreePlan || []).find(s => Number(s.semester) === 9);
            return { courseSem: Number(c.semester), has25: Boolean(p25), has9: Boolean(p9) };
        })()`);
        assert.deepEqual(afterBackup, { courseSem: 2.5, has25: true, has9: false }, `backup restore failed to normalize legacy summer: ${JSON.stringify(afterBackup)}`);

        const backupNoPlan = JSON.parse(JSON.stringify(oldSummerState));
        delete backupNoPlan.degreePlan;
        delete backupNoPlan.degreePlanUnassigned;
        const afterNoPlanBackup = await ev(`(() => {
            replaceStateFromBackup(validateAndSanitizeImportedRevision(${JSON.stringify(JSON.stringify(backupNoPlan))}));
            return Number(gameState.courses['104041'].semester);
        })()`);
        assert.equal(afterNoPlanBackup, 2.5, 'backup without degreePlan must normalize lone course semester 9 to 2.5');

        const afterAdopt = await ev(`(() => {
            const p = ${JSON.stringify(oldSummerState.degreePlan)};
            gameState.courses['104041'].semester = 9;
            DegreePlanner.adoptPlanFromState(p, []);
            return {
                courseSem: Number(gameState.courses['104041'].semester),
                has25: Boolean(DegreePlanner.getCustomPlan().find(s => Number(s.semester) === 2.5 && s.isSummer)),
                has9: Boolean(DegreePlanner.getCustomPlan().find(s => Number(s.semester) === 9))
            };
        })()`);
        assert.deepEqual(afterAdopt, { courseSem: 2.5, has25: true, has9: false }, `adoptPlanFromState failed to normalize legacy summer: ${JSON.stringify(afterAdopt)}`);

        // E. Summer semester titles use Math.ceil(Math.floor(sem) / 2) everywhere
        const summerTitles = await ev(`(() => {
            const out = {};
            for (const s of [2.5, 4.5, 6.5, 8.5]) {
                out[s] = {
                    meta: getHebrewSemesterMeta(s).fullLabel,
                    gs: GradeSheet.getSemesterName(s)
                };
            }
            // Verify planner's setCourseSemester creates right year label for 4.5 (year ב׳, NOT ג׳)
            DegreePlanner.setCourseSemester('104041', 4.5);
            const p45 = DegreePlanner.getCustomPlan().find(x => Number(x.semester) === 4.5);
            out.planner45 = p45 ? p45.title : '';
            // Verify syncAllCoursesFromGameState creates right year label for 6.5 (year ג׳, NOT ד׳)
            gameState.courses['104041'].semester = 6.5;
            DegreePlanner.syncTreeToPlanner();
            const p65 = DegreePlanner.getCustomPlan().find(x => Number(x.semester) === 6.5);
            out.planner65 = p65 ? p65.title : '';
            // Verify undoMoveToNewSemester creates right year label for 2.5 (year א׳, NOT ב׳)
            DegreePlanner.undoMoveToNewSemester('104041', 2.5, 9);
            const p25 = DegreePlanner.getCustomPlan().find(x => Number(x.semester) === 2.5);
            out.planner25 = p25 ? p25.title : '';
            return out;
        })()`);
        const expectedYears = { '2.5': 'א׳', '4.5': 'ב׳', '6.5': 'ג׳', '8.5': 'ד׳' };
        for (const [sem, yr] of Object.entries(expectedYears)) {
            assert.ok(summerTitles[sem].meta.includes(`שנה ${yr}`), `getHebrewSemesterMeta(${sem}) wrong year: ${summerTitles[sem].meta}`);
            assert.ok(summerTitles[sem].gs.includes(`קיץ ${yr}`), `GradeSheet.getSemesterName(${sem}) wrong year: ${summerTitles[sem].gs}`);
        }
        assert.ok(summerTitles.planner25.includes('א׳') && !summerTitles.planner25.includes('ב׳'), `undoMoveToNewSemester 2.5 title wrong: ${summerTitles.planner25}`);
        assert.ok(summerTitles.planner45.includes('ב׳') && !summerTitles.planner45.includes('ג׳'), `setCourseSemester 4.5 title wrong: ${summerTitles.planner45}`);
        assert.ok(summerTitles.planner65.includes('ג׳') && !summerTitles.planner65.includes('ד׳'), `syncTreeToPlanner 6.5 title wrong: ${summerTitles.planner65}`);
    });

    // C. Real regular semester 9 AND legacy summer 9 in the SAME record + idempotency
    const bothState = buildOldSummerState(true);
    await withPage(site, BASE_PORT + 3, { width: 1280, height: 800, mobile: false, touch: false, initScript: seedScript(bothState) }, async ({ ev }) => {
        const bothRes = await ev(`(() => {
            const p25 = (gameState.degreePlan || []).find(s => Number(s.semester) === 2.5 && s.isSummer);
            const p9 = (gameState.degreePlan || []).find(s => Number(s.semester) === 9 && !s.isSummer);
            const before2 = JSON.stringify(gameState);
            const secondChanged = typeof normalizeLegacySummerNine === 'function' ? normalizeLegacySummerNine(gameState) : 'MISSING_FN';
            const after2 = JSON.stringify(gameState);
            return {
                c104Sem: Number(gameState.courses['104041'].semester),
                c034Sem: Number(gameState.courses['034383'].semester),
                p25Has104: Boolean(p25 && (p25.courses || []).some(x => x.code === '104041' || x.code === '01040041' || x.altCode === '104041')),
                p9Has034: Boolean(p9 && (p9.courses || []).some(x => x.code === '034383' || x.code === '00340383' || x.altCode === '034383')),
                p9Has104: Boolean(p9 && (p9.courses || []).some(x => x.code === '104041' || x.code === '01040041' || x.altCode === '104041')),
                secondChanged,
                identical: before2 === after2
            };
        })()`);
        assert.deepEqual(bothRes, {
            c104Sem: 2.5,
            c034Sem: 9,
            p25Has104: true,
            p9Has034: true,
            p9Has104: false,
            secondChanged: false,
            identical: true
        }, `dual summer-9 + regular-9 record or idempotency failed: ${JSON.stringify(bothRes)}`);
    });

    // D. Cloud pull + two devices settling without repeated uploads (Cloud + Wi-Fi)
    const cloudSeed = buildOldSummerState(false);
    const cloud = await createCloudDb({ students: [{ id: 'st_leg9', name: 'leg9', email: 'leg9@x.com', password: 'pass-leg9', state: JSON.parse(JSON.stringify(cloudSeed)) }] });
    await cloud.close();
    const login = async () => {
        const d = device(cloud);
        assert.equal(await d.A.loginWithPassword('leg9@x.com', 'pass-leg9'), true);
        return d;
    };
    const dev1 = await login(), dev2 = await login();
    assert.equal(Number(dev1.win.gameState.courses['104041'].semester), 2.5, 'cloud login dev1 must normalize 104041 to 2.5');
    assert.ok(dev1.win.gameState.degreePlan.some(s => Number(s.semester) === 2.5 && s.isSummer), 'cloud login dev1 must normalize plan entry to 2.5');
    assert.ok(!dev1.win.gameState.degreePlan.some(s => Number(s.semester) === 9), 'cloud login dev1 must not keep plan entry 9');
    assert.equal(Number(dev2.win.gameState.courses['104041'].semester), 2.5, 'cloud login dev2 must normalize 104041 to 2.5');

    const saves1Before = dev1.count('sem_save'), saves2Before = dev2.count('sem_save');
    for (let i = 0; i < 3; i++) {
        await dev1.A.pullLatestStateFromCloud(false);
        await dev2.A.pullLatestStateFromCloud(false);
    }
    assert.equal(dev1.count('sem_save'), saves1Before, 'dev1 must NOT repeatedly upload legacy-summer normalization');
    assert.equal(dev2.count('sem_save'), saves2Before, 'dev2 must NOT repeatedly upload legacy-summer normalization');

    // Old data that is written while the download is on its way: the merge reads the saved record again, so it must meet 2.5 there too
    await dev2.edit(s => { s.pastExamsBank = { fresh: 1 }; });
    const key = dev1.A.getUserStorageKey('st_leg9'), late = JSON.parse(dev1.mem.get(key)), old = buildOldSummerState(false), summerOf = s => [Number(s.courses['104041'].semester), s.degreePlan.filter(p => p.isSummer).map(p => Number(p.semester)).join()].join('/');
    Object.assign(late, { degreePlan: old.degreePlan, courses: old.courses, miluimDays: { '2027-01-03': true }, lastModified: Date.now() }); assert.equal(summerOf(late), '9/9', 'the record in this test is not an old one');
    const pull = dev1.A.pullLatestStateFromCloud(false); dev1.mem.set(key, JSON.stringify(late)); await pull;
    const mergedSummer = JSON.parse(dev1.mem.get(key)); assert.equal(summerOf(mergedSummer), '2.5/2.5', 'old data that arrived during the download kept semester 9');
    assert(mergedSummer.pastExamsBank.fresh && mergedSummer.miluimDays['2027-01-03'], 'a change was lost while old data was repaired');
    const cloudSummer = async () => (await cloud.db.query("select state_json from public.user_states where user_id = 'st_leg9'")).rows[0].state_json; assert.equal(summerOf(await cloudSummer()), '2.5/2.5', 'the cloud got semester 9 back');
    for (let i = 0; i < 2; i++) { await dev2.A.pullLatestStateFromCloud(false); await dev1.A.pullLatestStateFromCloud(false); }
    const calm = dev1.count('sem_save') + dev2.count('sem_save');
    for (let i = 0; i < 3; i++) { await dev1.A.pullLatestStateFromCloud(false); await dev2.A.pullLatestStateFromCloud(false); }
    assert.equal(dev1.count('sem_save') + dev2.count('sem_save'), calm, 'two devices keep uploading after old data was repaired');

    // Signing out while an upload waits: nothing of it may be sent afterwards, and the backup knows the account signed out
    const dev3 = await login(), marked = []; dev3.win.AndroidBackup = { markSignedOut: uid => marked.push(uid), clearSignedOut() {}, scheduleSave() {}, listRestorableAccounts: () => [] };
    const waiting = JSON.parse(JSON.stringify(dev3.win.gameState)); waiting.pastExamsBank = { waiting: 1 }; waiting.lastModified = Date.now(); dev3.A.triggerDebouncedCloudSync(waiting, 150);
    const sent = dev3.count('sem_save'); assert.equal(dev3.A.logout(true), true); await new Promise(r => setTimeout(r, 400)); await dev3.A.flushPendingCloudSync();
    assert.equal(dev3.count('sem_save'), sent, 'an upload that waited was sent after signing out'); assert.deepEqual(marked, ['st_leg9'], 'the backup was not told about signing out');

    // Wi-Fi settle check between dev1 and dev2
    const wifiSrc = ['wifi_history', 'wifi_host', 'wifi_sync'].map(f => fs.readFileSync(path.join(ROOT, f + '.js'), 'utf8')).join('\n');
    const loadWifi = (d, extra) => {
        Object.assign(d.win, { TextEncoder, TextDecoder, Uint8Array, DataView, Blob, btoa, atob, CustomEvent: class {}, setInterval: () => 0 }, extra);
        d.win.document.dispatchEvent = () => {};
        d.win.document.addEventListener = () => {};
        d.win.document.activeElement = { matches: () => false };
        vm.runInContext(wifiSrc, d.win);
    };
    const probe = net.createServer();
    const port = await new Promise(r => probe.listen(0, () => { const p = probe.address().port; probe.close(() => r(p)); }));
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-leg9-wifi-'));
    const server = createWifiServer({ file: path.join(folder, 'wifi.dat'), port, account: async () => dev1.win.WifiSync.account(), onSync: async q => JSON.parse(JSON.stringify(dev1.win.WifiSync.receive(JSON.parse(JSON.stringify(q))))) });
    loadWifi(dev1, { electronAPI: { wifiStatus: async () => server.status(), wifiChanged: async () => server.tellDevices() } });
    server.start();
    const line = (text) => new Promise((done, fail) => {
        const s = net.connect(port, '127.0.0.1'); let got = '', sent = false;
        s.on('error', fail);
        s.on('data', d => { got += d; if (!got.endsWith('\n')) return; if (!text || sent) { done(got.trim()); s.destroy(); } else { sent = true; got = ''; s.write(text + '\n'); } });
    });
    const results = {};
    loadWifi(dev2, {
        SemesteroWidgetBridge: {
            wifiTake: id => results[id],
            wifiAsk: async (id, host, text) => {
                try { results[id] = !host ? JSON.stringify([{ host: '127.0.0.1', hello: JSON.parse(await line('')) }]) : await line(text); } catch { results[id] = ''; }
                dev2.win.WifiSync.nativeDone(id);
            }
        }
    });
    const input = { value: '' }; let pairBtn = null;
    const boxes = { 'settings-card-wifi': {}, 'wifi-sync-content': { replaceChildren(...c) { pairBtn = c.find(x => x && ['חבר', 'סנכרן עכשיו'].includes(x.textContent)) || pairBtn; } }, 'wifi-code-input': input };
    const origGetEl = dev2.win.document.getElementById;
    dev2.win.document.getElementById = id => boxes[id] || origGetEl(id);
    dev2.win.document.createElement = () => ({ append(...c) { pairBtn = c.find(x => x && x.textContent === 'חבר') || pairBtn; }, setAttribute() {}, classList: { toggle() {} } });
    const pairCode = server.startPairing().code;
    await dev2.win.WifiSync.render();
    input.value = pairCode;
    await dev2.win.WifiSync.render();
    await pairBtn.onclick();
    dev1.net.status = 402; dev2.net.status = 402;
    const lmBefore = dev1.win.gameState.lastModified;
    for (let i = 0; i < 3; i++) await dev2.win.WifiSync.sync(false);
    assert.equal(dev1.win.gameState.lastModified, lmBefore, 'Wi-Fi sync must settle without advancing lastModified');
    server.close();
    fs.rmSync(folder, { recursive: true, force: true });

    console.log('✓ legacy summer 9: start, backup, adoptPlan, dual summer+regular 9, idempotency, cloud/Wi-Fi settle, and summer titles');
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
        // 1. Phone touch test: dropzone hidden until drag, bottom-edge auto-scroll, invalid refusal, valid drop, undo, auto-prune rules
        await withPage(site, BASE_PORT, { width: 390, height: 844, mobile: true, touch: true }, async ({ send, ev, until, openMap }) => {
            await ev(`if (typeof fitFlowchartToWidth === 'function') fitFlowchartToWidth();`);
            await wait(300);

            assert.equal(await ev(`Boolean(document.getElementById('fc-new-semester-dropzone'))`), false, 'dropzone must be hidden when not dragging');
            const { valid, invalid } = await pickCandidates(ev);

            // 1a. Invalid course dropped on "סמסטר חדש" is refused and does not create Semester 9
            const invPt = await scrollNodeIntoView(ev, invalid.code);
            await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: invPt.x, y: invPt.y, id: 1 }] });
            await wait(520);
            const dzDuringInvalid = await getDropzoneCenter(ev);
            assert.ok(dzDuringInvalid && dzDuringInvalid.text.includes('סמסטר חדש') && dzDuringInvalid.text.includes('9'), `dropzone missing text during drag: ${JSON.stringify(dzDuringInvalid)}`);

            // Scroll down to reveal dropzone while dragging via bottom edge
            const wrapBottom = await ev(`document.getElementById('flowchart-scroll-wrapper').getBoundingClientRect().bottom`);
            await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: invPt.x, y: wrapBottom - 16, id: 1 }] });
            for (let i = 0; i < 20; i++) {
                await wait(100);
                const dzNow = await getDropzoneCenter(ev);
                if (dzNow && dzNow.y < dzNow.wrapBottom - 6 && dzNow.y > dzNow.wrapTop) break;
            }
            const dzInvReady = await getDropzoneCenter(ev);
            await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: dzInvReady.x, y: dzInvReady.y, id: 1 }] });
            await wait(100);
            const invClasses = await ev(`document.getElementById('fc-new-semester-dropzone').className`);
            assert.ok(invClasses.includes('fc-drop-target-invalid'), `invalid course should mark dropzone invalid: ${invClasses}`);
            await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await wait(250);
            assert.equal(await ev(`Boolean(document.getElementById('fc-new-semester-dropzone'))`), false, 'dropzone must disappear after invalid drop');
            assert.equal(await ev(`Boolean((gameState.degreePlan || []).find(s => Number(s.semester) === 9))`), false, 'invalid drop must not create Semester 9');
            assert.equal(await ev(`Number(gameState.courses['${invalid.code}'].semester)`), invalid.srcSem, 'invalid course must stay in original semester');

            // 1b. Valid course long-pressed near top/middle while zoomed in so vertical scroll is required -> dragged to bottom edge -> auto-scroll reveals dropzone -> drop creates Semester 9
            await ev(`if (typeof setFlowchartZoom === 'function') setFlowchartZoom(0.65);`);
            await wait(200);
            const vPt = await scrollNodeIntoView(ev, valid.code);
            const scrollMetrics = await ev(`(() => { const w = document.getElementById('flowchart-scroll-wrapper'); return { sh: w.scrollHeight, ch: w.clientHeight, st: w.scrollTop }; })()`);
            assert.ok(scrollMetrics.sh > scrollMetrics.ch + 40, `expected scrollable map height before auto-scroll test: ${JSON.stringify(scrollMetrics)}`);
            const startScroll = scrollMetrics.st;
            await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: vPt.x, y: vPt.y, id: 1 }] });
            await wait(520);
            const wr = await ev(`(() => { const r = document.getElementById('flowchart-scroll-wrapper').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; })()`);
            await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: (wr.left + wr.right) / 2, y: wr.bottom - 14, id: 1 }] });
            let scrolledDown = false;
            for (let i = 0; i < 60; i++) {
                await wait(100);
                const curScroll = await ev(`document.getElementById('flowchart-scroll-wrapper').scrollTop`);
                if (curScroll > startScroll + 10) scrolledDown = true;
                const dzNow = await getDropzoneCenter(ev);
                if (dzNow && dzNow.top >= wr.top && dzNow.bottom <= wr.bottom + 8) break;
            }
            assert.ok(scrolledDown, 'dragging near bottom edge must auto-scroll the map downward');
            const dzValReady = await getDropzoneCenter(ev);
            await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: dzValReady.x, y: Math.min(dzValReady.y, wr.bottom - 12), id: 1 }] });
            await wait(100);
            const valClasses = await ev(`document.getElementById('fc-new-semester-dropzone').className`);
            assert.ok(valClasses.includes('fc-drop-target') && !valClasses.includes('invalid'), `valid course should highlight dropzone: ${valClasses}`);
            await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
            await wait(300);

            const afterDrop = await ev(`(() => {
                const s9 = (gameState.degreePlan || []).find(s => Number(s.semester) === 9);
                const undoBtn = document.querySelector('.ast-toast-action');
                return {
                    hasDz: Boolean(document.getElementById('fc-new-semester-dropzone')),
                    hasGhost: Boolean(document.getElementById('fc-touch-drag-ghost')),
                    hasBand9: Boolean(document.querySelector('.fc-semester-band[data-sem="9"]')),
                    courseSem: Number(gameState.courses['${valid.code}'].semester),
                    hasS9: Boolean(s9),
                    createdByMapDrag: Boolean(s9 && s9.createdByMapDrag),
                    hasUndo: Boolean(undoBtn)
                };
            })()`);
            assert.deepEqual(afterDrop, {
                hasDz: false, hasGhost: false, hasBand9: true, courseSem: 9,
                hasS9: true, createdByMapDrag: true, hasUndo: true
            }, `touch drop to new semester failed: ${JSON.stringify(afterDrop)}`);

            // 1c. Undo removes Semester 9 and returns course
            await ev(`document.querySelector('.ast-toast-action').click();`);
            await wait(300);
            const afterUndo = await ev(`(() => ({
                courseSem: Number(gameState.courses['${valid.code}'].semester),
                hasS9: Boolean((gameState.degreePlan || []).find(s => Number(s.semester) === 9)),
                hasBand9: Boolean(document.querySelector('.fc-semester-band[data-sem="9"]'))
            }))()`);
            assert.deepEqual(afterUndo, { courseSem: valid.srcSem, hasS9: false, hasBand9: false }, `undo did not remove Semester 9: ${JSON.stringify(afterUndo)}`);

            // 1d. Empty drag-created Semester 9 auto-removes when emptied; planner-created Semester 9 and Semester 8 stay
            await ev(`DegreePlanner.moveCourseToNewSemester('${valid.code}');`);
            assert.equal(await ev(`Boolean((gameState.degreePlan || []).find(s => Number(s.semester) === 9))`), true);
            await ev(`DegreePlanner.setCourseSemester('${valid.code}', ${valid.srcSem});`);
            assert.equal(await ev(`Boolean((gameState.degreePlan || []).find(s => Number(s.semester) === 9))`), false, 'empty drag-created Semester 9 should be removed automatically');

            await ev(`window.addNewSemester();`);
            await wait(150);
            await ev(`DegreePlanner.setCourseSemester('${valid.code}', 9); DegreePlanner.setCourseSemester('${valid.code}', ${valid.srcSem});`);
            assert.equal(await ev(`Boolean((gameState.degreePlan || []).find(s => Number(s.semester) === 9))`), true, 'planner-created Semester 9 must NOT be removed when empty');

            // Remove manual Sem 9 cleanly, then test emptying Sem 8 never removes Sem 8
            await ev(`gameState.degreePlan = gameState.degreePlan.filter(s => Number(s.semester) !== 9); DegreePlanner.saveCustomPlan(true);`);
            await ev(`(() => { const s8 = gameState.degreePlan.find(s => Number(s.semester) === 8); if (s8) s8.courses = []; DegreePlanner.setCourseSemester('${valid.code}', ${valid.srcSem}); })()`);
            assert.equal(await ev(`Boolean((gameState.degreePlan || []).find(s => Number(s.semester) === 8))`), true, 'original Semester 8 must never be removed');

            // 1e. Move course to Semester 9, RELOAD (restart), verify map, planner, tasks filter, course modal, stats, grade sheet, backup/restore
            await ev(`DegreePlanner.moveCourseToNewSemester('${valid.code}');`);
            await ev(`(() => { const c = gameState.courses['${valid.code}']; if (!Array.isArray(c.tasks)) c.tasks = []; c.tasks.push({ id: 't_sem9_qa', title: 'בדיקת סמסטר 9', type: 'hw', status: 'not_started', completed: false }); saveState(true); })()`);
            await openMap();

            const afterReload = await ev(`(() => ({
                courseSem: Number(gameState.courses['${valid.code}'].semester),
                hasBand9: Boolean(document.querySelector('.fc-semester-band[data-sem="9"]')),
                hasS9Plan: Boolean((gameState.degreePlan || []).find(s => Number(s.semester) === 9))
            }))()`);
            assert.deepEqual(afterReload, { courseSem: 9, hasBand9: true, hasS9Plan: true }, `restart lost Semester 9: ${JSON.stringify(afterReload)}`);

            // Planner tab shows Semester 9 with the course
            await ev(`switchTab('planner');`);
            await wait(350);
            const plannerHas9 = await ev(`Boolean(document.querySelector('.planner-semester-col[data-semester="9"] [data-code="${valid.code}"], .planner-semester-col[data-semester="9"]'))`);
            assert.equal(plannerHas9, true, 'planner must show Semester 9 column');

            // Tasks tab semester filter contains Semester 9 and filters to its task
            await ev(`switchTab('tasks');`);
            await wait(300);
            const filterHas9 = await ev(`Boolean(document.querySelector('#notion-semester-filter-popover .notion-sem-opt-cb[data-sem="9"]'))`);
            assert.equal(filterHas9, true, 'task semester filter must include Semester 9');
            await ev(`(() => {
                document.querySelectorAll('#notion-semester-filter-popover .notion-sem-opt-cb').forEach(cb => { cb.checked = cb.getAttribute('data-sem') === '9'; });
                const cb9 = document.querySelector('#notion-semester-filter-popover .notion-sem-opt-cb[data-sem="9"]');
                cb9.dispatchEvent(new Event('change', { bubbles: true }));
            })()`);
            await wait(200);
            const tasksText = await ev(`(document.getElementById('notion-tasks-tbody') || document.body).textContent`);
            assert.ok(tasksText.includes('בדיקת סמסטר 9'), 'Semester 9 task must appear when filtering by Semester 9');

            // Course Details modal shows value 9
            await ev(`openCourseDetails('${valid.code}');`);
            await wait(200);
            assert.equal(await ev(`document.getElementById('modal-course-semester-select').value`), '9', 'course modal semester select must show 9');
            await ev(`document.getElementById('course-modal-close').click();`);

            // Averages, analytics, grade sheet include Semester 9 (not summer)
            await ev(`(() => { const c = gameState.courses['${valid.code}']; c.status = 'mastered'; c.grade = 95; recalculateCourseStates(); saveState(true); updateHud(); renderAnalyticsCharts(); })()`);
            assert.equal(await ev(`getSemesterStats(9).gpa`), 95, 'getSemesterStats(9) must compute GPA for Semester 9');
            assert.ok((await ev(`document.getElementById('stat-gpa-semesters-hint').innerText`)).includes('95.00'), 'GPA hint must include Semester 9');
            const gsSem9 = await ev(`(() => { const d = GradeSheet.getTranscriptData(); return d.semesters.find(s => Number(s.semester) === 9); })()`);
            assert.ok(gsSem9 && gsSem9.courses.length >= 1 && !gsSem9.name.includes('קיץ'), `GradeSheet must list Semester 9 as regular semester, got: ${JSON.stringify(gsSem9)}`);

            // Backup export & restore keeps Semester 9
            const backupJson = await ev(`JSON.stringify(gameState)`);
            await ev(`gameState.degreePlan = gameState.degreePlan.filter(s => Number(s.semester) !== 9); delete gameState.courses['${valid.code}']; replaceStateFromBackup(validateAndSanitizeImportedRevision(${JSON.stringify(backupJson)})); recalculateCourseStates(); saveState(true);`);
            assert.equal(await ev(`Number(gameState.courses['${valid.code}'].semester)`), 9, 'backup restore lost course in Semester 9');
            assert.equal(await ev(`Boolean((gameState.degreePlan || []).find(s => Number(s.semester) === 9))`), true, 'backup restore lost Semester 9 in degreePlan');

            console.log('✓ phone touch (390x844): dropzone, auto-scroll, invalid refusal, valid drop, undo, auto-prune, restart, planner, filters, course window, GPA/stats, grade sheet, backup/restore');
        });

        // 2. Desktop mouse & pen drag test + single-click regression
        await withPage(site, BASE_PORT + 1, { width: 1280, height: 800, mobile: false, touch: false }, async ({ send, ev, until }) => {
            const { valid } = await pickCandidates(ev);

            // 2a. Single click still opens Course Details modal
            const pt1 = await scrollNodeIntoView(ev, valid.code);
            await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt1.x, y: pt1.y, button: 'left', clickCount: 1 });
            await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt1.x, y: pt1.y, button: 'left', clickCount: 1 });
            await until(`document.getElementById('course-modal').classList.contains('active')`, 'desktop single click did not open course modal', 25);
            await ev(`document.getElementById('course-modal-close').click();`);
            await wait(150);

            // 2b. Mouse drag onto "סמסטר חדש" creates Semester 9 without opening Course Details modal
            const pt2 = await scrollNodeIntoView(ev, valid.code);
            await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt2.x, y: pt2.y, button: 'left', clickCount: 1 });
            await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt2.x, y: pt2.y + 18, buttons: 1 });
            await wait(150);
            const dzMouse = await ev(`(() => { const dz = document.getElementById('fc-new-semester-dropzone'); if (dz) dz.scrollIntoView({ behavior: 'instant', block: 'end' }); return Boolean(dz); })()`);
            assert.equal(dzMouse, true, 'mouse drag did not show new semester dropzone');
            const dzPt = await getDropzoneCenter(ev);
            await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dzPt.x, y: dzPt.y, buttons: 1 });
            await wait(80);
            await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dzPt.x, y: dzPt.y, button: 'left', clickCount: 1 });
            await wait(300);

            assert.equal(await ev(`Number(gameState.courses['${valid.code}'].semester)`), 9, 'mouse drag did not move course to Semester 9');
            assert.equal(await ev(`document.getElementById('course-modal').classList.contains('active')`), false, 'mouse drag must not open course modal');

            // Undo before pen test
            await ev(`document.querySelector('.ast-toast-action').click();`);
            await wait(250);
            assert.equal(await ev(`Boolean((gameState.degreePlan || []).find(s => Number(s.semester) === 9))`), false, 'mouse undo failed');

            // 2c. Pen PointerEvent long-press + drag onto "סמסטר חדש"
            const pt3 = await scrollNodeIntoView(ev, valid.code);
            await ev(`(() => {
                const ng = document.querySelector('.fc-node-group[data-code="${valid.code}"]');
                ng.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 77, pointerType: 'pen', clientX: ${pt3.x}, clientY: ${pt3.y}, bubbles: true, cancelable: true }));
            })()`);
            await wait(520);
            const dzPen = await ev(`(() => { const dz = document.getElementById('fc-new-semester-dropzone'); if (dz) dz.scrollIntoView({ behavior: 'instant', block: 'end' }); return Boolean(dz); })()`);
            assert.equal(dzPen, true, 'pen long-press did not show new semester dropzone');
            const dzPenPt = await getDropzoneCenter(ev);
            await ev(`(() => {
                window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 77, pointerType: 'pen', clientX: ${dzPenPt.x}, clientY: ${dzPenPt.y}, bubbles: true, cancelable: true }));
                window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 77, pointerType: 'pen', clientX: ${dzPenPt.x}, clientY: ${dzPenPt.y}, bubbles: true, cancelable: true }));
            })()`);
            await wait(300);
            assert.equal(await ev(`Number(gameState.courses['${valid.code}'].semester)`), 9, 'pen drag did not move course to Semester 9');

            console.log('✓ desktop mouse & pen (1280x800): click regression, mouse drag + undo, pen drag');
        });

        // 3. Two-device sync check (Wi-Fi + cloud)
        await runSyncCheck();

        // 4. Legacy summer 9 migration, dual sem-9, idempotency, sync settle, and summer year titles
        await runLegacySummerAndTitleChecks(site);
    } finally {
        server.close();
    }
})().catch(e => {
    console.error('✗', e.message);
    process.exit(1);
});
