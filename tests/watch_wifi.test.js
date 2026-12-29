// The watch gets its data straight from the computer over the home Wi-Fi: the real page in Chrome, the real server and the watch's real Java code.
const assert = require('assert'), crypto = require('crypto'), fs = require('fs'), http = require('http'), net = require('net'), os = require('os'), path = require('path'), readline = require('readline');
const { spawn, spawnSync } = require('child_process');
const { createWifiServer } = require('../wifi_server');

const root = path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome || spawnSync('javac', ['-version']).status !== 0) { console.log('SKIPPED: this needs Chrome and a Java compiler'); process.exit(0); }
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'watch-wifi-')), closing = [];
const stop = async code => {
    for (const close of closing.reverse()) { try { await close(); } catch {} }
    await wait(1000);
    try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
    process.exit(code);
};
const freePort = () => new Promise(r => { const s = net.createServer(); s.listen(0, () => { const { port } = s.address(); s.close(() => r(port)); }); });

async function openPage() {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const site = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(root, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => site.listen(0, '127.0.0.1', r)); closing.push(() => site.close());
    const address = `http://127.0.0.1:${site.address().port}`, port = +process.env.TEST_PORT || await freePort();
    const browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + path.join(temp, 'chrome'), '--no-first-run', 'about:blank'], { stdio: 'ignore' });
    closing.push(() => browser.kill());
    let version; for (let i = 0; i < 100 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
    const pending = {}; let last = 0;
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++last] = r; ws.send(JSON.stringify({ id: last, method, params, sessionId })); });
    closing.push(() => Promise.race([command('Browser.close'), wait(3000)])); // a browser that is already gone never answers
    const { targetId } = await command('Target.createTarget', { url: 'about:blank' }), { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
    const run = async expression => {
        const r = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
        if (r.failed || r.exceptionDetails) throw new Error(JSON.stringify(r.failed || r.exceptionDetails)); return r.result.value;
    };
    const until = async (expression, tries = 300) => { for (let i = 0; i < tries; i++) { if (await run(expression).catch(() => false)) return; await wait(150); } throw new Error('Never happened: ' + expression); };
    await command('Network.enable', {}, sessionId);
    await command('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*github*', '*idofangbentov*', '*cheesefork*', '*technion*', '*jsdelivr*'] }, sessionId);
    await command('Page.navigate', { url: address + '/blank' }, sessionId); await until(`location.pathname === '/blank'`);
    const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8')), due = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    Object.assign(state.courses['034035'], { status: 'active', tasks: [{ id: 'watch1', title: 'תרגיל לשעון', type: 'hw', dueDate: due, completed: false }] });
    await run(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99');
        localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))});`);
    await command('Page.navigate', { url: address + '/index.html' }, sessionId);
    await until(`document.readyState === 'complete' && !!window.WifiSync && !!window.collectWatchData && !!gameState.courses`);
    return run;
}

// The watch: PcLink.java, told what to do line by line
function startWatch() {
    const folder = path.join(temp, 'java'); fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'Watch.java'), `package com.technion.semestero.wear;
import java.io.*; import java.util.*; import java.util.concurrent.atomic.*;
public class Watch {
    static PrintStream out;
    static synchronized void say(String line) { out.println(line); }
    public static void main(String[] a) throws Exception {
        out = new PrintStream(new FileOutputStream(FileDescriptor.out), true, "UTF-8");
        PcLink pc = new PcLink(javax.net.SocketFactory.getDefault(), Integer.parseInt(a[0]));
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in));
        AtomicBoolean stopped = new AtomicBoolean(); PcLink.Approval[] approval = {null};
        for (String line; (line = in.readLine()) != null; ) {
            String todo = line;
            if (todo.equals("stop")) { stopped.set(true); continue; }
            new Thread(() -> {
                try {
                    if (todo.equals("join")) {
                        stopped.set(false);
                        PcLink.Approval got = pc.join(PcLink.pick(Arrays.asList(pc.greet("127.0.0.1", 3000))), "Watch \\"1\\"", n -> say("number " + n), stopped::get);
                        if (got != null) approval[0] = got;
                        say(got == null ? "stopped" : "joined " + got.deviceId + " " + got.key);
                    } else if (todo.equals("read")) say("data " + pc.read(pc.greet("127.0.0.1", 3000), approval[0]));
                    else if (todo.startsWith("pick ")) {
                        List<PcLink.Computer> found = new ArrayList<>();
                        for (String hello : todo.substring(5).split(";")) if (!hello.isEmpty()) found.add(new PcLink.Computer("192.168.1." + (found.size() + 1), hello));
                        say("picked " + PcLink.pick(found).host);
                    }
                } catch (PcLink.Problem p) { say("problem " + p.getMessage()); }
            }).start();
        }
        System.exit(0);
    }
}`);
    const env = { ...process.env }; delete env.JAVA_TOOL_OPTIONS;
    const built = spawnSync('javac', ['-encoding', 'UTF-8', '-d', folder, path.join(root, 'android/wear/src/main/java/com/technion/semestero/wear/PcLink.java'), path.join(folder, 'Watch.java')], { encoding: 'utf8', env });
    assert.equal(built.status, 0, built.stderr);
    return port => {
        const java = spawn('java', ['-cp', folder, 'com.technion.semestero.wear.Watch', String(port)], { env, stdio: ['pipe', 'pipe', 'inherit'] }), said = [], waiting = [];
        closing.push(() => java.stdin.end());
        readline.createInterface({ input: java.stdout }).on('line', l => waiting.length ? waiting.shift()(l) : said.push(l));
        const next = () => said.length ? Promise.resolve(said.shift()) : new Promise((done, fail) => { const t = setTimeout(() => fail(new Error('The watch said nothing')), 40000); waiting.push(l => { clearTimeout(t); done(l); }); });
        return { next, tell: line => java.stdin.write(line + '\n'), ask: line => { java.stdin.write(line + '\n'); return next(); } };
    };
}

(async () => {
    const page = await openPage(), port = await freePort(), seen = []; let phoneSyncs = 0;
    const make = () => createWifiServer({
        file: path.join(temp, 'wifi.dat'), port, account: async () => page('WifiSync.account()'),
        onSync: async () => { phoneSyncs++; return { error: 'busy' }; },
        onWatch: async ({ uid }) => { seen.push(uid); return page(`WifiSync.forWatch(${JSON.stringify(uid)})`); }
    });
    let server = make(); server.start(); closing.push(() => server.close());
    const watch = startWatch()(port);

    // Which computer to ask
    const hello = (pairing, join, more = ',"watch":true') => `{"semestero":1,"id":"x","nonce":"y","pairing":${pairing},"join":${join}${more}}`;
    assert.equal(await watch.ask('pick '), 'problem unreachable'); assert.equal(await watch.ask('pick ' + hello(false, false)), 'problem first'); assert.equal(await watch.ask('pick ' + hello(false, true, '')), 'problem old');
    assert.equal(await watch.ask('pick ' + [hello(false, true), hello(false, true)].join(';')), 'problem several'); assert.equal(await watch.ask('pick ' + [hello(false, true), hello(true, true)].join(';')), 'picked 192.168.1.2');
    console.log('ok: the watch asks the right computer');

    // Joining: the same number, and nothing without the approval
    const requested = async () => { for (let i = 0; i < 100; i++) { const { request } = server.status(); if (request) return request; await wait(50); } throw new Error('No request on the computer'); };
    assert.equal(await watch.ask('join'), 'problem unreachable', 'a computer without devices must not listen');
    server.startPairing(); await wait(100);
    let number = await watch.ask('join'), request = await requested();
    assert.equal(number, 'number ' + request.number); assert.equal(request.kind, 'watch'); assert.equal(request.name, 'Watch 1');
    await wait(1800); assert.equal(server.status().devices.length, 0, 'joined without approval');
    server.answerRequest(request.id, false); assert.equal(await watch.next(), 'problem refused');
    await watch.ask('join'); watch.tell('stop'); assert.equal(await watch.next(), 'stopped'); assert.equal(server.status().devices.length, 0);
    for (let i = 0; i < 60 && server.status().request; i++) await wait(250); // the computer closes the abandoned window by itself
    assert.equal(server.status().request, null);
    await watch.ask('join'); request = await requested(); server.answerRequest(request.id, true);
    const [joined, deviceId, key] = (await watch.next()).split(' '); assert.equal(joined, 'joined'); assert.equal(server.status().devices[0].kind, 'watch');
    console.log('ok: the watch joins after an approval');

    // Reading: what the page shows, under the names the watch reads
    const read = async () => { const line = await watch.ask('read'); assert(line.startsWith('data '), line); return JSON.parse(line.slice(5)); };
    const data = await read(); assert.equal(data.account, await page('WifiSync.account()')); assert(Math.abs(data.data_at - Date.now()) < 60000);
    assert(JSON.parse(data.all_tasks_json).some(t => t.title === 'תרגיל לשעון'), 'the open task is missing'); assert.equal(JSON.parse(data.full_timetable_json).length, 7);
    assert.deepEqual(JSON.parse(data.full_timetable_json).map(d => d.classes.length), await page('[0,1,2,3,4,5,6].map(i => { const d = getActiveTimetableSchedule().days.find(x => x.dayIndex === i); return d && !d.isFree && d.classes ? d.classes.length : 0; })'));
    // The course colors of the phone, for the switch on the watch: each class and task has the color it has on the page, as #rrggbb
    const colored = JSON.parse(data.full_timetable_json).flatMap(d => d.classes), codes = [...new Set(colored.map(c => c.courseId))];
    assert(codes.length > 1, 'no classes to compare'); const onPage = JSON.parse(await page(`JSON.stringify(${JSON.stringify(codes)}.map(getCourseAccentColor))`));
    colored.forEach(c => assert.equal(c.color, onPage[codes.indexOf(c.courseId)], 'another color for ' + c.courseId)); assert.equal(new Set(onPage).size, codes.length);
    for (const t of JSON.parse(data.all_tasks_json)) assert.match(t.color, /^#[0-9a-f]{6}$/i, 'no color for ' + t.title);
    await page(`gameState.courseCustomIcons = { ...gameState.courseCustomIcons, ${JSON.stringify(codes[0])}: { iconKey: 'book', color: '#abc' } }; Object.values(gameState.courses).forEach(c => (c.tasks || []).forEach(t => { if (t.id === 'watch1') t.color = '#123456'; })); true`);
    const chosen = await read(); assert(JSON.parse(chosen.full_timetable_json).flatMap(d => d.classes).filter(c => c.courseId === codes[0]).every(c => c.color === '#aabbcc'), 'the chosen color is missing');
    assert.equal(JSON.parse(chosen.all_tasks_json).find(t => t.title === 'תרגיל לשעון').color, '#123456');
    // The watch face shows how many tasks it got, so all of them must arrive
    const open = await page(`(() => { const list = Object.values(gameState.courses).find(c => (c.tasks || []).some(t => t.id === 'watch1')).tasks; for (let i = 1; i <= 20; i++) list.push({ ...list[0], id: 'many' + i, title: 'משימה מספר ' + i }); return getUpcomingPriorityTasks().totalOpen; })()`);
    assert(open > 20); assert.equal(JSON.parse((await read()).all_tasks_json).length, open, 'the watch must get every open task');
    await page(`Object.values(gameState.courses).forEach(c => { if (c.tasks) c.tasks = c.tasks.filter(t => !/^many/.test(t.id)); }); true`);
    console.log('ok: the watch gets the course colors of the page');
    const known = fs.readFileSync(path.join(root, 'android/wear/src/main/java/com/technion/semestero/wear/WearDataSyncService.java'), 'utf8');
    for (const name of Object.keys(data)) assert(known.includes(`"${name}"`), 'the watch does not read ' + name);
    const phoneNames = [...fs.readFileSync(path.join(root, 'android/app/src/main/java/com/technion/semestero/WearSyncManager.java'), 'utf8').matchAll(/json\.put\("(\w+)"/g)].map(m => m[1]).filter(n => !/^(day_|date_|day_name)|_done$/.test(n));
    for (const name of phoneNames) assert(name in data, 'the phone sends ' + name + ', but the computer does not');
    await page(`Object.values(gameState.courses).forEach(c => (c.tasks || []).forEach(t => { if (t.id === 'watch1') { t.completed = true; t.status = 'done'; } })); notifyStateChanged({ recalculate: false }); true`);
    const later = await read(); assert(!JSON.parse(later.all_tasks_json).some(t => t.title === 'תרגיל לשעון'), 'a finished task is still on the watch'); assert(later.changed_at > data.changed_at, 'the change has no later time');
    console.log('ok: the watch reads the classes and tasks of the page');

    // A watch only reads, keeps its own account, and stops when it is disconnected
    const greeting = await new Promise(r => { const s = net.connect(port, '127.0.0.1'); s.once('data', d => { r(JSON.parse(d)); s.destroy(); }); });
    const iv = crypto.randomBytes(12), box = crypto.createCipheriv('aes-256-gcm', Buffer.from(key, 'base64'), iv); box.setAAD(Buffer.from(['semestero-wifi-1', greeting.id, greeting.nonce, deviceId, 'ask'].join('|')));
    const sent = Buffer.concat([box.update(JSON.stringify({ uid: 'guest', state: { courses: { 1: {} } }, baseId: '' })), box.final(), box.getAuthTag()]);
    await new Promise(r => { const s = net.connect(port, '127.0.0.1'); s.once('data', () => { s.write(JSON.stringify({ from: deviceId, nonce: greeting.nonce, iv: iv.toString('base64'), data: sent.toString('base64') }) + '\n'); s.on('data', () => {}); s.on('close', r); }); });
    assert.equal(phoneSyncs, 0, 'a watch must not be able to change the data'); assert(seen.every(uid => uid === data.account));
    server.close(); server = make(); server.start(); await wait(200); assert.equal((await read()).account, data.account, 'the approval is lost after a restart');
    assert.equal((await page(`WifiSync.forWatch('someone')`)).error, 'account', 'another account must not be sent');
    server.startPairing(); server.forget(deviceId); assert.equal(await watch.ask('read'), 'problem unknown');
    console.log('ok: read only, and disconnecting');
    console.log('Watch Wi-Fi test passed'); await stop(0);
})().catch(e => { console.error('✗', e.stack); stop(1); });
