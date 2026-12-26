// Changes made on a device while the cloud is unavailable must reach the cloud when it returns, whatever the order of events.
const assert = require('assert'); const vm = require('vm'); const { createCloudDb } = require('./helpers/cloud_db'); const { device } = require('./helpers/device');
const wait = ms => new Promise(r => setTimeout(r, ms)); const copy = v => JSON.parse(JSON.stringify(v));
const start = { credits: 7, gpa: 80, lastModified: 1000, currentActiveSemester: 3, courses: { 104031: { status: 'active', tasks: [{ id: 'hw', title: 'hw', completed: false }] }, 104032: { status: 'active', tasks: [] } }, customCalendarEvents: [], attendance: { records: {}, updatedAt: 1 }, examPrep: { updatedAt: 1 }, userSettings: { theme: 'dark', size: 1 }, pastExamsBank: {}, miluimDays: {}, degreePlan: [{ id: 1, courses: ['104031'] }], degreePlanUpdatedAt: 1, courseGradeSimulators: {} };
// field: [change, check]
const changes = {
    grade: [s => Object.assign(s.courses['104031'], { grade: 91, status: 'mastered' }), s => s.courses['104031'].grade === 91 && s.courses['104031'].status === 'mastered'],
    task: [s => s.courses['104031'].tasks.push({ id: 'new', title: 'new', completed: false }), s => s.courses['104031'].tasks.some(t => t.id === 'new')],
    event: [s => s.customCalendarEvents.push({ id: 'ev', title: 'ev', date: '2027-01-02', updatedAt: Date.now() }), s => s.customCalendarEvents.some(e => e.id === 'ev')],
    notes: [s => { s.studyTracking = { progress: {}, notes: { p: 'note' }, bookmarks: [], updatedAt: Date.now() }; }, s => s.studyTracking.notes.p === 'note'],
    attendance: [s => { s.attendance = { records: { mon: 1 }, updatedAt: Date.now() }; }, s => s.attendance.records.mon === 1], examPrep: [s => { s.examPrep = { ready: 1, updatedAt: Date.now() }; }, s => s.examPrep.ready === 1],
    plan: [s => { s.degreePlan = [{ id: 1, courses: ['104031', '104032'] }]; s.degreePlanUpdatedAt = Date.now(); }, s => s.degreePlan[0].courses.length === 2], settings: [s => { s.userSettings.theme = 'light'; }, s => s.userSettings.theme === 'light'],
    semester: [s => { s.currentActiveSemester = 4; }, s => s.currentActiveSemester === 4], exams: [s => { s.pastExamsBank.e = 1; }, s => s.pastExamsBank.e === 1], reserve: [s => { s.miluimDays['2027-01-03'] = true; }, s => s.miluimDays['2027-01-03'] === true],
    simulator: [s => { s.courseGradeSimulators['104031'] = { hw: 90 }; }, s => s.courseGradeSimulators['104031'].hw === 90]
};
const changeAll = s => Object.values(changes).forEach(([change]) => change(s));
const missing = s => Object.keys(changes).filter(k => { try { return !changes[k][1](s); } catch (e) { return true; } });

(async () => {
    const names = ['undo', 'open', 'restart', 'oldver', 'order', 'both', 'quiet', 'restore', 'remote', 'date'];
    const cloud = await createCloudDb({ students: names.map(n => ({ id: 'st_' + n, name: 'S ' + n, email: n + '@x.com', password: 'pass-' + n, state: copy(start) })) }); await cloud.close();
    const row = async n => (await cloud.db.query('select state_json, updated_at from public.user_states where user_id=$1', ['st_' + n])).rows[0];
    const login = async n => { const d = device(cloud); assert.equal(await d.A.loginWithPassword(n + '@x.com', 'pass-' + n), true); return d; };
    const restart = (d, change = () => {}) => { const stored = Object.fromEntries(d.mem); change(stored); const n = device(cloud, stored); n.win.gameState = n.A.loadActiveUserState(); return n; };
    const other = s => { s.courses['104032'].grade = 77; s.courses['104032'].status = 'mastered'; };
    // Waits for the background upload instead of guessing how long it takes on a busy computer
    const arrives = async (n, extra = () => true) => { let s; for (let i = 0; i < 60; i++) { s = (await row(n)).state_json; if (!missing(s).length && extra(s)) return; await wait(200); } assert.fail('Never reached the cloud: ' + missing(s)); };
    const settled = async n => { let last = 0, since = Date.now(); while (Date.now() - since < 3000) { const t = (await row(n)).updated_at.getTime(); if (t !== last) { last = t; since = Date.now(); } await wait(150); } return last; };
    const tests = {
        async 'a restored Moodle task survives when the deletion already reached the cloud'() {
            const t = { id: 'm1', title: 'גיליון 1', source: 'moodle', moodleUid: '9@m', moodleEventId: '9', completed: false }, there = s => s.courses['104032'].tasks.some(x => x.id === 'm1');
            const a = await login('undo'), b = await login('undo'); await a.edit(s => s.courses['104032'].tasks.push(t)); await b.A.pullLatestStateFromCloud(false); assert(there(b.win.gameState));
            await a.edit(s => { s.courses['104032'].tasks = []; const at = Date.now(); s.deletedTaskIds = ['m1', '9', '9@m']; s.deletedTaskTimestamps = { m1: at, 9: at, '9@m': at }; s.dismissedTaskRegistry = { 'task_id:m1': { dismissedAt: at }, 'moodle_event:9': { dismissedAt: at }, 'moodle_uid:9@m': { dismissedAt: at } }; });
            await b.A.pullLatestStateFromCloud(false); assert(!there(b.win.gameState), 'the deletion did not arrive'); await wait(20);
            await a.edit(s => { s.courses['104032'].tasks = [t]; const at = Date.now(); s.deletedTaskIds = []; s.deletedTaskTimestamps = {}; s.dismissedTaskRegistry = {}; s.revivedTaskTimestamps = { m1: at, 9: at, '9@m': at }; });
            await a.A.pullLatestStateFromCloud(false); assert(there(a.win.gameState), 'gone on the same device'); assert(there((await row('undo')).state_json), 'gone in the cloud'); await b.A.pullLatestStateFromCloud(false); assert(there(b.win.gameState), 'gone on the other device');
        },
        async 'app left open: waiting changes upload by themselves'() {
            const d = await login('open'); assert.equal(d.A.getSyncStatus().state, 'synced'); d.net.status = 402; await d.edit(changeAll); const s = d.A.getSyncStatus(); assert.equal(s.state, 'down'); assert.equal(s.waiting, true); assert.equal(d.A.isLoggedIn(), true); assert(d.A.getCloudToken());
            assert.equal(d.messages.filter(m => /לא זמין כרגע/.test(m)).length, 1, 'one notice'); await d.A.syncNow(); assert(!/סונכרנו/.test(d.messages.at(-1)));
            d.net.status = 0; await d.A.pullLatestStateFromCloud(false); await arrives('open'); await settled('open'); assert.equal(d.A.getSyncStatus().state, 'synced');
        },
        async 'the notice says when the sync returns, until that day has passed'() {
            const d = await login('date'); d.net.status = 402;
            const noticeOn = async (...day) => { const at = new Date(...day).getTime(); vm.runInContext('Date', d.win).now = () => at; d.mem.delete('ast_outage_notice_at'); d.messages.length = 0; await d.A.pullLatestStateFromCloud(false); return d.messages.filter(m => /לא זמין כרגע/.test(m)).join(); };
            const rest = '. אפשר להמשיך כרגיל: השינויים נשמרים במכשיר הזה ויעלו כשהענן יחזור. עד אז, אל תתנתק ואל תמחק את נתוני הדפדפן.';
            for (const day of [[2026, 11, 26, 12], [2027, 0, 14, 23, 59]]) assert.equal(await noticeOn(...day), 'הענן של Semestero לא זמין כרגע, והסנכרון צפוי לחזור ב-14.1' + rest);
            assert.equal(await noticeOn(2027, 0, 15), 'הענן של Semestero לא זמין כרגע' + rest);
        },
        async 'app restarted after the cloud returns'() { const d = await login('restart'); d.net.status = 402; await d.edit(changeAll); const n = restart(d); await arrives('restart'); assert.deepEqual(missing(n.win.gameState), []); },
        async 'changes made on a version without fingerprints are kept too'() { const d = await login('oldver'); d.net.status = 402; await d.edit(changeAll); const n = restart(d, m => Object.keys(m).filter(k => k.startsWith('ast_sync_base')).forEach(k => delete m[k])); await arrives('oldver'); assert.deepEqual(missing(n.win.gameState), []); },
        async 'two devices: the other one syncs first'() {
            const a = await login('order'), b = await login('order'); a.net.status = b.net.status = 402; await a.edit(changeAll); await wait(20); await b.edit(other); b.net.status = 0; await b.A.syncToCloud(); const n = restart(a); await arrives('order', s => s.courses['104032'].grade === 77); await settled('order');
            await b.A.pullLatestStateFromCloud(false); assert.deepEqual(missing(b.win.gameState), []); assert.equal(n.win.gameState.courses['104032'].grade, 77);
        },
        async 'the same field changed on both devices keeps both entries'() {
            const a = await login('both'), b = await login('both'); a.net.status = b.net.status = 402; await a.edit(s => { s.pastExamsBank.a = 1; s.userSettings.theme = 'old'; }); await wait(20); await b.edit(s => { s.pastExamsBank.b = 1; s.userSettings.theme = 'newer'; });
            b.net.status = 0; await b.A.syncToCloud(); a.net.status = 0; await a.A.pullLatestStateFromCloud(false); await settled('both'); const s = (await row('both')).state_json; assert.deepEqual(s.pastExamsBank, { a: 1, b: 1 }); assert.equal(s.userSettings.theme, 'newer');
        },
        async 'nothing is uploaded when nothing changed'() {
            const d = restart(await login('quiet')); await settled('quiet'); // the first restart may add missing empty fields, once
            const before = (await row('quiet')).updated_at.getTime(); d.net.status = 402; await d.A.pullLatestStateFromCloud(false); d.net.status = 0;
            const n = restart(d); await wait(1700); for (let i = 0; i < 4; i++) { await n.A.pullLatestStateFromCloud(false); await d.A.pullLatestStateFromCloud(false); } await settled('quiet');
            assert.equal((await row('quiet')).updated_at.getTime(), before); assert.equal(n.count('sem_save'), 0);
        },
        async 'a change on another device still arrives'() { const a = await login('remote'), b = await login('remote'); await b.edit(changeAll); await a.A.pullLatestStateFromCloud(false); assert.deepEqual(missing(a.win.gameState), []); await a.edit(other); const s = (await row('remote')).state_json; assert.deepEqual(missing(s), []); assert.equal(s.courses['104032'].grade, 77); },
        async '"restore from cloud" still takes the cloud settings'() { const d = await login('restore'); d.net.status = 402; await d.edit(s => { s.userSettings.theme = 'broken'; }); d.net.status = 0; await d.A.pullLatestStateFromCloud(true, { cloudWins: true }); assert.equal(d.win.gameState.userSettings.theme, 'dark'); }
    };
    const results = await Promise.allSettled(Object.values(tests).map(t => t())); let failed = 0;
    Object.keys(tests).forEach((name, i) => { const r = results[i]; if (r.status === 'fulfilled') console.log('✓', name); else { failed++; console.error('✗', name, '\n  ', String(r.reason && r.reason.message).slice(0, 600)); } });
    if (!failed) console.log('Cloud outage tests passed'); process.exit(failed ? 1 : 0);
})().catch(e => { console.error('✗', e); process.exit(1); });
