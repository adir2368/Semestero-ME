// Google calendar on the phone: which events the page makes, what CalendarPlan.java changes, and the card in Settings.
const assert = require('assert'), fs = require('fs'), http = require('http'), os = require('os'), path = require('path'), vm = require('vm');
const { spawn, spawnSync } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r/g, '');

// 1. The events
const app = read('app.js'), grab = name => { const from = app.indexOf(`function ${name}(`); return app.slice(from, app.indexOf('\n}\n', from) + 2); };
const page = { console, setTimeout, clearTimeout, crypto: globalThis.crypto, addEventListener() {}, localStorage: { getItem: () => null, setItem() {} }, document: { readyState: 'loading', addEventListener() {}, getElementById: () => null } };
page.window = page; vm.createContext(page);
vm.runInContext(read('utils.js') + read('technion_academic_calendar.js') + ['parseDateToIso', 'parseTaskDueDateParts', 'getDeduplicatedCoursesList'].map(grab).join('\n') + read('phone_calendar.js'), page);
const lesson = { courseId: '114052', courseName: 'פיסיקה 2', type: 'הרצאה 10', room: 'אולם 1', lecturer: 'מרצה', startTime: '08:30', endTime: '10:30' };
const timetable = { semester: '202601', source: 'CheeseFork Live', days: [{ dayIndex: 1, classes: [lesson, { ...lesson, type: 'תרגול 11' }] }, { dayIndex: 4, classes: [lesson] }] };
page.getActiveTimetableSchedule = () => timetable;
page.gameState = { courses: {
    114052: { code: '114052', name: 'פיסיקה 2', status: 'active', moedA: '2027-02-05', moedAStartTime: '09:00', moedAEndTime: '12:00', moedB: '2027-03-09', tasks: [
        { id: 'a', title: 'גיליון 3', type: 'hw', dueDate: '2027-01-10 23:59' }, { id: 'b', title: 'גיליון 2', type: 'hw', dueDate: '2026-12-20', status: 'submitted' }, { id: 'c', title: 'ללא תאריך', type: 'hw' },
        { id: 'd', title: "מועד א'", type: 'exam', dueDate: '2027-02-05' }, { id: 'e', title: 'גיליון ישן', type: 'hw', dueDate: '2026-03-01' }, { id: 'f', title: 'בוחן אמצע', type: 'midterm', dueDate: '2027-01-03' }] },
    104043: { code: '104043', name: 'קורס שהושלם', status: 'mastered', moedA: '2027-02-07', tasks: [{ id: 'z', title: 'גיליון', type: 'hw', dueDate: '2027-01-11' }] } } };
const now = new Date(2026, 11, 26, 12), events = JSON.parse(JSON.stringify(page.PhoneCalendar.collect(now))), find = text => events.filter(e => e.title.includes(text));
assert.equal(new Set(events.map(e => e.key)).size, events.length); events.forEach(e => assert(/^[a-z][0-9a-f]{14}$/.test(e.key), e.key));
const monday = find('הרצאה 10')[0];
assert.deepEqual([monday.start, monday.end, monday.until, monday.place], ['2026-11-02T08:30', '2026-11-02T10:30', '2027-01-28', 'אולם 1']);
assert(find('הרצאה 10').length === 2 && find('תרגול 11').length === 1); assert(find('הרצאה 10')[1].skip.includes('2026-12-10'), 'no class on a holiday');
assert.deepEqual([find('גיליון 3')[0].start, find('גיליון 3')[0].end, find('גיליון 3')[0].free], ['2027-01-10T23:29', '2027-01-10T23:59', true]);
assert(find('גיליון 2')[0].title.startsWith('✓ ') && find('גיליון 2')[0].allDay, 'handed in, and no hour is invented');
assert.deepEqual(find('מבחן').map(e => [e.start, e.end]), [['2027-02-05T09:00', '2027-02-05T12:00'], ['2027-01-03', '2027-01-04'], ['2027-03-09', '2027-03-10']]);
assert.equal(find('ללא תאריך').length + find('גיליון ישן').length + find('קורס שהושלם').length, 0);
assert.equal(events.length, 8);
timetable.semester = '202602'; // next semester's timetable, loaded during this one
assert(page.PhoneCalendar.collect(now).filter(e => e.until).every(e => e.start >= '2027-03-24' && e.until === '2027-07-08')); timetable.semester = '202503';
assert.equal(page.PhoneCalendar.collect(now).filter(e => e.until).length, 0, 'an old timetable is not written into this semester');
console.log('ok: the events');

// 2. What changes in the calendar, in the real Java file
if (spawnSync('javac', ['-version']).status !== 0) console.log('No Java compiler on this computer: CalendarPlan.java was not checked');
else {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-calendar-')), env = { ...process.env }; delete env.JAVA_TOOL_OPTIONS;
    fs.writeFileSync(path.join(out, 'Check.java'), `package com.technion.semestero;
import java.util.*;
public class Check {
    static final String A = "aaaaaaaa", B = "bbbbbbbb", K1 = "c00000000000001", K2 = "t00000000000002";
    static void check(boolean ok, String what) { if (!ok) { System.out.println("FAILED " + what); System.exit(1); } }
    static CalendarPlan.Row row(long id, String key, String device, long since, long end) { return CalendarPlan.read(id, end, "text\\n\\n" + CalendarPlan.mark(key, device, since)); }
    static CalendarPlan plan(List<CalendarPlan.Row> rows, Map<String, String> wanted, Map<String, String> written) { return CalendarPlan.make(rows, wanted, written, A, 100, 1000); }
    static boolean nothing(CalendarPlan p) { return p.insert.isEmpty() && p.update.isEmpty() && p.delete.isEmpty(); }
    public static void main(String[] a) {
        Map<String, String> none = new HashMap<>(), both = new HashMap<>(); both.put(K1, "x"); both.put(K2, "y");
        check(CalendarPlan.read(1, 0, "Semestero: my own note") == null && CalendarPlan.read(1, 0, null) == null, "the student's own events are not ours");
        check(plan(List.of(), both, none).insert.size() == 2, "first time: everything is added");
        List<CalendarPlan.Row> rows = List.of(row(1, K1, A, 100, 2000), row(2, K2, A, 100, 2000));
        check(nothing(plan(rows, both, both)), "again: nothing changes");
        Map<String, String> changed = new HashMap<>(both); changed.put(K1, "z");
        CalendarPlan p = plan(rows, changed, both); check(p.update.equals(Map.of(K1, 1L)) && p.insert.isEmpty() && p.delete.isEmpty(), "one change, one update");
        Map<String, String> less = Map.of(K1, "x");
        check(plan(rows, less, both).delete.equals(List.of(2L)), "removed in Semestero");
        check(plan(List.of(rows.get(0), row(2, K2, A, 100, 900)), less, both).delete.isEmpty(), "what is over stays");
        check(nothing(plan(List.of(rows.get(0)), both, both)), "deleted by the student stays deleted");
        check(plan(List.of(), both, both).gone, "all deleted: ask");
        p = plan(List.of(rows.get(0), row(7, K1, B, 200, 2000)), both, both); check(p.otherDevice && nothing(p), "a newer device writes, this one stops");
        p = plan(List.of(row(7, K1, B, 50, 2000), rows.get(0), rows.get(1), row(8, K2, B, 50, 2000)), both, both);
        check(new HashSet<>(p.delete).equals(Set.of(7L, 8L)) && p.insert.isEmpty() && p.update.isEmpty(), "two devices at once: one copy stays");
        p = plan(List.of(row(7, K1, B, 50, 2000)), less, none); check(p.update.equals(Map.of(K1, 7L)) && p.insert.isEmpty() && p.delete.isEmpty(), "taking over reuses the events");
        System.out.println("ok: what changes in the calendar");
    }
}`);
    for (const [tool, args] of [['javac', ['-encoding', 'UTF-8', '-d', out, path.join(ROOT, 'android/app/src/main/java/com/technion/semestero/CalendarPlan.java'), path.join(out, 'Check.java')]], ['java', ['-cp', out, 'com.technion.semestero.Check']]]) {
        const result = spawnSync(tool, args, { encoding: 'utf8', env }); if (result.stdout) process.stdout.write(result.stdout); assert.equal(result.status, 0, result.stderr);
    }
    fs.rmSync(out, { recursive: true, force: true });
}

// 3. The card in Settings, on the website and in the app
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-phone-calendar-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };
const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/sample_student_state.json'), 'utf8'));
// A pretend Android app that answers what the test tells it to
const phone = `window.asked = []; window.phoneSays = { on: false, problem: '' };
    const calendars = [{ ref: 'dana@gmail.com dana@gmail.com', name: 'dana@gmail.com', account: 'dana@gmail.com', primary: true }, { ref: 'dana@gmail.com x', name: 'לימודים', account: 'dana@gmail.com', primary: false }];
    window.SemesteroWidgetBridge = { getNativeApkVersion: () => '99.0.0', openAppPermissions: () => asked.push(['settings']), calendarTake: () => JSON.stringify({ calendar: calendars[0].ref, uid: 'guest', at: Date.now(), calendars, ...phoneSays }),
        calendarAsk(id, action, json) { asked.push([action, JSON.parse(json)]); if (action === 'on' && !phoneSays.problem) phoneSays.on = true; if (action === 'off') phoneSays = { on: false, problem: '' }; setTimeout(() => PhoneCalendar.nativeDone(id), 20); } };`;

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 14300 + process.pid % 300;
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
    const until = async (what, e) => { for (let i = 0; i < 100; i++) { if (await ev(e).catch(() => false)) return; await wait(100); } throw new Error('Never happened: ' + what); };
    const picture = async name => { if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, name + '.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: process.env.SHOTS ? 2 : 1, mobile: true });
    await send('Page.enable'); await send('Network.enable'); await send('Network.setBypassServiceWorker', { bypass: true });
    await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*ntfy.sh*', '*sentry.io*', '*api.github.com*', '*gist.github*', '*idofangbentov*', '*cheesefork.cf*', '*technion-sap-info-fetcher*'] });
    await send('Page.navigate', { url: site + '/blank' }); await until('the blank page', `location.pathname === '/blank'`);
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))})`);
    const open = async () => {
        await send('Page.navigate', { url: site + '/index.html?' + Math.random() });
        await until('the app starts', `location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses && !!window.PhoneCalendar`);
        await wait(2500); await ev(`openSettingsGroup('sync')`); await wait(500);
    };
    const text = () => ev(`document.getElementById('phone-calendar-content').innerText`), buttons = () => ev(`[...document.querySelectorAll('#phone-calendar-content button')].map(b => b.textContent)`);
    const press = async (label, then) => { await ev(`[...document.querySelectorAll('#phone-calendar-content button')].find(b => b.textContent === '${label}').click()`); await until(then, `document.getElementById('phone-calendar-content').innerText.includes('${then}')`); };
    const last = () => ev(`asked[asked.length - 1]`);

    await open(); assert.deepEqual(await buttons(), [], 'the website offers no button'); assert(/אפליקציית האנדרואיד/.test(await text())); await picture('website');
    assert.equal(await ev(`document.querySelectorAll('#input-apps-script-webhook, [id^="setting-cal-id-"], #btn-trigger-manual-calendar-pull').length`), 0);

    await send('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.pathname === '/index.html') { ${phone} }` });
    await open(); assert.deepEqual(await buttons(), ['חבר ליומן Google']); assert.deepEqual(await ev(`asked.map(a => a[0])`), ['status'], 'nothing is written before the student agrees'); await picture('off');
    await press('חבר ליומן Google', 'היומן מחובר'); let [action, sent] = await last(); assert(action === 'on' && sent.uid === 'guest' && sent.events.length > 3); await picture('on');
    assert(await ev('PhoneCalendar.isOn()')); assert.equal(await ev(`document.documentElement.scrollWidth <= innerWidth`), true);

    // A change is sent by itself, once
    await ev(`(() => { asked.length = 0; const c = Object.values(gameState.courses).find(c => c.status === 'active'); c.tasks.push({ id: 'new1', title: 'גיליון חדש', type: 'hw', dueDate: '2027-01-12' }); notifyStateChanged(); notifyStateChanged(); })()`);
    await until('the change is sent', `asked.length > 0`); await wait(4000);
    const syncs = await ev(`asked.filter(a => a[0] === 'sync').map(a => a[1].events.some(e => e.title.includes('גיליון חדש')))`); assert.deepEqual(syncs, [true]);

    // Another calendar, and the states that need the student
    await ev(`(() => { const list = document.getElementById('phone-calendar-choice'); list.selectedIndex = 1; list.dispatchEvent(new Event('change')); })()`); await wait(300); [action, sent] = await last(); assert.deepEqual([action, sent.calendar], ['on', 'dana@gmail.com x']);
    await press('כבה והסר מהיומן', 'יתעדכנו לבד'); assert.equal((await last())[0], 'off');
    await ev(`phoneSays = { on: true, problem: 'device' }`); await press('חבר ליומן Google', 'מכשיר אחר שלך'); await picture('device');
    await ev(`phoneSays = { on: true, problem: '' }`); await press('עדכן מהמכשיר הזה במקום', 'היומן מחובר'); assert.equal((await last())[1].takeOver, true);
    await press('כבה והסר מהיומן', 'יתעדכנו לבד');
    await ev(`phoneSays = { on: false, problem: 'permission' }`); await press('חבר ליומן Google', 'צריך את האישור שלך'); assert.deepEqual(await buttons(), ['אשר גישה ליומן']);
    await press('אשר גישה ליומן', 'בהגדרות של הטלפון'); assert.deepEqual(await buttons(), ['פתח את הגדרות הטלפון', 'נסה שוב']);
    await ev(`phoneSays = { on: false, problem: 'calendar' }`); await press('נסה שוב', 'לא נמצא במכשיר יומן Google');
    console.log('Phone calendar tests passed'); await stop(0);
})().catch(e => { console.error('✗', e.stack); stop(1); });
