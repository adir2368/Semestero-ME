// A midterm's official name is "בוחן מועד א". It must never be mixed up with the final exam, "מועד א", and rows that older versions mixed up are separated again.
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const store = { getItem: () => null, setItem() {}, removeItem() {}, key: () => null, length: 0 };
const el = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {}, appendChild() {}, setAttribute() {}, querySelector: () => null, querySelectorAll: () => [] });
const win = { localStorage: store, sessionStorage: store, location: { search: '', protocol: 'https:', href: '', hostname: 'localhost' }, navigator: { onLine: true, userAgent: '' }, addEventListener() {}, setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
    document: { readyState: 'loading', addEventListener() {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], createElement: el, body: el(), documentElement: el() }, console: { log() {}, warn() {}, error: console.error }, crypto: globalThis.crypto };
win.window = win.globalThis = win; vm.createContext(win);
for (const f of ['utils.js', 'auth_sync.js', 'moodle_sync.js', 'sap_sync_engine.js']) vm.runInContext(read(f), win, { filename: f });
// The copy of the CheeseFork exam dates into the tasks, cut out of app.js
const app = read('app.js'), from = app.indexOf('function syncCheeseforkExamDates('), to = app.indexOf('/* =====', from);
vm.runInContext(`const CHEESEFORK_EXAM_DATES = { '034035': { moedA: '2027-02-07', moedB: '2027-03-05' } }, isCurrentOrUpcomingDate = d => !!d, parseDateToIso = d => d, saveState = () => {}; ${app.slice(from, to)}; window.fromCheeseFork = syncCheeseforkExamDates;`, win);

const FINAL = '2027-02-07', MID = '2026-12-16', row = (id, title, type, dueDate, extra) => ({ id, title, type, dueDate, xp: 150, completed: false, status: 'not_started', ...extra });
const done = at => ({ completed: true, status: 'done', ...(at ? { statusUpdatedAt: at, completedAt: at } : {}) });
const load = (tasks, extra) => { win.gameState = { courses: { '034035': { code: '034035', name: 'תרמודינמיקה 1', status: 'active', semester: 3, credits: 4, tasks, ...extra } } }; return win.gameState.courses['034035']; };
const catalog = win.SapSyncEngine.buildCatalogMapFromArray([{ general: { 'מספר מקצוע': '00340035', 'שם מקצוע': 'תרמודינמיקה 1', 'נקודות': '4', 'מועד א': '07-02-2027 09:00 - 12:00', 'מועד ב': '05-03-2027 09:00 - 12:00', 'בוחן מועד א': '16-12-2026 12:30 - 14:30' }, schedule: [] }]);
const sap = () => win.SapSyncEngine.reconcileStateWithSap(win.gameState, catalog, {}), tidy = c => win.MoodleSync.deduplicateCourseTasks(c, win.gameState);
const rounds = c => { for (let i = 0; i < 3; i++) { tidy(c); sap(); win.fromCheeseFork(true); tidy(c); } };
const list = c => JSON.stringify(c.tasks.map(t => [t.title, String(t.dueDate).slice(0, 10), !!t.completed]).sort((a, b) => a[1] < b[1] ? -1 : 1));
const expected = (midterm, midDone) => JSON.stringify([[midterm, MID, midDone], ['מועד א', FINAL, false], ["מועד ב'", '2027-03-05', false]]);
let failed = 0; const step = (what, fn) => { try { fn(); console.log('✓', what); } catch (e) { failed++; console.error('✗', what, '\n   ', String(e.message).slice(0, 700)); } };

step('a new student gets the midterm and both finals, and they stay apart', () => { const c = load([]); rounds(c); assert.equal(list(c), expected('בוחן מועד א', false)); });
step('a midterm that is saved as an exam keeps its own date', () => { const c = load([row('034035_midterm', 'בוחן אמצע מגן (20%)', 'exam', MID, done(5))]); rounds(c); assert.equal(list(c), expected('בוחן אמצע מגן (20%)', true)); });
step('a finished midterm does not finish the final', () => {
    const c = load([]); rounds(c); const mid = c.tasks.find(t => t.title === 'בוחן מועד א'), final = c.tasks.find(t => t.title === 'מועד א');
    Object.assign(mid, done(7)); win.MoodleSync.markTaskCompletedInRegistry('034035', mid);
    assert.equal(win.MoodleSync.isTaskCompletedInRegistry('034035', final), false); assert.equal(win.MoodleSync.isTaskCompletedInRegistry('034035', { ...mid, completed: false, status: 'not_started' }), true);
    win.gameState.completedTaskRegistry = { 'canonical:034035:exam_a': { title: 'בוחן מועד א' } }; assert.equal(win.MoodleSync.isTaskCompletedInRegistry('034035', final), false, 'mark made by an older version');
    win.gameState.completedTaskRegistry = { 'canonical:034035:exam_a': { title: "מועד א'" } }; assert.equal(win.MoodleSync.isTaskCompletedInRegistry('034035', final), true, 'a real mark still counts');
});

const broken = () => [row('034035_midterm', 'בוחן אמצע מגן (20%)', 'exam', FINAL, done(1000)), row('task-034035-exam-a', 'בוחן מועד א', 'exam', MID, { ...done(2000), sourceTier: 1, sapOfficialDueDate: MID, notes: 'פרקים 1-5', grade: 81, gradeUpdatedAt: 2000 }), row('task-034035-exam-b', "מועד ב'", 'exam', '2027-03-05', { sourceTier: 1 })];
step('the two swapped rows of an older version become one midterm, and the final is back', () => {
    const c = load(broken(), { moedA: FINAL }); tidy(c); assert.equal(list(c), expected('בוחן אמצע מגן (20%)', true));
    const mid = c.tasks.find(t => t.dueDate === MID); assert.equal(mid.notes, 'פרקים 1-5'); assert.equal(mid.grade, 81); rounds(c); assert.equal(list(c), expected('בוחן אמצע מגן (20%)', true));
});
step('a mixed row that shows the date of the final becomes the midterm again', () => { const c = load([row('task-034035-exam-a', 'בוחן מועד א', 'exam', FINAL, done())], { moedA: FINAL }); rounds(c); assert.equal(list(c), expected('בוחן מועד א', true)); });
step('type and name that the student changed on the mixed row stay on the midterm', () => {
    const c = load([row('task-034035-exam-a', 'בוחן מועד א שלי', 'quiz', MID, { typeUserOverridden: true })], { moedA: FINAL });
    win.gameState.userTaskOverrides = { 'task-034035-exam-a': { type: 'quiz', typeUpdatedAt: 50, title: 'בוחן מועד א שלי', titleUpdatedAt: 60, updatedAt: 60 } }; rounds(c);
    assert.equal(list(c), expected('בוחן מועד א שלי', false)); const o = win.gameState.userTaskOverrides; assert.equal(o['task-034035-midterm-a'].type, 'quiz'); assert.equal(o['task-034035-exam-a'].title, 'מועד א');
});
step('the old copy in the cloud does not bring the mix-up back', () => {
    for (const cloudFirst of [false, true]) {
        const c = load(broken(), { moedA: FINAL }); win.MoodleSync.markTaskCompletedInRegistry('034035', c.tasks[1]); const marks = JSON.parse(JSON.stringify(win.gameState.completedTaskRegistry)); tidy(c);
        const old = { '034035': { ...c, tasks: broken() } }, now = { '034035': JSON.parse(JSON.stringify(c)) };
        const merged = win.AuthSync.mergeCoursesPreservingTaskCompletion(cloudFirst ? old : now, cloudFirst ? now : old, marks, {}, [], {}, {})['034035'];
        win.gameState.courses['034035'] = merged; rounds(merged); assert.equal(list(merged), expected('בוחן אמצע מגן (20%)', true), 'cloud first: ' + cloudFirst);
    }
});
step('a final that the student finished and a normal course are left alone', () => {
    const c = load([row('task-034035-exam-a', 'מועד א', 'exam', FINAL, done(9)), row('m', 'בוחן אמצע', 'midterm', '2026-12-20', { source: 'manual' })], { moedA: FINAL }); const before = JSON.stringify(c.tasks); tidy(c); assert.equal(JSON.stringify(c.tasks), before);
});
step('correct saved data stays exactly as it was: dates, grades, marks, notes and names', () => {
    const official = { sourceTier: 1, manualDateLocked: false }, good = [
        [row('task-034035-midterm-a', 'בוחן מועד א', 'midterm', MID, { ...done(5), ...official, grade: 81, gradeUpdatedAt: 5, notes: 'א' }), row('task-034035-exam-a', 'מועד א', 'exam', FINAL, { ...official, notes: 'ב' }), row('task-034035-exam-b', "מועד ב'", 'exam', '2027-03-05', official)],
        [row('034035_midterm', 'בוחן אמצע מגן (20%)', 'exam', MID, { ...done(5), grade: 81 }), row('034035_ex', "תרמודינמיקה 1 - מועד א'", 'exam', FINAL, { ...done(6), grade: 90 }), row('034035_ex_b', "תרמודינמיקה 1 - מועד ב'", 'exam', '2027-03-05')],
        [row('task-034035-midterm-a', 'בוחן מועד א', 'midterm', MID, official), row('task-034035-exam-a', 'מבחן מועד א (בלי בוחן)', 'exam', FINAL, official), row('mine', 'בוחן בית', 'quiz', FINAL, { source: 'manual' })],
        [row('task-034035-midterm-a', 'בוחן מועד א', 'midterm', MID, official), row('mine', 'בוחן אמצע שלי', 'midterm', FINAL, { source: 'manual', manualDateLocked: true }), row('task-034035-exam-a', 'מועד א', 'exam', '2027-02-09', { ...official, manualDateLocked: true })]
    ];
    good.forEach((tasks, n) => {
        const c = load(tasks, { moedA: FINAL, moedB: '2027-03-05' }), before = JSON.stringify(c.tasks), seen = () => JSON.stringify(c.tasks.map(t => [t.id, t.title, t.type, t.dueDate, t.completed, t.status, t.grade, t.notes]));
        const known = seen(); tidy(c); tidy(c); assert.equal(JSON.stringify(c.tasks), before, 'case ' + n); sap(); tidy(c); const now = JSON.parse(seen()); JSON.parse(known).forEach(r => assert.deepEqual(now.find(x => x[0] === r[0]), r, 'after the official check, case ' + n));
    });
});
console.log(failed ? `${failed} exam checks failed` : 'Midterm and final tests passed'); process.exit(failed ? 1 : 0);
