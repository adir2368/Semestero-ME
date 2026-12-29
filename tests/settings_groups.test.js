// Settings are closed groups by topic: nothing is open at first, a tap opens one group, every setting is inside a group, and saving works with the groups closed.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-settings-'));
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

    await ev(`setActiveMainTab('settings')`); await wait(500);
    const openGroups = () => ev(`[...document.querySelectorAll('.settings-group')].filter(g => g.open).map(g => g.id)`);
    const tap = async selector => {
        const at = await ev(`(() => { const e = document.querySelector('${selector}'); e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] }); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await wait(400);
    };

    // 1. All closed, on about one phone screen
    assert.deepEqual(await openGroups(), []); await picture('settings-closed');
    const height = await ev(`document.getElementById('settings-workspace').scrollHeight`); assert(height < 1000, `the closed groups take ${height} px`);

    // 2. Everything except the title and "save all" is inside a group, also the cards that scripts add
    assert.deepEqual(await ev(`[...document.querySelector('.settings-container').children].filter(e => !e.matches('.settings-group, .settings-header-banner')).map(e => e.id || e.className)`), []);
    const homes = { 'settings-card-wifi': 'sync', 'settings-card-phone-calendar': 'sync', 'btn-save-section-moodle': 'sync', 'setting-active-semester': 'studies', 'btn-open-miluim-advisor': 'studies', 'pref-notif-class-10m': 'alerts', 'ui-font-scale-label': 'display',
        'setting-swipe-vibration': 'display', 'btn-settings-open-analytics': 'tools', 'btn-export': 'backup', 'btn-create-revision': 'backup', 'btn-hard-reset-app': 'backup', 'settings-card-whats-new': 'updates', 'btn-open-bug-report': 'help' };
    for (const [id, group] of Object.entries(homes)) assert.equal(await ev(`document.getElementById('${id}').closest('.settings-group').id`), 'settings-group-' + group, id);
    assert.equal(await ev(`document.querySelector('[data-ai-setup-widget="ai-settings"]').closest('.settings-group').id`), 'settings-group-ai');

    // 3. A tap opens a group and another tap closes it. No open group is wider than the phone.
    await tap('#settings-group-studies > summary'); assert.deepEqual(await openGroups(), ['settings-group-studies']); await picture('settings-studies');
    await ev(`document.getElementById('setting-target-gpa').value = '91'; document.getElementById('setting-character-class').value = 'בדיקה'; document.getElementById('setting-moodle-calendar-url').value = 'https://moodle26.technion.ac.il/calendar/export_execute.php?userid=1'`);
    await tap('#settings-group-studies > summary'); assert.deepEqual(await openGroups(), []);
    const wide = await ev(`(() => { const groups = [...document.querySelectorAll('.settings-group')]; groups.forEach(g => { g.open = true; }); const found = groups.filter(g => g.scrollWidth > g.clientWidth + 1).map(g => g.id); groups.forEach(g => { g.open = false; }); return found; })()`);
    assert.deepEqual(wide, []);

    // 4. "Save all" also saves what is in a closed group
    await tap('#btn-save-all-settings'); assert.deepEqual(await ev(`[gameState.targetGpa, gameState.characterClass, gameState.moodleCalendarUrl]`), [91, 'בדיקה', 'https://moodle26.technion.ac.il/calendar/export_execute.php?userid=1']);

    // 5. A link from another screen opens the right group
    await ev(`setActiveMainTab('tasks')`); await wait(400); await ev(`openSettingsGroup('backup')`); await wait(700);
    assert.equal(await ev('currentActiveTab'), 'settings'); assert.deepEqual(await openGroups(), ['settings-group-backup']);
    const top = await ev(`document.querySelector('#settings-group-backup > summary').getBoundingClientRect().top`); assert(top >= 0 && top < 600, `the group is at ${top} px`);
    console.log('Settings group tests passed'); await stop(0);
})().catch(e => { console.error('✗', e.message); stop(1); });
