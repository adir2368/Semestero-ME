// Runs the real auth_sync.js on simulated devices against a local copy of the database, with public access already closed.
const assert = require('assert');
const { createCloudDb, OWNER_PASSWORD } = require('./helpers/cloud_db');
const { device } = require('./helpers/device');
const wait = ms => new Promise(r => setTimeout(r, ms));

(async () => {
    const ok = async (name, fn) => { await fn(); console.log('✓', name); };
    const cloud = await createCloudDb({ students: [
        { id: 'student_a', name: 'Noa', email: 'noa@example.com', password: 'abcd', state: { credits: 7, lastModified: 1000, zeta: 1, courses: { 234128: { status: 'completed', grade: 91 }, 104031: { status: 'active', tasks: [] } }, alpha: { y: 1, x: 2 }, deletedTaskIds: ['t2', 't1'] } },
        { id: 'student_b', name: 'Dan', email: 'dan@example.com', password: 'dan-pass', state: { credits: 1, courses: { 104031: { status: 'active' } } } }] });
    await cloud.close();
    const row = async id => (await cloud.db.query('select * from public.user_states where user_id=$1', [id])).rows[0];
    const one = device(cloud); const two = device(cloud);

    await ok('wrong password is refused and nothing is stored', async () => {
        assert.equal(await one.A.loginWithPassword('noa@example.com', 'nope'), false); assert.equal(one.A.isLoggedIn(), false); assert.equal(one.A.getCloudToken(), '');
    });
    await ok('existing student logs in with the old password on two devices', async () => {
        for (const d of [one, two]) { assert.equal(await d.A.loginWithPassword('Noa@example.com', 'abcd'), true); assert.equal(d.win.gameState.courses['234128'].grade, 91); assert.match(d.A.getCloudToken(), /^[0-9a-f]{64}$/); }
        assert(!/account_password/.test([...one.mem.values()].join()));
    });
    await ok('a grade entered on one device reaches the other', async () => {
        await one.edit(s => { s.courses['104031'].grade = 88; s.courses['104031'].status = 'completed'; s.courses['104031'].lastModified = Date.now(); });
        assert.equal((await row('student_a')).state_json.courses['104031'].grade, 88); await two.A.pullLatestStateFromCloud(false); assert.equal(two.win.gameState.courses['104031'].grade, 88);
    });
    await ok('identical data is never uploaded again (the old sync loop)', async () => {
        await wait(1500); const before = (await row('student_a')).updated_at.getTime(); const saves = one.count('sem_save') + two.count('sem_save');
        for (let i = 0; i < 6; i++) for (const d of [one, two]) { await d.A.pullLatestStateFromCloud(false); await d.A.syncToCloud({ ...d.win.gameState, lastModified: Date.now() }); }
        await wait(2600); assert.equal((await row('student_a')).updated_at.getTime(), before); assert(one.count('sem_save') + two.count('sem_save') - saves <= 2, 'extra uploads');
    });
    await ok('two devices saving at once keep both changes', async () => {
        const tag = (id, t) => s => { s.courses['104031'].tasks = [...(s.courses['104031'].tasks || []), { id, title: t, completed: false, lastModified: Date.now() }]; };
        await Promise.all([one.edit(tag('from_one', 'one')), two.edit(tag('from_two', 'two'))]); await wait(3200); await one.A.pullLatestStateFromCloud(false); await wait(1500);
        const ids = (await row('student_a')).state_json.courses['104031'].tasks.map(t => t.id).sort(); assert.deepEqual(ids, ['from_one', 'from_two']);
    });
    await ok('someone signed in before the update keeps their data, is asked to log in, and their offline work is merged', async () => {
        const old = device(cloud); await old.A.loginWithPassword('dan', 'dan-pass'); await old.edit(s => { s.credits = 2; });
        const stored = Object.fromEntries(old.mem); delete stored.ast_cloud_session_v1; const upd = device(cloud, stored); upd.win.gameState = upd.A.loadActiveUserState(); await wait(1700);
        assert.equal(upd.A.isLoggedIn(), true); assert.equal(upd.messages.length, 1); assert.equal(upd.calls.length, 0);
        await upd.edit(s => { s.courses['104031'].grade = 77; s.courses['104031'].lastModified = Date.now(); }); assert.equal(upd.calls.length, 0);
        assert.equal(await upd.A.loginWithPassword('dan', 'dan-pass'), true); assert.equal(upd.win.gameState.courses['104031'].grade, 77); await wait(1800); assert.equal((await row('student_b')).state_json.courses['104031'].grade, 77);
    });
    await ok('without internet: login works on a known device, and sign-up is not faked', async () => {
        one.A.logout(true); await wait(100); one.net.online = false; assert.equal(await one.A.loginWithPassword('noa', 'wrong'), false); assert.equal(await one.A.loginWithPassword('noa', 'abcd'), true); assert.equal(one.win.gameState.courses['104031'].grade, 88);
        const x = device(cloud); x.net.online = false; assert.equal(await x.A.registerStudent({ name: 'X', email: 'x@example.com', password: 'long-enough' }), false); assert.equal(x.A.isLoggedIn(), false); one.net.online = true;
    });
    await ok('sign-up, password change on another device, and account deletion', async () => {
        const n = device(cloud), m = device(cloud); assert.equal(await n.A.registerStudent({ name: 'New', email: 'noa@example.com', password: 'long-enough' }), false); assert.equal(await n.A.registerStudent({ name: 'New', email: 'new@example.com', password: 'short' }), false);
        assert.equal(await n.A.registerStudent({ name: 'New', email: 'new@example.com', password: 'long-enough', startingSemester: 2 }), true); assert.equal(await m.A.loginWithPassword('new@example.com', 'long-enough'), true);
        assert.equal(await n.A.updateUserProfile({ name: 'New Name', email: 'new@example.com', semester: 2, password: 'even-longer-pass' }), true); await m.A.pullLatestStateFromCloud(true); assert.equal(m.A.getCloudToken(), '', 'other device must be signed out of the cloud');
        const uid = n.A.getActiveUser().id; assert.equal((await row(uid)).user_name, 'New Name'); assert.equal(await m.A.loginWithPassword('new@example.com', 'even-longer-pass'), true);
        n.net.online = false; await n.A.deleteAccount(true); assert(await row(uid)); assert.equal(n.A.isLoggedIn(), true); n.net.online = true; await n.A.deleteAccount(true); assert.equal(await row(uid), undefined); assert.equal(n.A.isLoggedIn(), false);
    });
    await ok('owner logs in through the server; a faked local owner session gets no data', async () => {
        const o = device(cloud); assert.equal(await o.A.loginWithPassword('אדיר משה', 'guess'), false); assert.equal(await o.A.loginWithPassword('adir_moshe', OWNER_PASSWORD), true); assert.equal(o.A.isAdirActive(), true); assert.equal(o.win.gameState.courses['104041'].grade, 90);
        const stored = Object.fromEntries(o.mem); delete stored.ast_cloud_session_v1; Object.keys(stored).filter(k => /save|state/i.test(k)).forEach(k => delete stored[k]); const f = device(cloud, stored); assert.equal(await f.A.pullLatestStateFromCloud(true), null); assert.equal(f.calls.length, 0);
    });
    console.log('Server login app tests passed'); process.exit(0);
})().catch(e => { console.error('✗', e); process.exit(1); });
