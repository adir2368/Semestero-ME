// Verifies Round 1 Supabase egress fixes in real headless Chrome against a local fake Postgres cloud.
// Covers: 2 updated devices (10 min, 0 echoes), 1 old + 1 updated device (<= 1 echo), concurrent edits,
// killed before 30s upload, startup p_known + restore + quota error + exit flush, 21-day 402 outage,
// and owner statistics loaded only when the statistics modal opens.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawn } = require('child_process');
const { createCloudDb, OWNER_PASSWORD } = require('./helpers/cloud_db');

const ROOT = path.join(__dirname, '..');
const wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }

const STUDENT_SAMPLE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));
function clone(v) { return JSON.parse(JSON.stringify(v)); }

// Transforms current files into the exact pre-Round-1 (v4.2.1) behavior for the self-contained old-device test.
function mustReplace(src, target, replacement, label) {
    assert(src.includes(target), 'Old-device transform failed to find: ' + label);
    return src.replace(target, replacement);
}

function buildOldAuthSync(src) {
    let out = src;
    out = mustReplace(out, 'const CLOUD_UPLOAD_DEBOUNCE_MS = 30000;', 'const CLOUD_UPLOAD_DEBOUNCE_MS = 1200;', 'upload debounce');
    out = mustReplace(out, 'const CLOUD_POLL_INTERVAL_MS = 5 * 60 * 1000;', 'const CLOUD_POLL_INTERVAL_MS = 30000;', 'poll interval');
    out = mustReplace(
        out,
        "['lastModified', 'degreePlanUpdatedAt', 'usageTelemetry', 'account_password', 'account_password_hash', 'password']",
        "['lastModified', 'usageTelemetry', 'account_password', 'account_password_hash', 'password']",
        'canonicalStateForDiff'
    );
    out = mustReplace(out, 'this.pullLatestStateFromCloud(false);', 'this.pullLatestStateFromCloud(true);', 'startup pull');
    out = mustReplace(
        out,
        'window.DegreePlanner.adoptPlanFromState(finalState.degreePlan, finalState.degreePlanUnassigned, { fromSync: true });',
        'window.DegreePlanner.adoptPlanFromState(finalState.degreePlan, finalState.degreePlanUnassigned);',
        'showMergedState adoptPlanFromState'
    );
    out = mustReplace(
        out,
        'notifyStateChanged({ forceAll: true, skipSave: isApplyingRemoteUpdate });',
        'notifyStateChanged({ forceAll: true });',
        'refreshAllAppViews notifyStateChanged'
    );
    return out;
}

function buildOldPlannerModule(src) {
    const rx = /if \(fromSync\) \{\s*removeOldPlanCopies\(\);\s*\} else if \(forceSave \|\| afterPlanJson !== beforePlanJson\) \{\s*saveCustomPlan\(true\);\s*\}/;
    assert(rx.test(src), 'Old-device transform failed to find: planner adoptPlanFromState saveCustomPlan');
    return src.replace(rx, 'saveCustomPlan(true);');
}

// Virtual clock injected before app scripts: short timers (<= 250ms) run in real time; longer sync timers
// wait in a virtual queue driven deterministically by the test runner.
function makeVirtualClockScript(initialNowMs) {
    return `(() => {
        const realDateNow = Date.now.bind(Date);
        const realSetTimeout = window.setTimeout.bind(window);
        const realClearTimeout = window.clearTimeout.bind(window);
        const realSetInterval = window.setInterval.bind(window);
        const realClearInterval = window.clearInterval.bind(window);
        let vNow = ${JSON.stringify(initialNowMs)};
        let nextId = 900000;
        const timers = new Map();
        Date.now = () => vNow;
        window.setTimeout = (fn, delay = 0, ...args) => {
            const ms = Number(delay) || 0;
            if (ms <= 250) return realSetTimeout(fn, ms, ...args);
            const id = ++nextId;
            timers.set(id, { id, fn, args, due: vNow + ms, interval: 0 });
            return id;
        };
        window.clearTimeout = (id) => {
            if (timers.has(id)) { timers.delete(id); return; }
            return realClearTimeout(id);
        };
        window.setInterval = (fn, delay = 0, ...args) => {
            const ms = Number(delay) || 0;
            if (ms <= 250) return realSetInterval(fn, ms, ...args);
            const id = ++nextId;
            timers.set(id, { id, fn, args, due: vNow + ms, interval: ms });
            return id;
        };
        window.clearInterval = (id) => {
            if (timers.has(id)) { timers.delete(id); return; }
            return realClearInterval(id);
        };
        window.__vNow = () => vNow;
        window.__setVirtualNow = (ts) => { vNow = Number(ts); return vNow; };
        window.__nextVirtualDue = () => {
            let best = null;
            for (const t of timers.values()) {
                if (best === null || t.due < best) best = t.due;
            }
            return best;
        };
        window.__fireVirtualDue = (upTo) => {
            let fired = 0;
            vNow = Math.max(vNow, upTo);
            const due = [...timers.values()].filter(t => t.due <= upTo).sort((a, b) => a.due - b.due);
            for (const t of due) {
                if (!timers.has(t.id)) continue;
                if (t.interval > 0) t.due = vNow + t.interval;
                else timers.delete(t.id);
                fired++;
                try {
                    if (typeof t.fn === 'function') t.fn(...t.args);
                } catch (e) { console.error('[VirtualClock]', e); }
            }
            return fired;
        };
        try { sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); } catch (e) {}
    })();`;
}

let browser;
let closeBrowser = async () => {};
let server;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-egress-r1-'));
const stop = async code => {
    try { await closeBrowser(); } catch {}
    await wait(300);
    if (browser) browser.kill();
    if (server) server.close();
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
    process.exit(code);
};

(async () => {
    const baseStudents = ['two', 'mix', 'both', 'kill', 'start', 'outage', 'owner_check', 'race_start', 'race_pre', 'race_save', 'race_wait', 'cont'].map(k => {
        const s = clone(STUDENT_SAMPLE);
        s.student_name = 'Student ' + k;
        s.lastModified = 1798620000000;
        s.degreePlanUpdatedAt = 1798620000000;
        s.courses['104031'] = s.courses['104031'] || { id: '104031', code: '104031', name: 'Calc 1', credits: 5, semester: 1, status: 'completed', grade: 80, tasks: [] };
        s.courses['104031'].tasks = [{ id: 'hw1', title: 'HW 1', completed: false, status: 'not_started' }];
        s.courses['104032'] = s.courses['104032'] || { id: '104032', code: '104032', name: 'Calc 2', credits: 5, semester: 2, status: 'active', grade: null, tasks: [] };
        s.courses['104032'].tasks = [];
        return { id: 'st_' + k, name: 'Student ' + k, email: k + '@example.com', password: 'strong-password-1', state: s };
    });
    const cloud = await createCloudDb({ students: baseStudents });
    await cloud.close();
    await cloud.upgrade();

    const ownerState = clone(STUDENT_SAMPLE);
    ownerState.student_name = 'אדיר משה';
    ownerState.gpa = 90;
    ownerState.credits = 55;
    ownerState.courses['104041'] = { id: '104041', code: '104041', name: 'Calc 1', credits: 5, semester: 1, status: 'mastered', grade: 90, tasks: [] };
    ownerState.lastModified = 1798620000000;
    await cloud.db.query('update public.user_states set state_json = $1 where user_id = $2', [ownerState, 'adir_moshe']);

    const oldAuthJs = buildOldAuthSync(fs.readFileSync(path.join(ROOT, 'auth_sync.js'), 'utf8'));
    const oldPlannerJs = buildOldPlannerModule(fs.readFileSync(path.join(ROOT, 'planner_module.js'), 'utf8'));
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };

    server = http.createServer((req, res) => {
        let reqPath = decodeURIComponent(req.url.split('?')[0]);
        if (reqPath === '/blank') {
            res.writeHead(200, { 'content-type': 'text/html' });
            return res.end('<title>blank</title>');
        }
        if (reqPath.startsWith('/old/')) {
            reqPath = reqPath.slice(4);
            if (reqPath === '/auth_sync.js') {
                res.writeHead(200, { 'content-type': 'text/javascript' });
                return res.end(oldAuthJs);
            }
            if (reqPath === '/planner_module.js') {
                res.writeHead(200, { 'content-type': 'text/javascript' });
                return res.end(oldPlannerJs);
            }
        }
        const filePath = path.join(ROOT, reqPath);
        fs.readFile(filePath, (err, buf) => {
            res.writeHead(err ? 404 : 200, { 'content-type': types[path.extname(filePath)] || 'application/octet-stream' });
            res.end(err ? '' : buf);
        });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const site = `http://127.0.0.1:${server.address().port}`;
    const dport = +process.env.TEST_PORT || 12400 + process.pid % 400;

    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + dport, '--user-data-dir=' + profile, '--no-first-run', '--window-size=1280,800', 'about:blank'], { stdio: 'ignore' });
    let version;
    for (let i = 0; i < 60 && !version; i++) {
        await wait(250);
        try { version = await (await fetch(`http://127.0.0.1:${dport}/json/version`)).json(); } catch {}
    }
    assert(version, 'Chrome debugging endpoint did not start');
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise(r => ws.onopen = r);
    let msgId = 0;
    const pending = {};
    const handlers = new Map();
    ws.onmessage = m => {
        const d = JSON.parse(m.data);
        if (d.id && pending[d.id]) {
            pending[d.id](d.result || { failed: d.error });
            delete pending[d.id];
            return;
        }
        const h = handlers.get(d.sessionId);
        if (h) h(d);
    };
    const command = (method, params = {}, sessionId) => new Promise(r => {
        pending[++msgId] = r;
        ws.send(JSON.stringify({ id: msgId, method, params, sessionId }));
    });
    closeBrowser = () => Promise.race([command('Browser.close'), new Promise(r => setTimeout(r, 2500))]);

    const row = async uid => (await cloud.db.query('select state_json, updated_at from public.user_states where user_id = $1', [uid])).rows[0];

    let globalNow = 1798620000000;
    const openDevice = async ({ name, old = false, storage = null, initialNow = globalNow, net = null, pauseStartupRpc = null } = {}) => {
        const stateNet = net || { status: 0, online: true };
        const rpcLog = [];
        let inFlight = 0;
        let pausedCount = 0;
        const pausedGates = [];
        const pauseNextRpc = fnName => {
            let onStart, onRelease;
            const started = new Promise(r => { onStart = r; });
            const released = new Promise(r => { onRelease = r; });
            const gate = { fn: fnName, started, onStart, released, release: () => onRelease() };
            pausedGates.push(gate);
            return gate;
        };
        const startupGate = pauseStartupRpc ? pauseNextRpc(pauseStartupRpc) : null;
        const { browserContextId } = await command('Target.createBrowserContext');
        const { targetId } = await command('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
        const send = (method, params = {}) => command(method, params, sessionId);

        handlers.set(sessionId, async d => {
            if (d.method === 'Page.javascriptDialogOpening') {
                await send('Page.handleJavaScriptDialog', { accept: true });
                return;
            }
            if (d.method !== 'Fetch.requestPaused') return;
            const { requestId, request: q } = d.params;
            const reply = (status, bodyObj) => {
                const bodyStr = JSON.stringify(bodyObj);
                return send('Fetch.fulfillRequest', {
                    requestId,
                    responseCode: status,
                    responseHeaders: [
                        { name: 'access-control-allow-origin', value: '*' },
                        { name: 'access-control-allow-headers', value: 'authorization,apikey,content-type,x-client-info,x-supabase-api-version,content-profile' },
                        { name: 'access-control-allow-methods', value: 'GET,POST,OPTIONS' },
                        { name: 'content-type', value: 'application/json' }
                    ],
                    body: Buffer.from(bodyStr).toString('base64')
                });
            };
            if (q.method === 'OPTIONS') return reply(200, {});
            const url = new URL(q.url);
            const fn = (url.pathname.match(/rpc\/(\w+)$/) || [])[1];
            if (!fn) return reply(404, { message: 'unexpected ' + url.pathname });
            const rawBody = q.postData || '{}';
            const args = JSON.parse(rawBody);
            inFlight++;
            try {
                const gateIdx = pausedGates.findIndex(g => g.fn === fn);
                if (gateIdx !== -1) {
                    const gate = pausedGates.splice(gateIdx, 1)[0];
                    pausedCount++;
                    gate.onStart(args);
                    try { await gate.released; } finally { pausedCount--; }
                }
                if (!stateNet.online) {
                    rpcLog.push({ device: name, fn, args, status: 0, reqBytes: Buffer.byteLength(rawBody), resBytes: 0, unchanged: false });
                    await send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' });
                    return;
                }
                if (stateNet.status) {
                    const errBody = { message: 'Service for this project is restricted' };
                    rpcLog.push({ device: name, fn, args, status: stateNet.status, reqBytes: Buffer.byteLength(rawBody), resBytes: Buffer.byteLength(JSON.stringify(errBody)), unchanged: false });
                    return await reply(stateNet.status, errBody);
                }
                const res = await cloud.rpc(fn, args);
                const payload = res.error ? res.error : res.data;
                const status = res.error ? 400 : 200;
                const resBytes = Buffer.byteLength(JSON.stringify(payload));
                rpcLog.push({ device: name, fn, args, status, reqBytes: Buffer.byteLength(rawBody), resBytes, unchanged: Boolean(payload && payload.unchanged) });
                await reply(status, payload);
            } catch (e) {
                await reply(500, { message: e.message });
            } finally {
                inFlight--;
            }
        });

        await send('Runtime.enable');
        await send('Page.enable');
        await send('Network.enable');
        await send('Network.setBlockedURLs', { urls: ['*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*', '*idofangbentov*', '*technion-sap-info-fetcher*'] });
        await send('Network.setBypassServiceWorker', { bypass: true });
        await send('Fetch.enable', { patterns: [{ urlPattern: '*supabase.co*' }] });
        await send('Page.addScriptToEvaluateOnNewDocument', { source: makeVirtualClockScript(initialNow) });

        const ev = async e => {
            const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true });
            if (r.failed || r.exceptionDetails) {
                throw new Error(name + ' eval failed: ' + JSON.stringify(r.failed || (r.exceptionDetails.exception || {}).description || r.exceptionDetails.text));
            }
            return r.result.value;
        };
        const waitIdle = async (extraMs = 120) => {
            for (let i = 0; i < 60 && inFlight > pausedCount; i++) await wait(50);
            await wait(extraMs);
            for (let i = 0; i < 60 && inFlight > pausedCount; i++) await wait(50);
        };
        const pageUrl = site + (old ? '/old/index.html' : '/index.html');
        if (storage) {
            await send('Page.navigate', { url: site + '/blank' });
            for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
            await ev(`Object.entries(${JSON.stringify(storage)}).forEach(([k, v]) => localStorage.setItem(k, v)); true`);
        }
        await send('Page.navigate', { url: pageUrl });
        let ready = false;
        for (let i = 0; i < 200 && !ready; i++) {
            await wait(150);
            ready = await ev(`document.readyState === 'complete' && typeof AuthSync === 'object' && typeof gameState === 'object' && typeof DegreePlanner === 'object'`).catch(() => false);
        }
        assert(ready, name + ' did not finish loading');
        await ev(`localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); document.querySelectorAll('.modal-overlay.active').forEach(m => m.classList.remove('active')); true`);
        if (!startupGate) await waitIdle(250);

        return {
            name,
            old,
            ev,
            net: stateNet,
            rpcLog,
            waitIdle,
            pauseNextRpc,
            startupGate,
            dumpStorage: () => ev(`Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)]))`),
            count: fn => rpcLog.filter(x => x.fn === fn).length,
            clearLog: () => { rpcLog.length = 0; },
            close: async () => {
                while (pausedGates.length) pausedGates.pop().release();
                handlers.delete(sessionId);
                await command('Target.disposeBrowserContext', { browserContextId });
            }
        };
    };

    // Advances virtual time across one or more devices in chronological timer order, settling async RPCs after each step.
    async function advance(devices, durationMs) {
        const end = globalNow + durationMs;
        for (let iter = 0; iter < 500; iter++) {
            let nextDue = null;
            for (const d of devices) {
                const due = await d.ev('window.__nextVirtualDue()');
                if (due !== null && due <= end && (nextDue === null || due < nextDue)) {
                    nextDue = due;
                }
            }
            if (nextDue === null) break;
            globalNow = nextDue;
            for (const d of devices) {
                await d.ev(`window.__fireVirtualDue(${nextDue})`);
            }
            for (const d of devices) await d.waitIdle(40);
        }
        globalNow = end;
        for (const d of devices) {
            await d.ev(`window.__setVirtualNow(${end})`);
            await d.waitIdle(40);
        }
    }

    const ok = async (label, fn) => {
        await fn();
        console.log('✓', label);
    };

    const PLAN_COURSE = '00360093';

    // 1. Two updated devices + 1 edit over 10 minutes
    await ok('two updated devices and one edit produce zero extra uploads over 10 minutes', async () => {
        const d1 = await openDevice({ name: 'new1' });
        const d2 = await openDevice({ name: 'new2' });
        try {
            assert.equal(await d1.ev(`AuthSync.loginWithPassword('two@example.com', 'strong-password-1')`), true);
            assert.equal(await d2.ev(`AuthSync.loginWithPassword('two@example.com', 'strong-password-1')`), true);
            await d1.waitIdle(200); await d2.waitIdle(200);
            d1.clearLog(); d2.clearLog();

            // Edit 1: grade edit (local saves immediately, upload waits 30s)
            await d1.ev(`(() => { gameState.courses['104031'].grade = 94; gameState.courses['104031'].gradeUpdatedAt = Date.now(); if (typeof recalculateCourseStates === 'function') recalculateCourseStates(); saveState(true); })()`);
            assert.equal(await d1.ev(`JSON.parse(localStorage.getItem('ast_user_state_st_two')).courses['104031'].grade`), 94);
            await advance([d1, d2], 15000);
            assert.equal(d1.count('sem_save'), 0, 'must wait 30s before uploading');
            await advance([d1, d2], 16000);
            assert.equal(d1.count('sem_save'), 1, 'must upload once at 30s');

            // Advance 10 full minutes: d2 polls at 5 min and 10 min, downloads once, zero echo uploads
            await advance([d1, d2], 10 * 60 * 1000);
            assert.equal(await d2.ev(`gameState.courses['104031'].grade`), 94);
            assert.equal(d1.count('sem_save'), 1, 'd1 must not echo-upload');
            assert.equal(d2.count('sem_save'), 0, 'd2 must not echo-upload');
            assert(d2.count('sem_load') <= 3, 'periodic poll must be every 5 minutes, got ' + d2.count('sem_load'));

            // Edit 2: real planner edit must still sync
            d1.clearLog(); d2.clearLog();
            const moved = await d1.ev(`DegreePlanner.setCourseSemester('${PLAN_COURSE}', 8)`);
            assert.equal(moved, true);
            await advance([d1, d2], 31000);
            assert.equal(d1.count('sem_save'), 1, 'real planner edit must upload');
            await d2.ev(`AuthSync.pullLatestStateFromCloud(false)`);
            await d2.waitIdle(150);
            assert.equal(await d2.ev(`(gameState.degreePlan.find(s => s.courses.some(c => c.code === '${PLAN_COURSE}')) || {}).semester`), 8);
            await advance([d1, d2], 10 * 60 * 1000);
            assert.equal(d1.count('sem_save'), 1, 'no echo after real planner edit');
            assert.equal(d2.count('sem_save'), 0, 'no echo on receiving device after real planner edit');

            // Return-to-app check still works
            const loadsBeforeFocus = d2.count('sem_load');
            await d2.ev(`window.dispatchEvent(new Event('focus'))`);
            await d2.waitIdle(150);
            assert.equal(d2.count('sem_load'), loadsBeforeFocus + 1, 'return-to-app focus check must still run');
        } finally {
            await d1.close();
            await d2.close();
        }
    });

    // 2. One old device (v4.2.1) + one updated device (Round 1) must stop after at most one echo
    await ok('one old device and one updated device stop after at most one echo', async () => {
        const updated = await openDevice({ name: 'updated' });
        const oldDev = await openDevice({ name: 'old', old: true });
        try {
            assert.equal(await updated.ev(`AuthSync.loginWithPassword('mix@example.com', 'strong-password-1')`), true);
            assert.equal(await oldDev.ev(`AuthSync.loginWithPassword('mix@example.com', 'strong-password-1')`), true);
            await updated.waitIdle(200); await oldDev.waitIdle(200);
            await advance([updated, oldDev], 65000); // let login-time old-device poll & echo settle before testing 1 edit
            updated.clearLog(); oldDev.clearLog();

            // Updated device makes 1 edit
            await updated.ev(`(() => { gameState.courses['104031'].grade = 88; gameState.courses['104031'].gradeUpdatedAt = Date.now(); if (typeof recalculateCourseStates === 'function') recalculateCourseStates(); saveState(true); })()`);
            await advance([updated, oldDev], 31000);
            assert.equal(updated.count('sem_save'), 1, 'updated device uploads the real edit once');

            // Let old device poll, download, stamp degreePlanUpdatedAt, echo once, and let 10 minutes pass
            await advance([updated, oldDev], 10 * 60 * 1000);
            assert.equal(await oldDev.ev(`gameState.courses['104031'].grade`), 88);
            const updatedSaves = updated.count('sem_save');
            const oldSaves = oldDev.count('sem_save');
            assert.equal(updatedSaves, 1, 'updated device must never echo back (got ' + updatedSaves + ')');
            assert(oldSaves <= 1, 'old device must echo at most once (got ' + oldSaves + ')');

            // Reverse direction: old device makes a real edit, updated device absorbs with 0 echoes
            updated.clearLog(); oldDev.clearLog();
            await oldDev.ev(`(() => { gameState.courses['104032'].grade = 79; gameState.courses['104032'].gradeUpdatedAt = Date.now(); if (typeof recalculateCourseStates === 'function') recalculateCourseStates(); saveState(true); })()`);
            await advance([updated, oldDev], 10 * 60 * 1000);
            assert.equal(await updated.ev(`gameState.courses['104032'].grade`), 79);
            assert.equal(updated.count('sem_save'), 0, 'updated device must not echo after old-device edit');
            assert(oldDev.count('sem_save') <= 2, 'old device must not loop (got ' + oldDev.count('sem_save') + ')');
        } finally {
            await updated.close();
            await oldDev.close();
        }
    });

    // 3. Concurrent edits on both devices are both kept
    await ok('edits on both devices are both kept without looping', async () => {
        const d1 = await openDevice({ name: 'both1' });
        const d2 = await openDevice({ name: 'both2' });
        try {
            assert.equal(await d1.ev(`AuthSync.loginWithPassword('both@example.com', 'strong-password-1')`), true);
            assert.equal(await d2.ev(`AuthSync.loginWithPassword('both@example.com', 'strong-password-1')`), true);
            await d1.waitIdle(200); await d2.waitIdle(200);
            d1.clearLog(); d2.clearLog();

            await d1.ev(`(() => { gameState.courses['104031'].grade = 95; gameState.courses['104031'].gradeUpdatedAt = Date.now(); gameState.courses['104031'].tasks.push({ id: 'from_d1', title: 'D1 Task', completed: false, status: 'not_started', source: 'manual', statusUpdatedAt: Date.now() }); saveState(true); })()`);
            await d2.ev(`(() => { gameState.courses['104032'].grade = 83; gameState.courses['104032'].gradeUpdatedAt = Date.now(); gameState.courses['104032'].tasks.push({ id: 'from_d2', title: 'D2 Task', completed: false, status: 'not_started', source: 'manual', statusUpdatedAt: Date.now() }); saveState(true); })()`);
            await advance([d1, d2], 10 * 60 * 1000);

            const saved = (await row('st_both')).state_json;
            assert.equal(saved.courses['104031'].grade, 95);
            assert.equal(saved.courses['104032'].grade, 83);
            assert(saved.courses['104031'].tasks.some(t => t.id === 'from_d1'));
            assert(saved.courses['104032'].tasks.some(t => t.id === 'from_d2'));
            assert.equal(await d1.ev(`gameState.courses['104032'].grade`), 83);
            assert.equal(await d2.ev(`gameState.courses['104031'].grade`), 95);
        } finally {
            await d1.close();
            await d2.close();
        }
    });

    // 4. App killed before the 30-second upload arrives on next start even when sem_load says unchanged
    await ok('change made before app kill uploads on next start even when sem_load returns unchanged', async () => {
        const d1 = await openDevice({ name: 'kill1' });
        assert.equal(await d1.ev(`AuthSync.loginWithPassword('kill@example.com', 'strong-password-1')`), true);
        await d1.waitIdle(200);
        d1.clearLog();

        await d1.ev(`(() => { gameState.courses['104031'].grade = 99; gameState.courses['104031'].gradeUpdatedAt = Date.now(); gameState.courses['104031'].tasks.push({ id: 'before_kill', title: 'Saved before kill', completed: false, status: 'not_started', source: 'manual', statusUpdatedAt: Date.now() }); saveState(true); })()`);
        await advance([d1], 2000);
        assert.equal(d1.count('sem_save'), 0, 'must not have uploaded at 2s');
        const disk = await d1.dumpStorage();
        await d1.close();

        const d2 = await openDevice({ name: 'kill2', storage: disk });
        try {
            await d2.waitIdle(300);
            const firstLoad = d2.rpcLog.find(r => r.fn === 'sem_load');
            assert(firstLoad, 'next start must call sem_load');
            assert(firstLoad.args.p_known, 'next start must send p_known');
            assert.equal(firstLoad.unchanged, true, 'cloud copy is unchanged');
            assert(firstLoad.resBytes < 120, 'unchanged response must be tiny, got ' + firstLoad.resBytes);
            assert(d2.count('sem_save') >= 1, 'stranded local change must upload on next start');
            const saved = (await row('st_kill')).state_json;
            assert.equal(saved.courses['104031'].grade, 99);
            assert(saved.courses['104031'].tasks.some(t => t.id === 'before_kill'));
        } finally {
            await d2.close();
        }
    });

    // 5. Startup p_known, missing local force-fetch, restore force-fetch, quota error safety, exit flush
    await ok('startup p_known, missing-data/restore force-fetch, quota-error guard, and exit flush', async () => {
        const d1 = await openDevice({ name: 'start1' });
        assert.equal(await d1.ev(`AuthSync.loginWithPassword('start@example.com', 'strong-password-1')`), true);
        await d1.waitIdle(200);
        const disk = await d1.dumpStorage();

        // Leave-app flush sends pending edit immediately
        d1.clearLog();
        await d1.ev(`(() => { gameState.courses['104031'].grade = 92; gameState.courses['104031'].gradeUpdatedAt = Date.now(); saveState(true); })()`);
        await advance([d1], 3000);
        assert.equal(d1.count('sem_save'), 0, 'still debounced at 3s');
        await d1.ev(`(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); })()`);
        await d1.waitIdle(250);
        assert.equal(d1.count('sem_save'), 1, 'leaving the app must flush immediately');
        assert.equal((await row('st_start')).state_json.courses['104031'].grade, 92);

        // Storage quota failure must NOT save new updated_at timestamp
        const tsBefore = await d1.ev(`localStorage.getItem('ast_cloud_updated_at_st_start')`);
        await cloud.db.query(`update public.user_states set updated_at = updated_at + interval '10 seconds', state_json = jsonb_set(state_json, '{credits}', '42') where user_id = 'st_start'`);
        await d1.ev(`(() => {
            const orig = Storage.prototype.setItem;
            Storage.prototype.setItem = function(k, v) { if (k === 'ast_user_state_st_start') throw new Error('quota'); return orig.call(this, k, v); };
            window.__restoreSetItem = () => { Storage.prototype.setItem = orig; };
        })()`);
        await d1.ev(`AuthSync.pullLatestStateFromCloud(false)`);
        await d1.waitIdle(200);
        const tsAfterFail = await d1.ev(`localStorage.getItem('ast_cloud_updated_at_st_start')`);
        assert.equal(tsAfterFail, tsBefore, 'must not advance cached updated_at when storing downloaded record fails');
        await d1.ev(`window.__restoreSetItem()`);

        // Manual restore forces full download (p_known: null)
        d1.clearLog();
        await d1.ev(`AuthSync.handleUserCloudRestore()`);
        await d1.waitIdle(250);
        const restoreLoad = d1.rpcLog.find(r => r.fn === 'sem_load');
        assert(restoreLoad && restoreLoad.args.p_known === null, 'manual restore must pass p_known: null');
        await d1.close();

        // Missing local state forces full download (p_known: null)
        const noLocal = clone(disk);
        delete noLocal.ast_user_state_st_start;
        const d2 = await openDevice({ name: 'start2', storage: noLocal });
        try {
            await d2.waitIdle(250);
            const firstLoad = d2.rpcLog.find(r => r.fn === 'sem_load');
            assert(firstLoad && firstLoad.args.p_known === null, 'missing local state must force full download');
        } finally {
            await d2.close();
        }
    });

    // 6. First sync after 21 days offline / HTTP 402 outage loses nothing
    await ok('first sync after 21 days offline/402 loses nothing', async () => {
        const d1 = await openDevice({ name: 'out1' });
        const d2 = await openDevice({ name: 'out2' });
        try {
            assert.equal(await d1.ev(`AuthSync.loginWithPassword('outage@example.com', 'strong-password-1')`), true);
            assert.equal(await d2.ev(`AuthSync.loginWithPassword('outage@example.com', 'strong-password-1')`), true);
            await d1.waitIdle(200); await d2.waitIdle(200);

            d1.net.status = 402;
            d2.net.status = 402;
            await d1.ev(`(() => {
                gameState.courses['104031'].grade = 97;
                gameState.courses['104031'].gradeUpdatedAt = Date.now();
                gameState.courses['104031'].tasks.push({ id: 'out_task', title: 'Offline Task', completed: false, status: 'not_started', source: 'manual', statusUpdatedAt: Date.now() });
                gameState.customCalendarEvents = [{ id: 'out_ev', title: 'Offline Event', date: '2027-01-10', updatedAt: Date.now() }];
                gameState.attendance = { records: { 'manual_104031': { slotKey: 'manual_104031', courseId: '104031', status: 'attended', timestamp: Date.now() } }, catchupQueue: [], quotas: {}, updatedAt: Date.now() };
                if (window.AttendanceHub && typeof window.AttendanceHub.loadFromGameState === 'function') window.AttendanceHub.loadFromGameState(gameState.attendance);
                gameState.studyTracking = { progress: {}, notes: { p1: 'offline note' }, bookmarks: [], updatedAt: Date.now() };
                gameState.userSettings = Object.assign({}, gameState.userSettings, { offlineFlag: true });
                DegreePlanner.setCourseSemester('${PLAN_COURSE}', 8);
                saveState(true);
            })()`);
            await advance([d1], 15 * 60 * 1000); // hit 402 on debounced upload + 5-min background checks
            globalNow += 21 * 24 * 60 * 60 * 1000;
            await d1.ev(`window.__setVirtualNow(${globalNow})`);
            await d2.ev(`window.__setVirtualNow(${globalNow})`);
            const disk = await d1.dumpStorage();
            await d1.close();

            // Cloud returns on day 21, and d2 syncs another change first
            d2.net.status = 0;
            await d2.ev(`(() => { gameState.courses['104032'].grade = 84; gameState.courses['104032'].gradeUpdatedAt = Date.now(); saveState(true); })()`);
            await advance([d2], 31000);
            assert.equal((await row('st_outage')).state_json.courses['104032'].grade, 84);

            const d1Re = await openDevice({ name: 'out1_re', storage: disk });
            try {
                await d1Re.waitIdle(350);
                await advance([d1Re, d2], 31000);
                const cloudState = (await row('st_outage')).state_json;
                assert.equal(cloudState.courses['104031'].grade, 97);
                assert.equal(cloudState.courses['104032'].grade, 84);
                assert(cloudState.courses['104031'].tasks.some(t => t.id === 'out_task'));
                assert(cloudState.customCalendarEvents.some(e => e.id === 'out_ev'));
                assert.equal(cloudState.attendance.records['manual_104031'].status, 'attended');
                assert.equal(cloudState.studyTracking.notes.p1, 'offline note');
                assert.equal(cloudState.userSettings.offlineFlag, true);
                assert.equal((cloudState.degreePlan.find(s => s.courses.some(c => c.code === PLAN_COURSE)) || {}).semester, 8);
            } finally {
                await d1Re.close();
            }
        } finally {
            await d2.close();
        }
    });

    // 7. Owner statistics load only when statistics window opens
    await ok('owner statistics load only when the statistics window is opened', async () => {
        const owner = await openDevice({ name: 'owner' });
        try {
            assert.equal(await owner.ev(`AuthSync.loginWithPassword('adir_moshe', ${JSON.stringify(OWNER_PASSWORD)})`), true);
            await owner.waitIdle(300);
            assert.equal(owner.count('sem_admin_stats'), 0, 'login must not call sem_admin_stats');
            const disk = await owner.dumpStorage();
            await owner.close();

            const owner2 = await openDevice({ name: 'owner2', storage: disk });
            try {
                await owner2.waitIdle(400);
                assert.equal(owner2.count('sem_admin_stats'), 0, 'startup must not call sem_admin_stats');
                await owner2.ev(`SiteAnalytics.openModal()`);
                await owner2.waitIdle(300);
                assert.equal(owner2.count('sem_admin_stats'), 1, 'opening statistics modal must call sem_admin_stats once');
            } finally {
                await owner2.close();
            }
        } finally {
            try { await owner.close(); } catch {}
        }
    });

    // 8. Slow fake cloud: edit during startup download + other device change + user-switch guard
    await ok('slow cloud: edit during startup download keeps both changes and guards logout', async () => {
        const d1Seed = await openDevice({ name: 'rs1_seed' });
        const d2 = await openDevice({ name: 'rs2' });
        try {
            assert.equal(await d1Seed.ev(`AuthSync.loginWithPassword('race_start@example.com', 'strong-password-1')`), true);
            assert.equal(await d2.ev(`AuthSync.loginWithPassword('race_start@example.com', 'strong-password-1')`), true);
            await d1Seed.waitIdle(200); await d2.waitIdle(200);
            const d1Disk = await d1Seed.dumpStorage();
            await d1Seed.close();

            // Device 2 uploads Change B while Device 1 is closed
            await d2.ev(`(() => { gameState.courses['104032'].grade = 87; gameState.courses['104032'].gradeUpdatedAt = Date.now(); gameState.courses['104032'].tasks.push({ id: 'from_d2_start', title: 'D2 Start', completed: false, status: 'not_started', source: 'manual', statusUpdatedAt: Date.now() }); gameState.userSettings = Object.assign({}, gameState.userSettings, { fromD2Start: true }); saveState(true); })()`);
            await advance([d2], 31000);
            assert.equal((await row('st_race_start')).state_json.courses['104032'].grade, 87);

            // Device 1 restarts with startup sem_load paused in flight
            const d1 = await openDevice({ name: 'rs1', storage: d1Disk, pauseStartupRpc: 'sem_load' });
            try {
                await d1.startupGate.started;
                // User edits Device 1 WHILE startup sem_load is in flight
                await d1.ev(`(() => { gameState.courses['104031'].grade = 96; gameState.courses['104031'].gradeUpdatedAt = Date.now(); gameState.courses['104031'].tasks.push({ id: 'from_d1_start', title: 'D1 Start', completed: false, status: 'not_started', source: 'manual', statusUpdatedAt: Date.now() }); gameState.userSettings = Object.assign({}, gameState.userSettings, { fromD1Start: true }); saveState(true); })()`);
                d1.startupGate.release();
                await d1.waitIdle(300);
                await advance([d1, d2], 35000);
                await d2.ev(`AuthSync.pullLatestStateFromCloud(false)`);
                await d2.waitIdle(200);

                const cloudS = (await row('st_race_start')).state_json;
                for (const [who, s] of [['cloud', cloudS], ['d1', await d1.ev('gameState')], ['d2', await d2.ev('gameState')]]) {
                    assert.equal(s.courses['104031'].grade, 96, who + ' lost D1 startup-race grade');
                    assert.equal(s.courses['104032'].grade, 87, who + ' lost D2 grade');
                    assert(s.courses['104031'].tasks.some(t => t.id === 'from_d1_start'), who + ' lost D1 startup-race task');
                    assert(s.courses['104032'].tasks.some(t => t.id === 'from_d2_start'), who + ' lost D2 task');
                    assert.equal(s.userSettings && s.userSettings.fromD1Start, true, who + ' lost D1 startup-race setting');
                    assert.equal(s.userSettings && s.userSettings.fromD2Start, true, who + ' lost D2 setting');
                }

                // User logs out while a slow sem_load is in flight: response must not overwrite guest/new user
                await cloud.db.query(`update public.user_states set updated_at = updated_at + interval '5 seconds' where user_id = 'st_race_start'`);
                const tsBeforeLogout = await d1.ev(`localStorage.getItem('ast_cloud_updated_at_st_race_start')`);
                const logoutGate = d1.pauseNextRpc('sem_load');
                const pullP = d1.ev(`AuthSync.pullLatestStateFromCloud(false)`);
                await logoutGate.started;
                await d1.ev(`AuthSync.logout(true)`);
                logoutGate.release();
                await pullP;
                await d1.waitIdle(150);
                assert.equal(await d1.ev(`AuthSync.isLoggedIn()`), false, 'logout during slow pull must stay logged out');
                assert.equal(await d1.ev(`localStorage.getItem('ast_cloud_updated_at_st_race_start')`), tsBeforeLogout, 'slow pull after logout must not advance old user timestamp');
            } finally {
                await d1.close();
            }
        } finally {
            await d2.close();
        }
    });

    // 9. Slow fake cloud: edit during pre-upload download in syncToCloud + other device change
    await ok('slow cloud: edit during pre-upload download keeps all changes on both devices and cloud', async () => {
        const d1 = await openDevice({ name: 'rp1' });
        const d2 = await openDevice({ name: 'rp2' });
        try {
            assert.equal(await d1.ev(`AuthSync.loginWithPassword('race_pre@example.com', 'strong-password-1')`), true);
            assert.equal(await d2.ev(`AuthSync.loginWithPassword('race_pre@example.com', 'strong-password-1')`), true);
            await d1.waitIdle(200); await d2.waitIdle(200);

            // Device 2 uploads Change B
            await d2.ev(`(() => { gameState.courses['104032'].grade = 86; gameState.courses['104032'].gradeUpdatedAt = Date.now(); gameState.userSettings = Object.assign({}, gameState.userSettings, { preD2: true }); saveState(true); })()`);
            await advance([d2], 31000);
            assert.equal((await row('st_race_pre')).state_json.courses['104032'].grade, 86);

            // Device 1 makes Change A1, pauses inside syncToCloud's pre-upload sem_load, and makes Change A2 while paused
            await d1.ev(`(() => { gameState.courses['104031'].grade = 93; gameState.courses['104031'].gradeUpdatedAt = Date.now(); saveState(true); })()`);
            const preGate = d1.pauseNextRpc('sem_load');
            await advance([d1], 31000);
            await preGate.started;

            await d1.ev(`(() => { gameState.courses['104031'].tasks.push({ id: 'during_pre_load', title: 'During Pre-Load', completed: false, status: 'not_started', source: 'manual', statusUpdatedAt: Date.now() }); gameState.userSettings = Object.assign({}, gameState.userSettings, { preD1: true }); saveState(true); })()`);
            preGate.release();
            await d1.waitIdle(300);
            await advance([d1, d2], 35000);
            await d2.ev(`AuthSync.pullLatestStateFromCloud(false)`);
            await d2.waitIdle(200);

            const cloudS = (await row('st_race_pre')).state_json;
            for (const [who, s] of [['cloud', cloudS], ['d1', await d1.ev('gameState')], ['d2', await d2.ev('gameState')]]) {
                assert.equal(s.courses['104031'].grade, 93, who + ' lost A1 grade');
                assert.equal(s.courses['104032'].grade, 86, who + ' lost B grade');
                assert(s.courses['104031'].tasks.some(t => t.id === 'during_pre_load'), who + ' lost A2 task edited during pre-upload download');
                assert.equal(s.userSettings && s.userSettings.preD1, true, who + ' lost A2 setting edited during pre-upload download');
                assert.equal(s.userSettings && s.userSettings.preD2, true, who + ' lost B setting');
            }
        } finally {
            await d1.close();
            await d2.close();
        }
    });

    // 10. Slow fake cloud: edit during sem_save (normal + concurrent other-device change causing conflict)
    await ok('slow cloud: edit during sem_save survives both normal save and server conflict', async () => {
        const d1 = await openDevice({ name: 'rsv1' });
        const d2 = await openDevice({ name: 'rsv2' });
        try {
            assert.equal(await d1.ev(`AuthSync.loginWithPassword('race_save@example.com', 'strong-password-1')`), true);
            assert.equal(await d2.ev(`AuthSync.loginWithPassword('race_save@example.com', 'strong-password-1')`), true);
            await d1.waitIdle(200); await d2.waitIdle(200);

            // 10a: Edit during normal sem_save
            await d1.ev(`(() => { gameState.courses['104031'].grade = 91; gameState.courses['104031'].gradeUpdatedAt = Date.now(); saveState(true); })()`);
            const saveGate1 = d1.pauseNextRpc('sem_save');
            await advance([d1], 31000);
            await saveGate1.started;
            await d1.ev(`(() => { gameState.courses['104031'].tasks.push({ id: 'during_save_task', title: 'During Save', completed: false, status: 'not_started', source: 'manual', statusUpdatedAt: Date.now() }); gameState.userSettings = Object.assign({}, gameState.userSettings, { duringSaveD1: true }); saveState(true); })()`);
            saveGate1.release();
            await d1.waitIdle(300);
            await advance([d1, d2], 35000);
            await d2.ev(`AuthSync.pullLatestStateFromCloud(false)`);
            await d2.waitIdle(200);

            let cloudS = (await row('st_race_save')).state_json;
            for (const [who, s] of [['cloud', cloudS], ['d1', await d1.ev('gameState')], ['d2', await d2.ev('gameState')]]) {
                assert.equal(s.courses['104031'].grade, 91, who + ' lost 10a grade');
                assert(s.courses['104031'].tasks.some(t => t.id === 'during_save_task'), who + ' lost 10a task edited during sem_save');
                assert.equal(s.userSettings && s.userSettings.duringSaveD1, true, who + ' lost 10a setting edited during sem_save');
            }

            // 10b: Concurrent Device 2 save + local Device 1 edit while Device 1's sem_save is in flight (server conflict)
            await d1.ev(`(() => { gameState.courses['104031'].grade = 92; gameState.courses['104031'].gradeUpdatedAt = Date.now(); saveState(true); })()`);
            const saveGate2 = d1.pauseNextRpc('sem_save');
            await advance([d1], 31000);
            await saveGate2.started;

            // Device 2 saves Change B to cloud first -> makes Device 1's in-flight sem_save return { conflict: true }
            await d2.ev(`(() => { gameState.courses['104032'].grade = 89; gameState.courses['104032'].gradeUpdatedAt = Date.now(); gameState.userSettings = Object.assign({}, gameState.userSettings, { duringSaveD2: true }); saveState(true); })()`);
            await advance([d2], 31000);
            assert.equal((await row('st_race_save')).state_json.courses['104032'].grade, 89);

            // Meanwhile user makes Change A2 on Device 1 while sem_save is still in flight
            await d1.ev(`(() => { gameState.courses['104031'].tasks.push({ id: 'during_conflict_task', title: 'During Conflict Save', completed: false, status: 'not_started', source: 'manual', statusUpdatedAt: Date.now() }); gameState.userSettings = Object.assign({}, gameState.userSettings, { duringConflictD1: true }); saveState(true); })()`);
            saveGate2.release();
            await d1.waitIdle(300);
            await advance([d1, d2], 60000);
            await d2.ev(`AuthSync.pullLatestStateFromCloud(false)`);
            await d2.waitIdle(200);

            cloudS = (await row('st_race_save')).state_json;
            for (const [who, s] of [['cloud', cloudS], ['d1', await d1.ev('gameState')], ['d2', await d2.ev('gameState')]]) {
                assert.equal(s.courses['104031'].grade, 92, who + ' lost 10b A1 grade');
                assert.equal(s.courses['104032'].grade, 89, who + ' lost 10b B grade');
                assert(s.courses['104031'].tasks.some(t => t.id === 'during_conflict_task'), who + ' lost 10b A2 task edited during conflicting sem_save');
                assert.equal(s.userSettings && s.userSettings.duringConflictD1, true, who + ' lost 10b A2 setting edited during conflicting sem_save');
                assert.equal(s.userSettings && s.userSettings.duringSaveD2, true, who + ' lost 10b B setting');
            }
        } finally {
            await d1.close();
            await d2.close();
        }
    });

    // 11. Stale pre-merge copy passed to syncToCloud cannot overwrite another device's merged change
    await ok('stale pre-merge upload copy cannot overwrite another device change after merge', async () => {
        const d1 = await openDevice({ name: 'rw1' });
        const d2 = await openDevice({ name: 'rw2' });
        try {
            assert.equal(await d1.ev(`AuthSync.loginWithPassword('race_wait@example.com', 'strong-password-1')`), true);
            assert.equal(await d2.ev(`AuthSync.loginWithPassword('race_wait@example.com', 'strong-password-1')`), true);
            await d1.waitIdle(200); await d2.waitIdle(200);

            // Device 1 captures a pre-merge snapshot (no fromD2Wait, theme: 'old')
            await d1.ev(`(() => { gameState.userSettings = Object.assign({}, gameState.userSettings, { theme: 'old' }); saveState(true); window.__stalePreMerge = JSON.parse(JSON.stringify(gameState)); })()`);
            await advance([d1], 31000);

            // Device 2 sees 'old', then changes theme to 'd2-wins' and adds fromD2Wait + grade 82
            await d2.ev(`AuthSync.pullLatestStateFromCloud(false)`);
            await d2.waitIdle(200);
            await d2.ev(`(() => { gameState.courses['104032'].grade = 82; gameState.courses['104032'].gradeUpdatedAt = Date.now(); gameState.userSettings = Object.assign({}, gameState.userSettings, { theme: 'd2-wins', fromD2Wait: true }); saveState(true); })()`);
            await advance([d2], 31000);

            // Device 1 pulls & merges Device 2's change (advancing ast_cloud_updated_at to d2's timestamp)
            await d1.ev(`AuthSync.pullLatestStateFromCloud(false)`);
            await d1.waitIdle(250);
            assert.equal(await d1.ev(`gameState.userSettings.theme`), 'd2-wins');

            // Old pre-merge copy (with a newer local tweak) handed to syncToCloud must NOT overwrite Device 2's merged change
            await d1.ev(`(() => { window.__stalePreMerge.lastModified = Date.now(); window.__stalePreMerge.courses['104031'].grade = 94; window.__stalePreMerge.courses['104031'].gradeUpdatedAt = Date.now(); return AuthSync.syncToCloud(window.__stalePreMerge); })()`);
            await d1.waitIdle(250);
            await advance([d1, d2], 35000);
            await d2.ev(`AuthSync.pullLatestStateFromCloud(false)`);
            await d2.waitIdle(200);

            const cloudS = (await row('st_race_wait')).state_json;
            for (const [who, s] of [['cloud', cloudS], ['d1', await d1.ev('gameState')], ['d2', await d2.ev('gameState')]]) {
                assert.equal(s.courses['104032'].grade, 82, who + ' lost D2 grade to stale pre-merge copy');
                assert.equal(s.userSettings && s.userSettings.theme, 'd2-wins', who + ' lost D2 theme to stale pre-merge copy');
                assert.equal(s.userSettings && s.userSettings.fromD2Wait, true, who + ' lost D2 setting to stale pre-merge copy');
            }
        } finally {
            await d1.close();
            await d2.close();
        }
    });

    // 12. Continuous editing without a 30-second pause uploads at least once every 3 minutes
    await ok('continuous editing without a 30-second pause uploads at least once every 3 minutes', async () => {
        const d1 = await openDevice({ name: 'cont1' });
        try {
            assert.equal(await d1.ev(`AuthSync.loginWithPassword('cont@example.com', 'strong-password-1')`), true);
            await d1.waitIdle(200);
            d1.clearLog();

            // 12 edits spaced 20 seconds apart (240 seconds total, never a 30s pause)
            let savesAt3Min = 0;
            for (let i = 1; i <= 12; i++) {
                await d1.ev(`(() => { gameState.courses['104031'].grade = ${70 + i}; gameState.courses['104031'].gradeUpdatedAt = Date.now(); gameState.courses['104031'].tasks.push({ id: 'cont_${i}', title: 'Cont ${i}', completed: false, status: 'not_started', source: 'manual', statusUpdatedAt: Date.now() }); saveState(true); })()`);
                await advance([d1], 20000);
                if (i === 10) savesAt3Min = d1.count('sem_save'); // t = 200s (> 180s)
            }
            assert(savesAt3Min >= 1, 'must upload at least once within 3 minutes of continuous editing (got ' + savesAt3Min + ')');
            const cloudDuring = (await row('st_cont')).state_json;
            assert(cloudDuring.courses['104031'].tasks.some(t => t.id === 'cont_1'), 'early continuous edit must already be in cloud by 3 min');

            await advance([d1], 31000);
            const cloudAfter = (await row('st_cont')).state_json;
            assert.equal(cloudAfter.courses['104031'].grade, 82);
            assert(cloudAfter.courses['104031'].tasks.some(t => t.id === 'cont_12'), 'final continuous edit must reach cloud after pause');
        } finally {
            await d1.close();
        }
    });

    console.log('Supabase egress Round 1 tests passed');
    await stop(0);
})().catch(async e => {
    console.error('✗', e);
    await stop(1);
});
