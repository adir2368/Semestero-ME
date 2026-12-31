// Sends and handles bug reports in real Chrome at phone size. Supabase calls are answered by a local database.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'); const { spawn } = require('child_process');
const { createCloudDb, OWNER_PASSWORD } = require('./helpers/cloud_db'); const ROOT = path.join(__dirname, '..'); const shots = process.argv[2]; const wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser; const stop = code => { if (browser) browser.kill(); process.exit(code); };
(async () => {
    const cloud = await createCloudDb({ students: [{ id: 'student_a', name: 'נועה לוי', email: 'noa@example.com', password: 'long-enough-1', state: { credits: 7 } }] });
    await cloud.close(); await cloud.upgrade(); await cloud.addReports(); await cloud.db.exec('update private.accounts set needs_new = false');
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
    const server = http.createServer((q, s) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); s.end(e ? '' : b); }); });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}/index.html`; const dport = +process.env.TEST_PORT || 9800 + process.pid % 400;
    browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + dport, '--user-data-dir=' + fs.mkdtempSync(path.join(os.tmpdir(), 'sem-report-')), '--no-first-run', '--window-size=420,860', 'about:blank'], { stdio: 'ignore' });
    let t; for (let i = 0; i < 40 && !t; i++) { await wait(300); try { t = (await (await fetch(`http://127.0.0.1:${dport}/json`)).json()).find(x => x.type === 'page'); } catch {} }
    const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0, outage = false; const cb = {}, errors = [];
    const send = (method, params = {}) => new Promise(r => { cb[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
    ws.onmessage = async m => {
        const d = JSON.parse(m.data); if (d.id) return cb[d.id]?.(d.result || d.error);
        if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description);
        if (d.method !== 'Fetch.requestPaused') return;
        const { requestId, request: q } = d.params; const allow = ['origin', 'methods'].map(n => ({ name: 'access-control-allow-' + n, value: '*' })).concat({ name: 'access-control-allow-headers', value: 'authorization,apikey,content-type,x-client-info,x-supabase-api-version,content-profile' }, { name: 'content-type', value: 'application/json' });
        const reply = (status, o) => send('Fetch.fulfillRequest', { requestId, responseCode: status, responseHeaders: allow, body: Buffer.from(JSON.stringify(o)).toString('base64') });
        if (q.method === 'OPTIONS') return reply(200, {});
        const fn = (new URL(q.url).pathname.match(/rpc\/(\w+)$/) || [])[1]; if (!fn) return reply(200, {});
        if (outage) return reply(404, { message: 'function not found' }); // also what an app gets before 004 was run
        const r = await cloud.rpc(fn, q.postData ? JSON.parse(q.postData) : {}); reply(r.error ? 400 : 200, r.data || r.error);
    };
    const ev = async e => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(e + ': ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text)); return r.result.value; };
    const until = async (e, what) => { for (let i = 0; i < 50; i++) { if (await ev(e).catch(() => false)) return; await wait(200); } throw new Error('Never happened: ' + what); };
    const shot = async n => { if (shots) { await wait(400); fs.writeFileSync(`${shots}/${n}.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); } };
    const ok = async (name, fn) => { await fn(); console.log('✓', name); };
    const text = i => ev(`document.getElementById('${i}').textContent`); const shown = i => ev(`document.getElementById('${i}').offsetParent !== null`);
    const write = (area, body) => ev(`document.getElementById('bug-report-area').value='${area}';document.getElementById('bug-report-text').value=${JSON.stringify(body)};document.getElementById('btn-send-bug-report').click()`);
    const rows = async () => (await cloud.db.query('select * from private.bug_reports order by created_at')).rows; const open = () => ev('window.openBugReportModal()');
    const load = async () => { await send('Page.navigate', { url: base }); await wait(1500); await until(`document.readyState==='complete' && typeof AuthSync==='object' && typeof gameState==='object' && !!window.openBugReportModal`, 'app loaded'); await wait(1500); };
    await send('Runtime.enable'); await send('Page.enable'); await send('Fetch.enable', { patterns: [{ urlPattern: '*supabase.co*' }] });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); } catch (e) {}` });
    await load();

    await ok('a guest opens the form from the page they are on, and the page is already chosen', async () => {
        await ev(`document.body.setAttribute('data-active-tab','tasks')`); await wait(50); await ev(`document.body.setAttribute('data-active-tab','settings')`); await wait(50); await open();
        assert.equal(await ev(`document.getElementById('bug-report-area').value`), 'tasks'); assert.equal(await shown('bug-report-name-row'), false); assert.equal(await shown('bug-report-inbox'), false); await shot('guest_form');
    });
    await ok('a report without a description is not sent', async () => { await write('tasks', ' '); await wait(200); assert.match(await text('bug-report-message'), /מה קרה/); assert.equal((await rows()).length, 0); });
    await ok('private links, addresses and keys are removed from the attached errors', async () => {
        await ev(`SemesteroSentry.recordCrash('error', { message: 'Failed https://moodle26.technion.ac.il/calendar/export_execute.php?userid=5&authtoken=secret1 for noa@example.com key ${'a1'.repeat(20)}' }, { filename: 'https://x.test/app.js?token=secret2', lineno: 7 }); document.getElementById('bug-report-attach').onchange()`);
        const preview = await text('diagnostics-preview-box'); assert(!/secret|authtoken|noa@|a1a1a1/.test(preview), preview); assert.match(preview, /app\.js:7/);
    });
    await ok('a guest report arrives without a name and is listed as sent', async () => {
        await write('tasks', 'The save button <b>does nothing</b>'); await until(`/נשלח\\. תודה/.test(document.getElementById('bug-report-message').textContent)`, 'sent message');
        const [r] = await rows(); assert.equal(r.user_id, null); assert.equal(r.body, 'The save button <b>does nothing</b>'); assert.equal(r.details.tab, 'tasks'); assert.equal(await ev(`document.getElementById('bug-report-text').value`), ''); assert.match(await text('bug-report-mine-list'), /נשלח/); await shot('guest_sent');
    });
    await ok('without a connection the report is kept, and is sent once when the connection is back', async () => {
        outage = true; await write('planner', 'Planner lost my semester'); await until(`/שמור במכשיר/.test(document.getElementById('bug-report-message').textContent)`, 'kept message'); assert.equal(await shown('bug-report-fallback'), true); await shot('waiting');
        assert.equal((await rows()).length, 1); outage = false; await ev(`window.dispatchEvent(new Event('online'));window.dispatchEvent(new Event('online'))`); await wait(800); assert.equal((await rows()).length, 2); await open(); assert(!/ממתין/.test(await text('bug-report-mine-list')));
    });
    const login = async (who, pw) => { const r = await ev(`AuthSync.loginWithPassword(${JSON.stringify(who)}, ${JSON.stringify(pw)})`); await until('AuthSync.isLoggedIn()', 'logged in ' + JSON.stringify(r)); };
    await ok('a student sees only their own reports and can leave their name out', async () => {
        await login('noa@example.com', 'long-enough-1'); await open(); assert.equal(await shown('bug-report-name-row'), true); assert.equal(await shown('bug-report-mine'), false); assert.equal(await shown('bug-report-inbox'), false);
        await write('study', 'Named report here'); await until(`/Named/.test(document.getElementById('bug-report-mine-list').textContent)`, 'listed'); await wait(300);
        await ev(`document.getElementById('bug-report-with-name').checked=false`); await write('study', 'Report without a name'); await wait(800);
        const list = await rows(); assert.equal(list.find(r => /^Named/.test(r.body)).user_id, 'student_a'); assert.equal(list.find(r => /without/.test(r.body)).user_id, null);
    });
    await ok('the owner sees all reports as plain text and marks one as fixed', async () => {
        await ev('AuthSync.logout(true)'); await login('adir_moshe', OWNER_PASSWORD); await open(); await until(`document.querySelectorAll('.bug-report-card').length===4`, 'inbox');
        assert.equal(await ev(`document.querySelectorAll('#bug-report-inbox-list b').length`), 0); assert.equal(await text('bug-report-new-count'), '4 חדשים'); await shot('owner_inbox');
        await ev(`[...document.querySelectorAll('.bug-report-card')].find(x=>/Named/.test(x.textContent)).querySelectorAll('.bug-report-actions button')[1].click()`); await until(`!!document.getElementById('sem-dlg-input-0')`, 'version question');
        await ev(`document.getElementById('sem-dlg-input-0').value='v3.5.11';document.querySelector('.sem-dialog-ok').click()`); await until(`document.querySelectorAll('.bug-report-card').length===3`, 'moved out of the open list');
        const r = (await rows()).find(x => /^Named/.test(x.body)); assert.equal(r.status, 'fixed'); assert.equal(r.fixed_in, '3.5.11'); await open(); // on a shared device this must not use up the student's notice
    });
    await ok('the student is told that it was fixed', async () => {
        await ev('AuthSync.logout(true)'); await login('noa@example.com', 'long-enough-1'); await open(); await until(`/תוקנה בגרסה 3\\.5\\.11/.test([...document.querySelectorAll('.ast-toast')].map(x=>x.textContent).join())`, 'toast'); assert.match(await text('bug-report-mine-list'), /תוקן \(גרסה 3\.5\.11\)/);
        assert.equal(await ev(`document.querySelector('#bug-report-modal .modal-content').scrollWidth <= innerWidth`), true); await shot('student_fixed'); await ev(`document.body.classList.add('a11y-light-mode');document.documentElement.classList.add('a11y-light-mode')`); await shot('light');
        await ev('window.closeBugReportModal()'); assert.equal(await shown('bug-report-text'), false);
    });
    await ok('a student asks for a missing improvement, the owner sees it as one, and the student hears when it is added', async () => {
        await ev(`document.body.classList.remove('a11y-light-mode');document.documentElement.classList.remove('a11y-light-mode')`); await open(); await ev(`document.getElementById('bug-report-kind-idea').click()`);
        assert.equal(await shown('bug-report-technical'), false); assert.match(await text('bug-report-text-label'), /מה חסר/); await shot('idea_form');
        await write('tasks', 'Filter tasks by course'); await until(`/Filter/.test(document.getElementById('bug-report-mine-list').textContent)`, 'listed'); await wait(300); await shot('idea_sent');
        const r = (await rows()).find(x => /^Filter/.test(x.body)); assert.equal(r.kind, 'idea'); assert.deepEqual(r.details, {}); assert.equal((await rows()).filter(x => x.kind === 'bug').length, 4);
        const card = `[...document.querySelectorAll('.bug-report-card')].find(x=>/Filter/.test(x.textContent))`;
        await ev('AuthSync.logout(true)'); await login('adir_moshe', OWNER_PASSWORD); await open(); await until(`!!${card}`, 'inbox'); assert.match(await ev(`${card}.textContent`), /שיפור חסר/); assert.equal(await ev(`${card}.querySelector('details')`), null); await shot('owner_inbox_idea');
        await ev(`${card}.querySelectorAll('.bug-report-actions button')[1].click()`); await until(`!!document.getElementById('sem-dlg-input-0')`, 'version question'); await ev(`document.getElementById('sem-dlg-input-0').value='4.0.0';document.querySelector('.sem-dialog-ok').click()`); await until(`!${card}`, 'handled');
        await ev('AuthSync.logout(true)'); await login('noa@example.com', 'long-enough-1'); await open(); await until(`/שיפור שביקשת נוסף בגרסה 4\\.0\\.0/.test([...document.querySelectorAll('.ast-toast')].map(x=>x.textContent).join())`, 'toast'); assert.match(await text('bug-report-mine-list'), /נוסף \(גרסה 4\.0\.0\)/);
    });
    const addPictures = n => ev(`(async()=>{const dt=new DataTransfer();for(let i=0;i<${n};i++){const c=document.createElement('canvas');c.width=3000;c.height=1500;const x=c.getContext('2d');x.fillStyle=['#2563eb','#16a34a','#dc2626','#9333ea'][i];x.fillRect(0,0,3000,1500);dt.items.add(new File([await new Promise(r=>c.toBlob(r,'image/png'))],'p'+i+'.png',{type:'image/png'}));}
        const f=document.getElementById('bug-report-picture-input');f.files=dt.files;f.onchange();})()`);
    const thumbs = '#bug-report-pictures img', tapAt = async sel => { const p = await ev(`(()=>{const b=document.querySelector('${sel}').getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2}})()`); for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...p, button: 'left', clickCount: 1 }); await wait(200); };
    await ok('up to three pictures are added, made small, and can be removed', async () => {
        await open(); await addPictures(4); await until(`document.querySelectorAll('${thumbs}').length===3 && !document.getElementById('btn-send-bug-report').disabled`, 'three pictures'); assert.match(await text('bug-report-message'), /עד 3/); assert.equal(await shown('bug-report-pictures-note'), true);
        const sizes = await ev(`Promise.all([...document.querySelectorAll('${thumbs}')].map(async i=>{await i.decode();return [i.naturalWidth,i.naturalHeight,i.src.slice(0,16),i.src.length<=500000]}))`); assert.deepEqual(sizes[0], [1600, 800, 'data:image/jpeg;', true]);
        await ev(`document.querySelector('#bug-report-pictures button').click()`); assert.equal(await ev(`document.querySelectorAll('${thumbs}').length`), 2); await ev(`document.getElementById('bug-report-pictures').scrollIntoView({block:'center'})`); await shot('pictures');
    });
    await ok('the exact place is marked with a tap, without pressing what is there', async () => {
        await ev(`setActiveMainTab('tasks')`); await wait(300); await ev(`document.getElementById('bug-report-text').value='half written';document.getElementById('btn-bug-report-place').click()`); assert.equal(await shown('bug-report-text'), false);
        await ev(`[...document.querySelectorAll('.report-place-bar button')].find(b=>/ביטול/.test(b.textContent)).click()`); await until(`document.getElementById('bug-report-text').offsetParent!==null`, 'back after cancel'); assert.equal(await shown('bug-report-place'), false);
        await ev(`document.getElementById('btn-bug-report-place').click()`); await shot('place_1'); await ev(`window.pressed=0;document.getElementById('tab-tasks').addEventListener('click',()=>window.pressed++);document.getElementById('tab-tasks').scrollIntoView({block:'center'});document.querySelector('.report-place-bar .btn-primary').click()`); await wait(200); await shot('place_2');
        await tapAt('#tab-tasks'); await until(`document.getElementById('bug-report-place').offsetParent!==null`, 'place shown'); assert.equal(await ev('window.pressed'), 0); assert.match(await text('bug-report-place-text'), /#tab-tasks\)$/);
        assert.equal(await ev(`document.getElementById('bug-report-text').value`), 'half written'); assert.equal(await ev(`document.querySelectorAll('${thumbs}').length`), 2); assert.equal(await ev(`document.querySelectorAll('.report-place-cover,.report-place-bar').length`), 0); await ev(`document.getElementById('bug-report-place').scrollIntoView({block:'center'})`); await shot('place_3');
    });
    await ok('without a connection the pictures wait outside the student record, and arrive with the report', async () => {
        outage = true; await write('tasks', 'Report with pictures'); await until(`/שמור במכשיר/.test(document.getElementById('bug-report-message').textContent)`, 'kept message'); assert(!(await ev(`localStorage.getItem('semestero_bug_reports')`)).includes('data:image')); assert.equal(await ev(`ReportExtras.read(JSON.parse(localStorage.getItem('semestero_bug_reports')).find(r=>/pictures/.test(r.text)).id).then(p=>p.length)`), 2);
        assert.equal(await ev(`document.querySelectorAll('${thumbs}').length`), 0); assert.equal(await shown('bug-report-place'), false); outage = false; await load(); await ev(`window.dispatchEvent(new Event('online'))`); await wait(1200);
        const r = (await rows()).find(x => /with pictures/.test(x.body)); assert.match(r.place, /tab-tasks/); assert.equal((await cloud.db.query('select 1 from private.bug_report_pictures where report_id=$1', [r.id])).rows.length, 2); assert.equal(await ev(`ReportExtras.read('${r.id}').then(p=>p.length)`), 0);
    });
    await ok('the owner sees the place, and opens the pictures', async () => {
        const card = `[...document.querySelectorAll('.bug-report-card')].find(x=>/with pictures/.test(x.textContent))`; await ev('AuthSync.logout(true)'); await login('adir_moshe', OWNER_PASSWORD); await open(); await until(`!!${card}`, 'inbox'); assert.match(await ev(`${card}.textContent`), /#tab-tasks/);
        await ev(`${card}.querySelector('.bug-report-pictures button').click()`); await until(`${card}.querySelectorAll('.bug-report-picture-full').length===2`, 'pictures'); assert.equal(await ev(`${card}.querySelector('img').decode().then(()=>true)`), true); await ev(`${card}.scrollIntoView()`); await shot('owner_pictures');
    });
    await ok('the owner turns on phone notifications and makes a key that is shown once', async () => {
        const box = `document.getElementById('bug-report-settings-rows')`, press = t => ev(`[...${box}.querySelectorAll('button')].find(b=>/${t}/.test(b.textContent)).click()`); await cloud.addNet();
        await ev(`document.getElementById('bug-report-settings').open=true`); await press('הפעל'); await until(`!!${box}.querySelector('a[href^="ntfy://ntfy.sh/semestero-"]')`, 'channel link'); assert.equal((await cloud.db.query('select 1 from net.sent')).rows.length, 1);
        await press('צור מפתח'); await until(`/מוצג רק עכשיו/.test(${box}.textContent)`, 'key'); await ev(`document.getElementById('bug-report-settings').scrollIntoView({block:'center'})`); await shot('settings'); await press('סיימתי'); await until(`/בטל חיבור/.test(${box}.textContent)`, 'key hidden');
        await press('בטל חיבור'); await until(`/צור מפתח/.test(${box}.textContent)`, 'access off'); await press('כבה'); await until(`/כבויה/.test(${box}.textContent)`, 'notifications off'); assert.equal(await ev(`!!${box}.querySelector('a')`), false);
    });
    assert.deepEqual(errors, []); console.log('Bug report app tests passed'); stop(0);
})().catch(e => { console.error('✗', e); stop(1); });
