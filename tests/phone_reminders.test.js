// Reminders of the Android app: what phone_reminders.js puts on the list, when ReminderTimes.java shows it, and how an answer on a notification is saved.
const assert = require('assert'), fs = require('fs'), http = require('http'), os = require('os'), path = require('path'), vm = require('vm');
const { spawn, spawnSync } = require('child_process');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms));
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r/g, '');

// 1. The list
const prefs = {};
const page = { console, parseDateToIso: text => text, setTimeout, clearTimeout, crypto: globalThis.crypto, addEventListener() {}, localStorage: { getItem: () => null, setItem() {} }, document: { readyState: 'loading', addEventListener() {}, getElementById: () => null } };
page.window = page; vm.createContext(page); vm.runInContext(read('technion_academic_calendar.js') + read('phone_calendar.js') + read('phone_reminders.js'), page);
const lesson = (startTime, endTime, more) => ({ courseId: '114052', courseName: 'פיסיקה 2', type: 'הרצאה 10', room: 'אולמן 506', lecturer: 'מרצה', startTime, endTime, ...more });
const timetable = { days: [{ dayIndex: 2, classes: [lesson('10:30', '12:30'), lesson('14:30', '15:30', { room: 'טכניון', type: 'תרגול 11' })] }, { dayIndex: 4, classes: [lesson('08:30', '10:30')] }] };
Object.assign(page, {
    gameState: { notificationPreferences: prefs, courses: {} }, getActiveTimetableSchedule: () => timetable, isCoursePerpetualDitch: (id, type) => type === 'לימוד עצמי',
    parseTaskDueDateParts: text => ({ timeStr: text.split(' ')[1] || '' }), getUpcomingPriorityTasks: () => ({ tasks: [
        { id: 't1', courseCode: '114052', courseShortName: 'פיסיקה 2', title: 'גיליון 3', dueDate: '2026-12-31 23:59', dueDateIso: '2026-12-31', diffDays: 2 }, { id: 't2', courseCode: '114052', title: 'ללא תאריך', dueDateIso: '', diffDays: 999 }] })
});
const tuesday = new Date(2026, 11, 29, 9), collect = () => JSON.parse(JSON.stringify(page.PhoneReminders.collect(tuesday))), of = kind => collect().filter(i => i.kind === kind);
const first = of('class')[0];
assert.equal(first.title, 'פיסיקה 2 · אולמן 506'); assert.deepEqual([first.at, first.until], [new Date(2026, 11, 29, 10, 20).getTime(), new Date(2026, 11, 29, 10, 30).getTime()], '10 minutes before, and gone when it starts');
assert.equal(of('class')[1].title, 'פיסיקה 2', 'an unknown room is not shown'); assert(of('class').length > 8, 'weeks ahead, so the app need not be opened every day');
assert.equal(new Set(collect().map(i => i.id)).size, collect().length); assert(collect().every(i => ['day', 'class', 'task'].includes(i.kind)));
const homework = of('task'); assert.equal(homework.length, 1); assert.deepEqual([homework[0].at, homework[0].until], [new Date(2026, 11, 30, 18).getTime(), new Date(2026, 11, 31, 23, 59).getTime()]);
assert(homework[0].text.includes('חמישי, 31.12, עד 23:59')); assert(homework[0].buttons.length === 2 && homework[0].buttons[1].later);
let today = of('day')[0]; const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
assert.equal(today.title, 'היום: 2 שיעורים, 10:30 עד 15:30'); assert.equal(today.text, '10:30 פיסיקה 2 · אולמן 506\n14:30 פיסיקה 2'); assert.deepEqual([today.at, today.until], [at(29, 7, 30), at(29, 15, 30)]);
assert(of('day')[1].text.endsWith('להגשה היום: גיליון 3 · פיסיקה 2')); assert(!of('day').some(i => i.at < at(31, 0) && i.at > at(30, 0)), 'nothing on a day with nothing in it');
prefs.dailyBriefTime = '08:15'; assert.equal(of('day')[0].at, at(29, 8, 15)); prefs.dailyBriefWhen = 'before_class'; assert.deepEqual(of('day').slice(0, 2).map(i => i.at), [at(29, 8, 30), at(31, 6, 30)]);
page.gameState.courses.x = { name: 'חדו״א', status: 'active', tasks: [{ type: 'exam', dueDate: '2027-01-01' }] }; assert(of('day')[1].text.endsWith('מבחן בחדו״א מחר')); assert.equal(of('day').some(i => i.id.endsWith('2027-01-01')), false, 'no first class, no message');
prefs.dailyBriefWhen = 'time'; today = of('day').find(i => i.id.endsWith('2027-01-01')); assert.deepEqual([today.title, today.text], ['היום אין שיעורים', 'מבחן היום: חדו״א']); page.gameState.courses = {};
prefs.dailyBrief = false; assert.equal(of('day').length, 0);
prefs.taskButtons = false; assert.equal(of('task')[0].buttons.length, 0); prefs.taskDeadlines = false; assert.equal(of('task').length, 0); prefs.class10Min = false; assert.equal(of('class').length, 0);
prefs.class10Min = true; timetable.days[0].classes[0].type = 'לימוד עצמי'; assert.equal(of('class')[0].text.includes('14:30'), true, 'a class the student never goes to is left out'); page.gameState.isFinalsMode = true; assert.equal(collect().length, 0);
console.log('ok: the list of reminders');

// 2. The times, in the real Java file
if (spawnSync('javac', ['-version']).status !== 0) console.log('No Java compiler on this computer: ReminderTimes.java was not checked');
else {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-reminders-')), env = { ...process.env }; delete env.JAVA_TOOL_OPTIONS;
    fs.writeFileSync(path.join(out, 'Check.java'), `package com.technion.semestero;
import java.util.*;
public class Check {
    static void check(boolean ok, String what) { if (!ok) { System.out.println("FAILED " + what); System.exit(1); } }
    static long at(int day, int hour, int minute) { return new GregorianCalendar(2026, Calendar.DECEMBER, day, hour, minute).getTimeInMillis(); }
    public static void main(String[] a) {
        long far = at(31, 23, 59);
        check(ReminderTimes.later(at(29, 18, 5), far) == at(29, 20, 5), "two hours later");
        check(ReminderTimes.later(at(29, 21, 0), far) == at(30, 8, 0), "not at night");
        check(ReminderTimes.later(at(29, 3, 0), far) == at(29, 8, 0), "not before the morning");
        check(ReminderTimes.later(at(29, 23, 0), at(29, 23, 59)) < at(29, 23, 59), "before the due time");
        check(ReminderTimes.isDue(100000, 200000, 100000) && !ReminderTimes.isDue(100000, 200000, 90000) && !ReminderTimes.isDue(100000, 200000, 200000), "due until it is over");
        check(ReminderTimes.next(new long[] {9000, 5000, 1000}, 2000) == 5000 && ReminderTimes.next(new long[] {1000}, 2000) == 0, "the next alarm");
        System.out.println("ok: the times");
    }
}`);
    for (const [tool, args] of [['javac', ['-encoding', 'UTF-8', '-d', out, path.join(ROOT, 'android/app/src/main/java/com/technion/semestero/ReminderTimes.java'), path.join(out, 'Check.java')]], ['java', ['-cp', out, 'com.technion.semestero.Check']]]) {
        const result = spawnSync(tool, args, { encoding: 'utf8', env }); if (result.stdout) process.stdout.write(result.stdout); assert.equal(result.status, 0, result.stderr);
    }
    fs.rmSync(out, { recursive: true, force: true });
}

// 3. The app itself, with a phone that keeps the list and the answers like Reminders.java
const chrome = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p));
if (!chrome) { console.log('SKIPPED: Chrome not found'); process.exit(0); }
let browser, closeBrowser = async () => {}; const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sem-reminders-'));
const stop = async code => { closeBrowser(); await wait(1500); if (browser) browser.kill(); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} process.exit(code); };
const state = JSON.parse(read('tests/fixtures/sample_student_state.json'));
const phone = `var plan = null, savedKeys = [], tested = null, phoneMarks = JSON.parse(sessionStorage.getItem('phoneMarks') || '[]');
    window.SemesteroWidgetBridge = { remindersPlan: json => { plan = JSON.parse(json); }, remindersMarks: () => JSON.stringify(phoneMarks), remindersMarksSaved: ids => { savedKeys.push(...JSON.parse(ids)); }, remindersTest: json => { tested = JSON.parse(json); } };`;

(async () => {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml' };
    const server = http.createServer((q, s) => {
        const file = decodeURIComponent(q.url.split('?')[0]);
        if (file === '/blank') { s.writeHead(200, { 'content-type': 'text/html' }); return s.end('<title>blank</title>'); }
        fs.readFile(path.join(ROOT, file), (e, b) => { s.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); s.end(e ? '' : b); });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r)); const site = `http://127.0.0.1:${server.address().port}`, port = +process.env.TEST_PORT || 14600 + process.pid % 300;
    browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--no-first-run', ...(process.env.CHROME_ARGS || '').split(' ').filter(Boolean), 'about:blank'], { stdio: 'ignore' });
    let version; for (let i = 0; i < 60 && !version; i++) { await wait(300); try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch {} }
    const ws = new WebSocket(version.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r); let id = 0; const pending = {};
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) { pending[d.id](d.result || { failed: d.error }); delete pending[d.id]; } };
    const command = (method, params = {}, sessionId) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params, sessionId })); });
    closeBrowser = () => command('Browser.close');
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
    const soon = new Date(Date.now() + 86400000), due = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`;
    const course = Object.values(state.courses).find(c => c.status === 'active'); course.tasks = [...(course.tasks || []), { id: 'rem1', title: 'גיליון תזכורת אחד', type: 'hw', status: 'not_started', completed: false, xp: 10, dueDate: due }, { id: 'rem2', title: 'עבודה אחרת לגמרי', type: 'hw', status: 'not_started', completed: false, xp: 10, dueDate: due }];
    await ev(`sessionStorage.setItem('ast_auth_prompt_dismissed', 'true'); localStorage.setItem('ast_onboarding_shown', 'true'); localStorage.setItem('ast_whats_new_seen', '99'); localStorage.setItem('ast_user_state_guest', ${JSON.stringify(JSON.stringify(state))})`);
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.pathname === '/index.html') { ${phone} }` });
    const open = async () => {
        await send('Page.navigate', { url: site + '/index.html?' + Math.random() });
        await until('the app starts and sends its list', `location.pathname === '/index.html' && document.readyState === 'complete' && typeof gameState !== 'undefined' && !!gameState.courses && !!plan`);
    };
    const task = name => `Object.values(gameState.courses).flatMap(c => c.tasks || []).find(t => t.id === '${name}')`, listed = name => `plan.items.some(i => i.data && i.data.task === '${name}')`;

    // The answers were given while the app was closed: they are saved at the next start, with the time of the tap
    const tapped = Date.now() - 3600000, answer = (key, value, data, uid = 'guest') => ({ key, id: key, at: tapped, value, uid, data });
    const marks = [answer('a', 'done', { task: 'rem1', course: course.code }), answer('b', 'done', { task: 'gone', course: course.code }), answer('c', 'done', { task: 'rem2', course: course.code }, 'someone_else')];
    await ev(`sessionStorage.setItem('phoneMarks', ${JSON.stringify(JSON.stringify(marks))})`); await open();
    await until('the answers are saved', `savedKeys.length > 0`); assert.deepEqual(await ev('savedKeys'), ['a', 'b'], 'only the answers of this student');
    assert.deepEqual(await ev(`(t => [t.status, t.completed, t.statusUpdatedAt])(${task('rem1')})`), ['done', true, tapped]); assert.equal(await ev(`${task('rem2')}.status`), 'not_started');
    await until('the list follows', `!${listed('rem1')} && ${listed('rem2')}`);

    // The phone still holds them. They are not saved a second time, also when the student changed the mark in the app since.
    await ev(`(() => { toggleTaskStatusInState('${course.code}', 'rem1', 'not_started'); })()`); await wait(500);
    await open(); await wait(2500); assert.deepEqual(await ev('savedKeys'), []); assert.equal(await ev(`${task('rem1')}.status`), 'not_started');

    // Settings: each kind can be turned off, and the list follows
    await ev(`openSettingsGroup('alerts')`); await wait(500);
    const click = async box => { await ev(`document.getElementById('${box}').click()`); await wait(2200); };
    assert.deepEqual(await ev(`['class-10m', 'task-deadlines', 'task-buttons'].map(n => document.getElementById('pref-notif-' + n).checked)`), [true, true, true]);
    await ev(`document.getElementById('pref-notif-class-10m').scrollIntoView({ block: 'start', behavior: 'instant' })`); await wait(300); await picture('settings');
    assert.equal(await ev(`document.documentElement.scrollWidth <= innerWidth`), true);
    const buttons = `plan.items.find(i => i.data && i.data.task === 'rem2').buttons.length`; assert.equal(await ev(buttons), 2);
    await click('pref-notif-task-buttons'); assert.equal(await ev(buttons), 0);
    await ev(`document.getElementById('btn-test-10min-alert').click()`); assert.deepEqual(await ev('tested.map(i => i.id)'), ['test|class', 'test|task']);
    const when = value => ev(`(s => { s.value = '${value}'; s.dispatchEvent(new Event('change', { bubbles: true })); })(document.getElementById('pref-notif-daily-when'))`), hidden = name => ev(`document.getElementById('${name}').offsetParent === null`);
    assert.equal(await hidden('pref-notif-daily-time'), false); await when('before_class'); assert.equal(await hidden('pref-notif-daily-time'), true); await picture('settings_before_class');
    await when('time'); await ev(`(t => { t.value = '08:15'; t.dispatchEvent(new Event('change', { bubbles: true })); })(document.getElementById('pref-notif-daily-time'))`); await wait(2200);
    assert.deepEqual(await ev(`plan.items.filter(i => i.kind === 'day').map(i => new Date(i.at).toTimeString().slice(0, 5)).filter(t => t !== '08:15')`), []); assert(await ev(`plan.items.some(i => i.kind === 'day')`));
    await ev(`document.getElementById('btn-test-730-briefing').click()`); assert.deepEqual(await ev('tested.map(i => i.id)'), ['test|day']);
    await click('pref-notif-daily-brief'); assert.equal(await ev(`plan.items.some(i => i.kind === 'day')`), false); assert.equal(await hidden('daily-when-row'), true);
    await click('pref-notif-task-deadlines'); assert.equal(await ev(listed('rem2')), false);
    await open(); assert.deepEqual(await ev(`(p => [p.dailyBrief, p.dailyBriefTime, p.taskButtons, p.taskDeadlines])(gameState.notificationPreferences)`), [false, '08:15', false, false]);
    console.log('Phone reminder tests passed'); await stop(0);
})().catch(e => { console.error('✗', e.stack); stop(1); });
