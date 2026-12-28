// Checks who can send, follow and handle bug reports in the database.
const assert = require('assert'); const { createCloudDb, OWNER_PASSWORD } = require('./helpers/cloud_db');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
(async () => {
    const c = await createCloudDb({ students: [{ id: 'student_a', name: 'נועה', email: 'noa@example.com', password: 'abcd', state: {} }] });
    await c.close(); await c.upgrade(); await c.addReports(); await c.addReports(); // running it twice must be harmless
    const call = (fn, args) => c.rpc(fn, args).then(r => { assert.equal(r.error, null); return r.data; });
    const ok = async (name, fn) => { await fn(); console.log('✓', name); };
    const a = await call('sem_login', { p_ident: 'student_a', p_password: 'abcd' }), own = await call('sem_login', { p_ident: 'adir_moshe', p_password: OWNER_PASSWORD });
    const report = (n, args = {}) => call('sem_report_bug', { p_token: null, p_id: id(n), p_area: 'tasks', p_text: 'the save button does nothing', p_details: { version: '3.5.10' }, ...args });
    const all = () => call('sem_admin_reports', { p_token: own.token }).then(r => r.reports);

    await ok('guests and students can report, and only a student with a session is named', async () => {
        assert.equal((await report(1)).ok, true); assert.equal((await report(2, { p_token: a.token })).ok, true); assert.equal((await report(3, { p_token: 'f'.repeat(64) })).ok, true);
        assert.deepEqual((await all()).map(r => [r.id, r.user_name]).sort(), [[id(1), null], [id(2), 'נועה'], [id(3), null]]);
    });
    await ok('sending the same report again does not duplicate or change it', async () => {
        assert.equal((await report(1, { p_text: 'something else' })).ok, true); const list = await all(); assert.equal(list.length, 3); assert.equal(list.find(r => r.id === id(1)).body, 'the save button does nothing');
    });
    await ok('empty, oversized and malformed reports are refused', async () => {
        for (const bad of [{ p_text: '  hi ' }, { p_text: 'x'.repeat(4001) }, { p_area: '<b>' }, { p_area: null }, { p_kind: 'praise' }, { p_kind: null }, { p_id: null }, { p_details: [] }, { p_details: { x: 'y'.repeat(8000) } }]) assert.equal((await report(9, bad)).error, 'invalid', JSON.stringify(bad).slice(0, 60));
    });
    await ok('the owner sees which one is a bug and which one is a missing improvement', async () => {
        assert.equal((await report(5, { p_kind: 'idea' })).ok, true); const list = await all(); assert.equal(list.find(r => r.id === id(5)).kind, 'idea'); assert.equal(list.find(r => r.id === id(1)).kind, 'bug');
        assert.equal((await call('sem_admin_update_report', { p_token: own.token, p_id: id(5), p_status: 'deleted' })).ok, true);
    });
    await ok('nobody but the owner reads or changes reports', async () => {
        for (const t of [null, 'x', a.token]) { assert.equal((await call('sem_admin_reports', { p_token: t })).error, 'forbidden'); assert.equal((await call('sem_admin_update_report', { p_token: t, p_id: id(1), p_status: 'closed' })).error, 'forbidden'); }
        await assert.rejects(c.asPublic('select * from private.bug_reports'), /permission denied/);
    });
    await ok('the sender follows the status, without getting any text back', async () => {
        const set = (n, s, v) => call('sem_admin_update_report', { p_token: own.token, p_id: id(n), p_status: s, p_fixed_in: v || '' });
        assert.equal((await set(1, 'fixed', '3.5.11')).ok, true); assert.equal((await set(2, 'working')).ok, true); assert.equal((await set(2, 'bogus')).error, 'invalid'); assert.equal((await set(2, 'fixed', '<b>')).error, 'invalid'); assert.equal((await set(77, 'closed')).error, 'missing');
        const s = await call('sem_report_status', { p_ids: [id(1), id(2), id(77)] });
        assert.deepEqual(s.reports.sort((x, y) => x.id.localeCompare(y.id)), [{ id: id(1), status: 'fixed', fixed_in: '3.5.11' }, { id: id(2), status: 'working', fixed_in: '' }]);
        assert.equal((await set(1, 'deleted')).ok, true); assert.equal((await all()).length, 2);
    });
    await ok('handled reports are deleted after a year, open ones stay', async () => {
        await report(20); await call('sem_admin_update_report', { p_token: own.token, p_id: id(20), p_status: 'closed' }); await c.db.exec("update private.bug_reports set updated_at = now() - interval '13 months'");
        await report(21); const ids = (await all()).map(r => r.id); assert(!ids.includes(id(20))); assert(ids.includes(id(2)));
    });
    await ok('deleting an account deletes its reports', async () => {
        assert.equal((await call('sem_delete_account', { p_token: a.token })).ok, true); const ids = (await all()).map(r => r.id); assert(!ids.includes(id(2))); assert(ids.includes(id(3)));
        assert.equal((await call('sem_delete_account', { p_token: own.token })).error, 'forbidden');
    });
    await ok('one address cannot flood the inbox', async () => {
        await c.db.exec('delete from private.throttle'); for (let i = 100; i < 130; i++) assert.equal((await report(i)).ok, true); assert.equal((await report(130)).error, 'throttled');
    });
    console.log('Bug report database tests passed'); process.exit(0);
})().catch(e => { console.error('✗', e); process.exit(1); });
