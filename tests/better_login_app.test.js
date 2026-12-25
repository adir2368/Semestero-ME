// Uses the reset, new-password and sign-up screens in real Chrome. Supabase calls are answered by a local database.
// The email service is simulated: code 12345678 is accepted for the address it was "sent" to.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const { createCloudDb } = require('./helpers/cloud_db'); const ROOT = path.join(__dirname, '..'); const shots = process.argv[2]; const wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser; const stop = code => { if (browser) browser.kill(); process.exit(code); };
(async () => {
    const cloud = await createCloudDb({ students: [{ id: 'student_a', name: 'נועה לוי', email: 'noa@example.com', password: 'abcd', state: { credits: 7, currentActiveSemester: 2, courses: { 104031: { status: 'completed', grade: 91 } } } }] });
    await cloud.close(); await cloud.upgrade();
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
    const server = http.createServer((q, s) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); s.end(e ? '' : b); }); });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}/index.html`; const dport = +process.env.TEST_PORT || 9400 + process.pid % 400;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + dport, '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'sem-login-')), '--no-first-run', '--window-size=420,860', 'about:blank'], { stdio: 'ignore' });
    let t; for (let i = 0; i < 40 && !t; i++) { await wait(300); try { t = (await (await fetch(`http://127.0.0.1:${dport}/json`)).json()).find(x => x.type === 'page'); } catch {} }
    const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const cb = {}, errors = [], alerts = []; let otpStatus = 200, sent = [], outage = false;
    const send = (method, params = {}) => new Promise(r => { cb[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
    const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
    ws.onmessage = async m => {
        const d = JSON.parse(m.data); if (d.id) return cb[d.id]?.(d.result || d.error);
        if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description);
        if (d.method === 'Page.javascriptDialogOpening') { alerts.push(d.params.message); send('Page.handleJavaScriptDialog', { accept: true }); }
        if (d.method !== 'Fetch.requestPaused') return;
        const { requestId, request: q } = d.params; const url = new URL(q.url); const body = q.postData ? JSON.parse(q.postData) : {};
        const reply = (status, o) => send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: ['access-control-allow-origin', 'access-control-allow-headers', 'access-control-allow-methods'].map(name => ({ name, value: '*' })).concat({ name: 'access-control-allow-headers', value: 'authorization,apikey,content-type,x-client-info,x-supabase-api-version,content-profile' }, { name: 'content-type', value: 'application/json' }), body: Buffer.from(JSON.stringify(o)).toString('base64') });
        if (q.method === 'OPTIONS') return reply(200, {});
        if (outage) return reply(402, { message: 'Service for this project is restricted' });
        if (url.pathname === '/auth/v1/otp') { sent.push(body.email); return otpStatus === 200 ? reply(200, {}) : reply(otpStatus, { code: otpStatus, message: 'refused' }); }
        if (url.pathname === '/auth/v1/verify') {
            if (body.token !== '12345678') return reply(403, { code: 403, error_code: 'otp_expired', msg: 'invalid' });
            const now = Math.floor(Date.now() / 1000); const claims = { role: 'authenticated', email: body.email, sub: 'u1', exp: now + 3600, amr: [{ method: 'otp', timestamp: now }] };
            return reply(200, { access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}.c2ln`, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: claims.exp, user: { id: 'u1', email: body.email } });
        }
        if (url.pathname.startsWith('/auth/v1/')) return reply(200, {});
        const fn = (url.pathname.match(/rpc\/(\w+)$/) || [])[1]; if (!fn) return reply(400, { message: 'unexpected ' + url.pathname });
        try {
            const jwt = (Object.entries(q.headers).find(([k]) => k.toLowerCase() === 'authorization') || [])[1]?.split('.')[1];
            let claims = null; try { claims = JSON.parse(Buffer.from(jwt, 'base64url')); } catch {}
            if (claims && claims.role === 'authenticated') return reply(200, await cloud.asUser(claims, fn, body));
            const r = await cloud.rpc(fn, body); reply(r.error ? 400 : 200, r.data || r.error);
        } catch (e) { reply(400, { message: e.message }); }
    };
    const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(e + ': ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; };
    const until = async (e, what) => { for (let i = 0; i < 50; i++) { if (await ev(e).catch(() => false)) return; await wait(200); } throw new Error('Never happened: ' + what + ' | ' + await ev(`document.getElementById('auth-form-message')?.textContent`)); };
    const shot = async n => { if (shots) fs.writeFileSync(`${shots}/${n}.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
    const fill = (i, v) => ev(`(()=>{const e=document.getElementById('${i}');e.value=${JSON.stringify(v)};e.dispatchEvent(new Event('input',{bubbles:true}))})()`); const submit = i => ev(`document.getElementById('${i}').form.requestSubmit()`); const msg = () => ev(`document.getElementById('auth-form-message').textContent`);
    const ok = async (name, fn) => { await fn(); console.log('✓', name); };
    await send('Runtime.enable'); await send('Page.enable'); await send('Fetch.enable', { patterns: [{ urlPattern: '*supabase.co*' }] }); await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); } catch (e) {}` }); // the login window opens by itself one second after the start, or later on a slow computer
    await send('Page.navigate', { url: base }); await wait(6000); await until(`document.readyState==='complete' && typeof AuthSync==='object' && typeof gameState==='object'`, 'app loaded');
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed','true');localStorage.setItem('ast_onboarding_shown','true'); localStorage.setItem('ast_whats_new_seen', '99');document.querySelectorAll('.modal-overlay.active').forEach(m=>m.classList.remove('active'));true`);

    await ok('the eye button shows and hides the password without submitting', async () => {
        await ev(`AuthSync.openAuthModal('login')`); await fill('auth-password-input', 'abcd'); const type = () => ev(`document.getElementById('auth-password-input').type`); const eye = `document.querySelector('#auth-password-input + .auth-pw-toggle')`;
        await ev(eye + '.click()'); assert.equal(await type(), 'text'); assert.equal(await ev(eye + `.getAttribute('aria-pressed')`), 'true'); await shot('login'); await ev(eye + '.click()'); assert.equal(await type(), 'password'); assert.equal(await ev('AuthSync.isLoggedIn()'), false);
    });
    await ok('old password logs in, then a new one is requested; "later" is respected', async () => {
        await fill('auth-username-input', 'noa@example.com'); await submit('auth-password-input'); await until(`!!document.getElementById('new-password-input')&&document.getElementById('auth-modal').classList.contains('active')`, 'new password request'); await wait(400); await shot('new_password');
        await ev('AuthSync.postponeNewPassword()'); assert.equal(await ev('AuthSync.offerNewPassword()'), false); await ev(`localStorage.removeItem('ast_new_password_later_student_a')`); assert.equal(await ev('AuthSync.offerNewPassword()'), true);
    });
    await ok('same password is refused with a reason; a suggested one is saved and never asked for again', async () => {
        await ev(`document.getElementById('new-password-input').minLength=0`); await ev(`AuthSync.saveNewPassword('abcd','abcd')`); assert.match(await msg(), /8/); await ev(`AuthSync.saveNewPassword('long-enough-1','long-enough-2')`); assert.match(await msg(), /לא זהות/);
        await ev(`AuthSync.suggestPasswordInto('new-password-input')`); const pw = await ev(`document.getElementById('new-password-input').value`); assert.match(pw, /^[a-z2-9]{5}(-[a-z2-9]{5}){2}$/); assert.equal(await ev(`document.getElementById('new-password-input').type`), 'text');
        await submit('new-password-input'); await until(`!document.getElementById('auth-modal').classList.contains('active')`, 'saved'); assert.equal((await cloud.rpc('sem_login', { p_ident: 'noa@example.com', p_password: pw })).data.user_id, 'student_a'); assert.equal(await ev('AuthSync.offerNewPassword()'), false);
    });
    await ok('reset by email: wrong code explained, right code saves the password and logs in with the data', async () => {
        await ev('AuthSync.logout(true)'); await wait(300); await ev(`AuthSync.openAuthModal('reset_password')`); await shot('reset_email'); await fill('reset-email-input', 'Noa@Example.com '.trim()); await submit('reset-email-input'); await until(`!!document.getElementById('reset-code-input')`, 'code step'); await wait(300); await shot('reset_code');
        assert.deepEqual(sent, ['noa@example.com']); await ev('AuthSync.resendResetCode()'); assert.equal(sent.length, 1, 'resend must wait');
        const boxes = () => ev(`[...document.querySelectorAll('.auth-code-boxes span')].map(x=>x.textContent||'_').join('')`); assert.equal(await boxes(), '________');
        await ev(`document.getElementById('reset-code-input').focus()`); for (const c of '12a3') await send('Input.insertText', { text: c }); assert.equal(await boxes(), '123_____'); await shot('reset_typing');
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); assert.equal(await boxes(), '12______');
        await ev(`AuthSync.confirmPasswordReset('12','brand-new-pass','brand-new-pass')`); assert.match(await msg(), /8 הספרות/);
        await fill('reset-code-input', ' 1234-5678 '); assert.equal(await boxes(), '12345678'); assert.equal(await ev('document.activeElement.id'), 'reset-password-input');
        await fill('reset-password-input', 'brand-new-pass'); await fill('reset-password-input-repeat', 'brand-new-pasS'); assert.equal(await ev(`document.getElementById('reset-password-input-match').dataset.match`), 'false'); await submit('reset-code-input'); await until(`/לא זהות/.test(document.getElementById('auth-form-message').textContent)`, 'mismatch message'); await shot('reset_mismatch'); assert.equal(await ev('AuthSync.isLoggedIn()'), false);
        await fill('reset-password-input-repeat', 'brand-new-pass'); assert.equal(await ev(`document.getElementById('reset-password-input-match').dataset.match`), 'true');
        await fill('reset-code-input', '99999999'); await fill('reset-password-input', 'brand-new-pass'); await submit('reset-code-input'); await until(`/שגוי/.test(document.getElementById('auth-form-message').textContent)`, 'wrong code message'); await shot('reset_wrong');
        await fill('reset-code-input', '1234 5678'); await submit('reset-code-input'); await until('AuthSync.isLoggedIn()', 'logged in after reset'); await wait(800); assert.equal(await ev(`gameState.courses['104031'].grade`), 91); assert.equal(await ev('!!AuthSync.getCloudToken()'), true);
        assert.equal((await cloud.rpc('sem_login', { p_ident: 'noa@example.com', p_password: 'brand-new-pass' })).data.user_id, 'student_a');
    });
    await ok('the account screen also needs the new password twice', async () => {
        await ev(`AuthSync.openAuthModal()`); await fill('edit-profile-pass', 'another-pass-1'); await fill('edit-profile-pass-repeat', 'another-pass-2'); const n = alerts.length; await submit('edit-profile-pass'); await wait(300); assert.equal(alerts.length, n + 1); assert.match(alerts[n], /לא זהות/);
        await fill('edit-profile-pass-repeat', 'another-pass-1'); await shot('account'); await submit('edit-profile-pass'); await wait(1200); assert.equal((await cloud.rpc('sem_login', { p_ident: 'noa@example.com', p_password: 'another-pass-1' })).data.user_id, 'student_a'); alerts.length = 0; await ev('AuthSync.closeAuthModal()');
    });
    await ok('cloud outage: clear status, no false "synced", and it recovers by itself', async () => {
        const status = () => ev('AuthSync.getSyncStatus().state'); await ev('AuthSync.syncNow()'); await until(`AuthSync.getSyncStatus().state==='synced'`, 'synced before the outage'); /* an earlier sync may still be running */ outage = true; await ev(`localStorage.removeItem('ast_outage_notice_at')`);
        await ev(`(async()=>{const s=JSON.parse(JSON.stringify(gameState));s.currentActiveSemester=5;s.lastModified=Date.now();window.setGlobalGameState(s);AuthSync.saveActiveUserState(s);await AuthSync.syncToCloud(s)})()`); assert.equal(await status(), 'down'); await ev('AuthSync.openAuthModal()'); await wait(400);
        assert.match(await ev(`document.getElementById('account-sync-status').textContent`), /לא זמין.*רק במכשיר הזה/); assert.match(await ev(`document.getElementById('top-login-status-dot').className`), /is-down/); await shot('outage');
        outage = false; await ev('AuthSync.pullLatestStateFromCloud(false)'); await until(`AuthSync.getSyncStatus().state==='synced'`, 'recovered'); assert.match(await ev(`document.getElementById('account-sync-status').textContent`), /מסונכרן/); await ev('AuthSync.closeAuthModal()');
        await ev('AuthSync.logout(true)'); await wait(300); outage = true; await ev(`AuthSync.openAuthModal('reset_password')`); assert.equal(await ev(`AuthSync.requestResetCode('noa@example.com')`), false); assert.match(await msg(), /לא זמין כרגע/); await shot('outage_reset'); outage = false;
    });
    await ok('unknown address looks the same as a known one; a sending failure is explained', async () => {
        await ev('AuthSync.logout(true)'); await wait(300); otpStatus = 403; await ev(`AuthSync.openAuthModal('reset_password')`); assert.equal(await ev(`AuthSync.requestResetCode('stranger@example.com')`), true); assert.equal(await ev(`!!document.getElementById('reset-code-input')`), true);
        await ev('AuthSync.restartPasswordReset()'); otpStatus = 500; assert.equal(await ev(`AuthSync.requestResetCode('noa@example.com')`), false); assert.match(await msg(), /אדיר משה/); await ev('AuthSync.closeAuthModal()');
    });
    await ok('sign-up with a short password keeps the wizard open; a valid one creates the account', async () => {
        await ev('AuthSync.openOnboardingWizard()'); const open = () => ev(`document.getElementById('onboarding-wizard-modal').classList.contains('active')`); await fill('onboarding-student-name-input', 'Dana'); await fill('onboarding-student-pass-input', 'short'); await ev('AuthSync.finishOnboarding()'); assert.equal(await open(), true); await fill('onboarding-student-email-input', 'dana@example.com'); await ev('AuthSync.finishOnboarding()'); assert.equal(await open(), true); assert.equal(alerts.length, 2); await shot('signup');
        await fill('onboarding-student-pass-input', 'long-enough'); await ev('AuthSync.finishOnboarding()'); assert.equal(await open(), false); assert.equal(await ev('AuthSync.getActiveUser().name'), 'Dana');
    });
    assert.deepEqual(errors, []); console.log('Better login app tests passed'); stop(0);
})().catch(e => { console.error('✗', e); stop(1); });
