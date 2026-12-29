// A student's own photo as the profile picture: it is shrunk, shown everywhere, survives a restart, and never leaves the device.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), crypto = require('crypto'); const { spawn } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-own-photo-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };
const student = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8')); student.avatar = '🦉';
const UID = 'test_student', KEY = 'semestero_own_photo_' + UID, nonce = 'n'.repeat(32), sig = crypto.createHash('sha256').update(`ast_session_v3:${UID}:${nonce}:verified_by_auth`).digest('hex');

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 12100 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', ...(process.getuid && process.getuid() === 0 ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {}, sentOut = [];
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } else if (d.method === 'Network.requestWillBeSent') sentOut.push(d.params.request.url + ' ' + (d.params.request.postData || '')); };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
    closeBrowser = () => Promise.race([command('Browser.close'), wait(3000)]);
    const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true }); const send = (method, params) => command(method, params, sessionId);
    const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r)); return r.result.value; };
    const until = async (e, what) => { for (let i = 0; i < 100; i++) { if (await ev(e).catch(() => false)) return; await wait(200); } throw new Error('Never happened: ' + what); };
    await send('Emulation.setDeviceMetricsOverride', { width: 384, height: 800, deviceScaleFactor: 1, mobile: true });
    await send('Page.enable'); await send('Network.enable'); await send('DOM.enable'); await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*cheesefork.cf*', '*technion-sap-info-fetcher*'] });
    await send('Page.navigate', { url: site + '/blank' }); await until(`location.pathname === '/blank'`, 'the empty page');

    // A photo as from a phone: upright, 1500 x 2000, red above, blue in the middle, green below
    const photo = path.join(profile, 'photo.jpg'), broken = path.join(profile, 'broken.jpg'); fs.writeFileSync(broken, 'not a picture');
    fs.writeFileSync(photo, Buffer.from(await ev(`(() => { const c = document.createElement('canvas'); c.width = 1500; c.height = 2000; const p = c.getContext('2d'); [['#f00', 0, 150], ['#00f', 150, 1550], ['#0f0', 1700, 300]].forEach(([f, y, h]) => { p.fillStyle = f; p.fillRect(0, y, 1500, h); }); return c.toDataURL('image/jpeg').split(',')[1]; })()`), 'base64'));
    await ev(`Object.entries(${JSON.stringify({ ast_onboarding_shown: 'true', ast_whats_new_seen: '99', ast_logged_in_user: UID, ast_device_auth_nonce_v3: nonce, ast_auth_verified_v3: JSON.stringify({ uid: UID, sig }), ['ast_profile_' + UID]: JSON.stringify({ id: UID, name: 'סטודנט', email: '', avatar: '🦉', role: 'student' }), ['ast_user_state_' + UID]: JSON.stringify(student) })}).forEach(([k, v]) => localStorage.setItem(k, v))`);
    const start = async () => { await send('Page.navigate', { url: site + '/index.html?' + Math.random() }); await until(`document.readyState === 'complete' && window.AuthSync && window.OwnPhoto && AuthSync.isLoggedIn() && document.getElementById('hud-char-avatar').textContent.trim() !== '' | !!document.querySelector('#hud-char-avatar img.own-photo')`, 'the app started'); await wait(800); };
    const choose = async file => { const { root } = await send('DOM.getDocument'), { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#own-photo-file' }); await send('DOM.setFileInputFiles', { nodeId, files: [file] }); };
    const saved = () => ev(`localStorage.getItem('${KEY}')`), inBar = () => ev(`!!document.querySelector('#hud-char-avatar img.own-photo')`);

    await start(); assert(!(await inBar())); await ev(`AuthSync.openAuthModal()`);
    assert.strictEqual(await ev(`!!document.getElementById('btn-remove-own-photo')`), false, 'nothing to go back from yet');
    await ev(`document.getElementById('edit-profile-name').value = 'שם שעוד לא נשמר'`);
    await choose(photo); await until(`!!document.querySelector('#hud-char-avatar img.own-photo')`, 'the photo in the top bar');
    const first = await saved(); assert(first.startsWith('data:image/jpeg;base64,') && first.length < 40000, 'the photo is not small: ' + first.length);
    const drawn = await ev(`(async () => { const i = document.querySelector('#hud-char-avatar img'); await i.decode(); const c = document.createElement('canvas'); c.width = c.height = 192; const p = c.getContext('2d'); p.drawImage(i, 0, 0); const at = y => [...p.getImageData(96, y, 1, 1).data].slice(0, 3); return { w: i.naturalWidth, h: i.naturalHeight, middle: at(96), bottom: at(189) }; })()`);
    assert.deepStrictEqual([drawn.w, drawn.h], [192, 192]); assert(drawn.middle[2] > 200 && drawn.bottom[2] > 200, 'the wrong part of the photo was kept');
    assert.strictEqual(await ev(`document.querySelectorAll('#auth-modal img.own-photo').length`), 3, 'the title, the card and the form show the photo');
    assert.strictEqual(await ev(`document.getElementById('edit-profile-name').value`), 'שם שעוד לא נשמר', 'the form lost what was typed');
    console.log('ok: chosen, shrunk to ' + Math.round(first.length / 1024) + ' KB and shown');

    await choose(broken); await until(`document.body.innerText.includes('אי אפשר לפתוח את הקובץ הזה כתמונה')`, 'the message about a broken file');
    assert.strictEqual(await saved(), first, 'a broken file must not replace the photo');
    await start(); assert(await inBar(), 'the photo is gone after a restart');
    console.log('ok: a broken file is refused, and the photo survives a restart');

    // Nothing that leaves the device may hold the photo
    const part = first.slice(200, 260);
    await ev(`AuthSync.openAuthModal()`); await ev(`AuthSync.syncNow().catch(() => {})`);
    const leaves = await ev(`JSON.stringify([AuthSync.getSavedCopy(), window.gameState, AuthSync.getActiveUser(), window.SemesteroSentry ? SemesteroSentry.getCrashReports() : null])`);
    assert(!leaves.includes(part), 'the photo is in the saved record, the Wi-Fi copy or the crash reports');
    const holding = await ev(`Object.keys(localStorage).filter(k => localStorage.getItem(k).includes('${part}'))`); assert.deepStrictEqual(holding, [KEY]);
    await wait(500); assert(!sentOut.some(r => !r.startsWith('data:') && r.includes(part)), 'the photo was sent');
    console.log('ok: only one place on the device holds the photo');

    await ev(`document.getElementById('btn-remove-own-photo').click()`); assert(!(await inBar()) && await saved() === null);
    assert.strictEqual(await ev(`document.getElementById('hud-char-avatar').textContent.trim()`), '🦉', 'the symbol is back');
    await until(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'ביטול' && b.offsetWidth && !b.closest('#auth-modal')); if (b) b.click(); return !!b; })()`, 'the way back'); await wait(300);
    assert(await inBar(), 'undo did not bring the photo back'); assert.strictEqual(await saved(), first);
    console.log('ok: back to the symbol, and undo');

    await ev(`document.querySelectorAll('.btn-avatar-pick-item')[6].click()`); assert(await inBar(), 'a symbol counts when the form is saved');
    await ev(`(() => { document.getElementById('edit-profile-name').value = AuthSync.getActiveUser().name; document.querySelector('#auth-modal form').requestSubmit(); })()`);
    await until(`document.getElementById('hud-char-avatar').textContent.trim() === '🦁'`, 'the chosen symbol'); assert.strictEqual(await saved(), null);
    await choose(photo); await until(`!!document.querySelector('#hud-char-avatar img.own-photo')`, 'the photo again');
    await ev(`document.querySelector('#auth-modal form').requestSubmit()`); await wait(500); assert(await inBar(), 'saving other details must keep the photo');
    await ev(`AuthSync.logout(true)`); assert(!(await inBar()), 'a guest sees no photo of the student');
    console.log('ok: a symbol replaces the photo, other details keep it, and a guest does not see it');
    await stop(0);
})().catch(async e => { console.error('FAILED', e); await stop(1); });
