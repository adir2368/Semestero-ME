// Checks who can send, follow and handle bug reports in the database.
const assert = require('assert'); const { createCloudDb, OWNER_PASSWORD } = require('./helpers/cloud_db');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const PIC = 'data:image/jpeg;base64,/9j/4AAQ==';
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
        for (const bad of [{ p_text: '  hi ' }, { p_text: 'x'.repeat(4001) }, { p_area: '<b>' }, { p_area: null }, { p_kind: 'praise' }, { p_place: 'x'.repeat(401) }, { p_pictures: {} }, { p_pictures: [null] }, { p_pictures: ['https://x.test/a.jpg'] }, { p_pictures: ['data:image/svg+xml;base64,AAAA'] }, { p_pictures: ['data:image/jpeg;base64,"onerror='] }, { p_pictures: Array(4).fill(PIC) }, { p_pictures: [PIC + 'A'.repeat(500000)] }, { p_kind: null }, { p_id: null }, { p_details: [] }, { p_details: { x: 'y'.repeat(8000) } }]) assert.equal((await report(9, bad)).error, 'invalid', JSON.stringify(bad).slice(0, 60));
    });
    await ok('the owner sees which one is a bug and which one is a missing improvement', async () => {
        assert.equal((await report(5, { p_kind: 'idea' })).ok, true); const list = await all(); assert.equal(list.find(r => r.id === id(5)).kind, 'idea'); assert.equal(list.find(r => r.id === id(1)).kind, 'bug');
        assert.equal((await call('sem_admin_update_report', { p_token: own.token, p_id: id(5), p_status: 'deleted' })).ok, true);
    });
    await ok('pictures and the marked place reach only the owner, and pictures are loaded apart', async () => {
        const PIC2 = PIC.replace('4AAQ', '5BBQ'), pics = t => call('sem_admin_report_pictures', { p_token: t, p_id: id(6) }), stored = async () => (await c.db.query('select count(*)::int as n from private.bug_report_pictures')).rows[0].n;
        assert.deepEqual(await report(6, { p_place: 'Tasks', p_pictures: [PIC, PIC2] }), { ok: true, pictures: 2 }); assert.deepEqual(await report(6), { ok: true, pictures: 2 });
        const r = (await all()).find(x => x.id === id(6)); assert.equal(r.pictures, 2); assert.equal(r.place, 'Tasks'); assert(!JSON.stringify(r).includes('data:image'));
        assert.deepEqual((await pics(own.token)).pictures, [PIC, PIC2]); for (const t of [null, 'x', a.token]) assert.equal((await pics(t)).error, 'forbidden'); await assert.rejects(c.asPublic('select * from private.bug_report_pictures'), /permission denied/);
        await call('sem_admin_update_report', { p_token: own.token, p_id: id(6), p_status: 'closed' }); await report(7, { p_pictures: [PIC] }); assert.equal(await stored(), 3); // a handled report keeps its pictures for a while
        await c.db.query("update private.bug_reports set updated_at = now() - interval '31 days'"); await report(8); assert.equal(await stored(), 1); assert((await all()).some(x => x.id === id(6))); // open ones stay
        for (const n of [6, 7, 8]) await call('sem_admin_update_report', { p_token: own.token, p_id: id(n), p_status: 'deleted' }); assert.equal(await stored(), 0);
    });
    await ok('when the pictures are full, a report arrives without them', async () => {
        await report(6); await c.db.exec(`alter table private.bug_report_pictures alter column data set storage external; insert into private.bug_report_pictures select '${id(6)}', g, repeat('x', 1024 * 1024) from generate_series(1, 101) g`);
        assert.deepEqual(await report(7, { p_pictures: [PIC] }), { ok: true, pictures: 0 }); for (const n of [6, 7]) await call('sem_admin_update_report', { p_token: own.token, p_id: id(n), p_status: 'deleted' });
        await report(6, { p_pictures: [PIC] }); assert.equal((await all()).find(r => r.id === id(6)).pictures, 1); await call('sem_admin_update_report', { p_token: own.token, p_id: id(6), p_status: 'deleted' });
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
    const setting = (p_action, t = own.token) => call('sem_admin_report_settings', { p_token: t, p_action }), sent = async () => (await c.db.query('select url, body from net.sent order by n')).rows;
    const startOver = () => c.db.exec('truncate private.throttle; truncate private.bug_reports cascade');
    await ok('a phone notification goes out for a new report, without anything about the student, and never blocks a report', async () => {
        await startOver(); for (const t of [null, 'x']) assert.equal((await setting('notify_on', t)).error, 'forbidden');
        assert.equal((await setting('notify_on')).error, 'unavailable'); assert.equal((await setting('read')).topic, null); assert.equal((await report(40)).ok, true); // without pg_net
        await c.addNet(); assert.equal((await report(41)).ok, true); assert.equal((await sent()).length, 0); // still off
        const { topic } = await setting('notify_on'); assert.match(topic, /^semestero-[0-9a-f]{32}$/); assert.equal((await setting('notify_on')).topic, topic);
        const before = (await sent()).length; assert.equal((await report(42, { p_kind: 'idea', p_text: 'secret words', p_place: 'secret place' })).ok, true); await report(42); const [m, ...more] = (await sent()).slice(before); assert.equal(more.length, 0); assert.equal(m.url, 'https://ntfy.sh/'); assert.equal(m.body.topic, topic); assert.match(m.body.title, /שיפור חסר/); assert(!/secret/.test(JSON.stringify(m)));
        for (let i = 43; i < 60; i++) await report(i); assert((await sent()).length - before <= 10, 'a flood of reports does not flood the phone');
        await setting('notify_off'); assert.equal((await setting('read')).topic, null);
    });
    await ok('with the key, reports can be read without the sender and get a status, and nothing else', async () => {
        await startOver(); await report(70, { p_token: own.token, p_pictures: [PIC] }); await report(71); assert((await all()).find(r => r.id === id(70)).user_name);
        const agent = (key, fn, args) => c.withHeader({ 'x-reports-key': key }, fn, args); assert.equal((await agent('', 'sem_agent_reports')).error, 'forbidden'); assert.equal((await call('sem_agent_reports', {})).error, 'forbidden');
        const { key } = await setting('key_new'); assert.match(key, /^[0-9a-f]{64}$/); assert.equal((await setting('read')).key, null); assert.equal((await setting('read')).has_key, true); assert(!JSON.stringify((await c.db.query('select * from private.report_settings')).rows).includes(key));
        const list = (await agent(key, 'sem_agent_reports')).reports; assert.equal(list.length, 2); assert.deepEqual(Object.keys(list[0]).sort(), ['area', 'body', 'created_at', 'details', 'id', 'kind', 'pictures', 'place', 'status']);
        assert.deepEqual((await agent(key, 'sem_agent_report_pictures', { p_id: id(70) })).pictures, [PIC]); const set = (s, v = '') => agent(key, 'sem_agent_update_report', { p_id: id(70), p_status: s, p_fixed_in: v });
        for (const bad of ['deleted', 'x', null]) assert.equal((await set(bad)).error, 'invalid'); assert.equal((await set('fixed', '4.1.0')).ok, true); assert.deepEqual((await call('sem_report_status', { p_ids: [id(70)] })).reports[0], { id: id(70), status: 'fixed', fixed_in: '4.1.0' }); assert.equal((await agent(key, 'sem_agent_reports')).reports.length, 1);
        for (const [fn, args] of [['sem_agent_reports', {}], ['sem_agent_report_pictures', { p_id: id(70) }], ['sem_agent_update_report', { p_id: id(70), p_status: 'closed' }]]) assert.equal((await agent('0'.repeat(64), fn, args)).error, 'forbidden');
        assert.equal((await call('sem_admin_reports', { p_token: key })).error, 'forbidden'); const second = (await setting('key_new')).key; assert.equal((await agent(key, 'sem_agent_reports')).error, 'forbidden'); await setting('key_off'); assert.equal((await agent(second, 'sem_agent_reports')).error, 'forbidden');
    });
    await ok('one address cannot flood the inbox', async () => {
        await c.db.exec('delete from private.throttle'); for (let i = 100; i < 130; i++) assert.equal((await report(i)).ok, true); assert.equal((await report(130)).error, 'throttled');
    });
    console.log('Bug report database tests passed'); process.exit(0);
})().catch(e => { console.error('✗', e); process.exit(1); });
