// An AI key typed in one place works in the whole app: every way to leave the field saves it, and only a key that the provider refuses is dropped.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-aikey-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };

const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 14000 + process.pid % 300;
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
    const size = async (width, height) => { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 900 }); await wait(400); };
    const picture = async name => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };

    await size(390, 844); await send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await send('Network.enable'); await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*idofangbentov*'] }); await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Page.navigate', { url: site + '/blank' }); for (let i = 0; i < 50 && !(await ev(`location.pathname === '/blank'`).catch(() => false)); i++) await wait(100);
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))})`);
    await send('Page.navigate', { url: site + '/index.html' }); let ready = false;
    for (let i = 0; i < 200 && !ready; i++) { await wait(200); ready = await ev(`location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses`).catch(() => false); }
    assert(ready, 'The app did not start'); await wait(2500);

    // A tap waits until the button stands still and nothing lies over it: on a busy computer the screen can still be moving
    const tap = async selector => {
        for (let i = 0, last = ''; i < 100; i++) {
            const now = await ev(`(() => { const e = document.querySelector('${selector}'); e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return e.contains(document.elementFromPoint(x, y)) ? x + ',' + y : ''; })()`);
            if (now && now === last) break; last = now; await wait(100);
        }
        const at = await ev(`(() => { const e = document.querySelector('${selector}'); e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] }); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(400);
    };

    const KEY = 'AIzaTestKey_0123456789';
    // The provider is simulated: 'ok', 'refuse' (wrong key), 'nomodel' (good key, the question fails), 'busy' or 'offline'
    await ev(`(() => { const real = window.fetch.bind(window); window.__provider = 'ok'; window.__asked = 0; window.fetch = async (input, init = {}) => {
        const url = typeof input === 'string' ? input : input.url; if (!/generativelanguage/.test(url)) return real(input, init);
        const mode = window.__provider, reply = (body, status) => new Response(JSON.stringify(body), { status });
        if (mode === 'offline') throw new Error('Unable to resolve host'); // what the Android app's network layer throws
        if (mode === 'refuse') return reply({}, 400);
        if (mode === 'dead') return reply({ error: { code: 401, message: 'API key not valid. Please pass a valid API key.', status: 'UNAUTHENTICATED', details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'ACCESS_TOKEN_TYPE_UNSUPPORTED' }] } }, 401); // what Google really answers
        if (mode === 'silent' || (mode === 'slow' && init.body)) return new Promise(() => {}); // the phone's network layer can wait forever
        if (mode === 'busy') return reply({}, 503);
        if (!init.body) return reply({ models: [{ name: 'models/gemini-3.8-flash', displayName: 'Flash', supportedGenerationMethods: ['generateContent'] }] }, 200);
        window.__asked++; return mode === 'nomodel' ? reply({ error: 'no' }, 400) : reply({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }, 200);
    }; })()`);
    const saved = () => ev(`SemesteroAI.loadConfig().apiKey`);
    const settled = async (what, expected) => { for (let i = 0; i < 200; i++) { if (await saved() === expected) return; await wait(150); } assert.equal(await saved(), expected, what); };
    const message = () => ev(`document.getElementById('ai-settings-msg').textContent`);
    const type = async key => { await ev(`(() => { const k = document.getElementById('ai-settings-key'); k.focus(); k.select(); })()`); await send('Input.insertText', { text: key }); };
    const clear = () => ev(`SemesteroAI.saveConfig({ provider: 'gemini', apiKey: '', model: '' })`);
    await ev(`openSettingsGroup('ai')`); await wait(700);

    // 1. "Save all changes" in Settings saves the key too, and every other screen has it
    await type(KEY); assert.equal(await saved(), ''); await tap('#btn-save-all-settings'); await settled('save all', KEY); await wait(500);
    assert.equal(await ev('window.__asked'), 1, 'one check for one key');
    await ev(`SemesteroAI.openPlannerBuilder()`); await wait(400);
    assert(await ev(`!!document.getElementById('v341-toggle-planner-setup')`), 'the planner builder still asks for a key');
    assert.equal(await ev(`document.getElementById('ai-planner-setup-key').value`), KEY); await ev(`document.querySelector('[data-ai-close-modal]').click()`);
    assert(await ev(`document.body.classList.contains('v340-ai-connected')`));

    // 2. The button works as before, with one check
    await clear(); await ev('window.__asked = 0'); await type(KEY); await tap('[data-ai-test-save="ai-settings"]'); await settled('button', KEY); await wait(500); assert.equal(await ev('window.__asked'), 1);

    // 3. A good key is kept when the check of the model fails, the provider is busy, or there is no internet
    for (const mode of ['nomodel', 'busy', 'offline']) {
        await clear(); await ev(`window.__provider = '${mode}'`); await type(KEY); await tap('[data-ai-test-save="ai-settings"]'); await settled(mode, KEY); const shown = await message(); assert(/המפתח נשמר/.test(shown), mode + ': ' + shown);
    }

    // Removing the key while a new one is being checked leaves no key
    await ev(`window.__provider = 'ok'`); await type(KEY + 'y'); await tap('[data-ai-clear="ai-settings"]'); await wait(1200); assert.equal(await saved(), ''); await type(KEY); await tap('#btn-save-all-settings'); await settled('again', KEY);

    // 4. A key that the provider refuses is not saved, and the working key stays
    await ev(`window.__provider = 'refuse'`); await type('AIzaWrongKey_9876543210'); await tap('[data-ai-test-save="ai-settings"]'); await wait(1200);
    assert.equal(await saved(), KEY); assert.match(await message(), /אינו תקין/);

    // 5. When the device is full, the app says that the key was not saved
    await clear(); await ev(`window.__provider = 'ok'; Storage.prototype.realSet = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'semestero_byok_ai_config') throw new Error('full'); return this.realSet(k, v); }`);
    await type(KEY); await tap('[data-ai-test-save="ai-settings"]'); await wait(1500); assert.equal(await saved(), ''); assert.match(await message(), /לא נשמר/);
    await ev(`Storage.prototype.setItem = Storage.prototype.realSet`);

    // 6. A slow model does not hold the key back, and the wait for it ends. The same goes for a provider that never answers
    await ev(`window.__provider = 'slow'`); await type(KEY); await tap('[data-ai-test-save="ai-settings"]'); await wait(1000);
    assert.equal(await saved(), KEY, 'the key waits for the model'); assert.match(await message(), /תקין ונשמר/);
    await wait(12500); assert.match(await message(), /עונה לאט/); await picture('slow_model');
    await clear(); await ev(`window.__provider = 'silent'`); await type(KEY); await tap('[data-ai-test-save="ai-settings"]'); await wait(11500); assert.equal(await saved(), KEY); assert.match(await message(), /לא נבדק/);
    // A key that was removed during the check of the model stays removed
    await clear(); await ev(`window.__provider = 'slow'`); await type(KEY); await tap('[data-ai-test-save="ai-settings"]'); await settled('slow', KEY); await tap('[data-ai-clear="ai-settings"]'); await wait(12500); assert.equal(await saved(), '');

    // 7. Marks that nobody sees, which come along when copying, do not break the key
    await ev(`window.__provider = 'ok'`); await type('\u200f"' + KEY + '\u200b"'); await tap('[data-ai-test-save="ai-settings"]'); await settled('marks', KEY); await wait(500);

    // 8. A key that stopped working: every tool says so in Hebrew and shows the form for a new key, never the answer of the provider
    await ev(`window.__provider = 'dead'`);
    for (const [tool, out] of [['openExamRunwayPlan', 'runway'], ['openMoedBAdvisor', 'roi'], ['openCatchupTriage', 'triage']]) {
        await ev(`SemesteroAI.${tool}()`); await wait(500);
        const shown = await ev(`document.getElementById('v340-ai-${out}-out').textContent`); assert.match(shown, /Google לא מקבל את מפתח ה-AI/, tool); assert(!/[{}]|HTTP|API key/.test(shown), shown);
        assert(await ev(`document.getElementById('ai-error-key').getBoundingClientRect().width > 0`), tool + ' has no form');
        if (out === 'runway') await picture('refused_key'); await ev(`document.querySelector('[data-ai-close-modal="v340-ai-${out}-modal"]').click()`);
    }
    assert.match(await ev(`document.querySelector('#settings-ai-setup .v340-ai-status-pill').textContent`), /נדחה/);
    await ev(`SemesteroAI.openPlannerBuilder()`); await wait(300); await ev(`document.getElementById('v340-ai-run-planner').click()`); await wait(1000);
    assert.match(await ev(`document.getElementById('v340-ai-planner-status').textContent`), /לא מקבל/); assert(await ev(`document.getElementById('ai-planner-setup-key').getBoundingClientRect().width > 0`)); await picture('refused_key_planner');
    await ev(`document.querySelector('[data-ai-close-modal="v340-ai-planner-modal"]').click()`);
    // The new key is pasted right there, and "again" gives the answer
    await ev(`SemesteroAI.openExamRunwayPlan()`); await wait(500);
    await ev(`window.__provider = 'ok'; document.getElementById('ai-error-key').focus(); document.getElementById('ai-error-key').select()`); await send('Input.insertText', { text: KEY + 'new' }); await tap('[data-ai-test-save="ai-error"]'); await settled('new key', KEY + 'new'); await wait(500);
    assert.match(await ev(`document.querySelector('#settings-ai-setup .v340-ai-status-pill').textContent`), /מחובר/); await picture('new_key');
    await ev(`document.querySelector('.v340-ai-error-more > button').click()`); await wait(500); assert.equal(await ev(`document.getElementById('v340-ai-runway-out').textContent.trim()`), 'OK');
    await ev(`document.querySelector('[data-ai-close-modal="v340-ai-runway-modal"]').click()`);

    // 9. The key is still there after the app restarts
    await type(KEY + 'x'); await tap('#btn-save-all-settings'); await settled('before restart', KEY + 'x');
    await send('Page.reload'); await wait(4000); assert.equal(await saved(), KEY + 'x'); assert.equal(await ev(`document.getElementById('ai-settings-key').value`), KEY + 'x');

    console.log('PASS ai_key_once');
    await stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
