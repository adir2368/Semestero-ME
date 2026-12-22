const assert = require('assert'); const { createCloudDb, OWNER_PASSWORD, studentHash } = require('./helpers/cloud_db');
(async () => {
    const c = await createCloudDb({ owner: false, students: [
        { id: 'student_a', name: 'נועה לוי', email: 'Noa@example.com', password: 'abcd', state: { credits: 7, currentActiveSemester: 2, revisions: [{ id: 1, stateSnapshot: { credits: 1, account_password: 'abcd' } }, { id: 2, stateSnapshot: null }] } },
        { id: 'student_b', name: 'Dan', email: 'dan@example.com', password: 'סיסמה12', state: { credits: 3 } },
        { id: 'student_c', name: 'Dan', email: 'dan2@example.com', password: 'other-pass', state: { credits: 4 } },
        { id: 'student_n', name: 'No Password', email: 'n@example.com', state: {} }] });
    const ok = async (name, fn) => { await fn(); console.log('✓', name); };
    const denied = async (q) => assert.rejects(c.asPublic(q), /permission denied/);
    const login = async (i, p) => (await c.rpc('sem_login', { p_ident: i, p_password: p })).data;
    await c.install();
    await ok('closing is refused while the owner has no server login', async () => {
        await assert.rejects(c.close(), /owner has no server login/);
        assert.equal((await c.asPublic('select count(*)::int n from public.user_states')).rows[0].n, 5);
    });
    await c.seedOwner(); await c.install(); // running it twice must be harmless
    let a, own;
    await ok('existing passwords work by email, name and id', async () => {
        a = await login('noa@EXAMPLE.com', 'abcd'); assert.equal(a.user_id, 'student_a'); assert.match(a.token, /^[0-9a-f]{64}$/);
        assert.equal((await login('נועה לוי', 'abcd')).user_id, 'student_a'); assert.equal((await login('student_a', 'abcd')).user_id, 'student_a');
        assert.equal((await login('dan', 'סיסמה12')).user_id, 'student_b'); assert.equal((await login('dan', 'other-pass')).user_id, 'student_c');
        own = await login('adir_moshe', OWNER_PASSWORD); assert.equal(own.user_id, 'adir_moshe');
    });
    await ok('login never returns password data', async () => { assert(!/account_password/.test(JSON.stringify(a))); assert.equal(a.state_json.credits, 7); assert.equal(a.state_json.revisions.length, 2); });
    await ok('wrong, stolen-hash, empty and injected logins fail', async () => {
        for (const [i, p] of [['student_a', 'wrong'], ['student_a', studentHash('student_a', 'abcd')], ['student_a', ''], ['student_n', ''], ['student_n', 'x'], ["' or 1=1 --", 'x'], ['%', 'abcd'], ['__ast_site_telemetry__', 'x'], ['nobody', 'abcd']])
            assert.equal((await login(i, p)).error, 'invalid', i);
    });
    await ok('a student who joined from an old app version can still log in', async () => {
        await c.db.query('insert into public.user_states values ($1,$2,$3,$4,now())', ['student_old', 'old@example.com', 'Old', { account_password_hash: studentHash('student_old', 'pass1') }]);
        assert.equal((await login('old@example.com', 'pass1')).user_id, 'student_old');
    });
    await c.close();
    await ok('after closing, the public key cannot touch the table, accounts or helpers', async () => {
        for (const q of ['select user_id from public.user_states', "update public.user_states set user_name='x'", 'delete from public.user_states', "insert into public.user_states(user_id) values ('x')",
            'select * from private.accounts', 'select * from private.sessions', "select private.new_session('adir_moshe')", "select private.set_password('student_a','hacked-password')"]) await denied(q);
        assert.equal((await c.db.query("select count(*)::int n from pg_publication_tables where pubname='supabase_realtime'")).rows[0].n, 0);
        assert.equal((await c.db.query("select count(*)::int n from public.user_states where state_json::text like '%account_password%'")).rows[0].n, 0);
        assert.equal((await login('student_a', 'abcd')).user_id, 'student_a');
    });
    await ok('load and save work only with a valid token, and only on your own record', async () => {
        for (const t of [null, '', 'x', '0'.repeat(64)]) { assert.equal((await c.rpc('sem_load', { p_token: t })).data.error, 'session'); assert.equal((await c.rpc('sem_save', { p_token: t, p_state: {} })).data.error, 'session'); }
        const l = (await c.rpc('sem_load', { p_token: a.token })).data; assert.equal(l.state_json.credits, 7);
        assert.equal((await c.rpc('sem_load', { p_token: a.token, p_known: l.updated_at })).data.unchanged, true);
        const s = (await c.rpc('sem_save', { p_token: a.token, p_state: { ...l.state_json, credits: 9, account_password: 'leak' }, p_base: l.updated_at })).data; assert(s.updated_at > l.updated_at);
        const again = (await c.rpc('sem_save', { p_token: a.token, p_state: { ...l.state_json, credits: 9, lastModified: 5 }, p_base: s.updated_at })).data; assert.equal(again.same, true); assert.equal(again.updated_at, s.updated_at);
        assert.equal((await c.rpc('sem_save', { p_token: a.token, p_state: { credits: 1 }, p_base: l.updated_at })).data.conflict, true);
        assert.equal((await c.rpc('sem_save', { p_token: a.token, p_state: [] , p_base: s.updated_at })).data.error, 'bad_state');
        const rows = (await c.db.query('select user_id, state_json from public.user_states')).rows; const st = id => rows.find(r => r.user_id === id).state_json;
        assert.equal(st('student_a').credits, 9); assert(!('account_password' in st('student_a'))); assert.equal(st('student_b').credits, 3);
    });
    await ok('sign-up, duplicate email and weak password', async () => {
        const reg = (n, e, p) => c.rpc('sem_register', { p_name: n, p_email: e, p_password: p, p_state: { credits: 0 } }).then(r => r.data);
        assert.equal((await reg('New', 'NOA@example.com', 'long-enough')).error, 'email_taken'); assert.equal((await reg('New', 'new@example.com', 'short')).error, 'weak_password');
        const n = await reg('New <b>', 'new@example.com', 'long-enough'); assert.match(n.token, /^[0-9a-f]{64}$/); assert.equal(n.user_name, 'New b'); assert.equal((await login('new@example.com', 'long-enough')).user_id, n.user_id);
    });
    await ok('changing a password signs out other devices', async () => {
        const other = await login('student_a', 'abcd'); const up = (args) => c.rpc('sem_update_profile', { p_token: a.token, p_name: 'Noa', p_email: 'noa@example.com', ...args }).then(r => r.data);
        assert.equal((await up({ p_email: 'dan@example.com' })).error, 'email_taken'); assert.equal((await up({ p_new_password: 'brand-new-pass' })).ok, true);
        assert.equal((await c.rpc('sem_load', { p_token: other.token })).data.error, 'session'); assert((await c.rpc('sem_load', { p_token: a.token })).data.state_json);
        assert.equal((await login('student_a', 'abcd')).error, 'invalid'); assert.equal((await login('student_a', 'brand-new-pass')).user_id, 'student_a');
    });
    await ok('only the owner sees statistics or sets a student password', async () => {
        assert.equal((await c.rpc('sem_admin_stats', { p_token: a.token })).data.error, 'forbidden'); assert.equal((await c.rpc('sem_admin_set_password', { p_token: a.token, p_user_id: 'student_b', p_password: 'hacked-pass' })).data.error, 'forbidden');
        const s = (await c.rpc('sem_admin_stats', { p_token: own.token })).data; assert.equal(s.students.length, 7); assert(!/account_password/.test(JSON.stringify(s)));
        assert.equal((await c.rpc('sem_admin_set_password', { p_token: own.token, p_user_id: 'student_b', p_password: 'temporary-1' })).data.ok, true); assert.equal((await login('student_b', 'temporary-1')).user_id, 'student_b');
        assert.equal((await c.rpc('sem_admin_set_password', { p_token: own.token, p_user_id: 'adir_moshe', p_password: 'temporary-1' })).data.error, 'missing');
    });
    await ok('usage counters add up, and bad input is refused', async () => {
        const t = (tok, d) => c.rpc('sem_track', { p_token: tok, p_delta: d }).then(r => r.data);
        await t(null, { visits: 1, guest: 1 }); await t(a.token, { visits: 1, minutes: 3, tabs: { study: 3, bogus: 9 }, rollup: { visits: 4 } }); await t(null, { visits: 1e6, rollup: { visits: 1 } });
        assert.equal((await t(null, { visits: 'x' })).error, 'invalid'); assert.equal((await t(null, [])).error, 'invalid');
        const s = (await c.rpc('sem_admin_stats', { p_token: own.token })).data.telemetry; assert.equal(s.total_visits, 52); assert.equal(s.guest_visits, 1); assert.deepEqual(s.module_minutes, { study: 3 }); assert.deepEqual(Object.keys(s.user_rollups), ['student_a']);
        assert.equal(Object.values(s.daily_series)[0].active_minutes, 3);
    });
    await ok('logout, account deletion and expired sessions', async () => {
        const x = await login('dan', 'other-pass'); await c.rpc('sem_logout', { p_token: x.token }); assert.equal((await c.rpc('sem_load', { p_token: x.token })).data.error, 'session');
        const y = await login('dan', 'other-pass'); await c.db.exec("update private.sessions set expires_at = now() - interval '1 second' where user_id='student_c'"); assert.equal((await c.rpc('sem_load', { p_token: y.token })).data.error, 'session');
        const z = await login('dan', 'other-pass'); assert.equal((await c.rpc('sem_delete_account', { p_token: z.token })).data.ok, true); assert.equal((await login('dan2@example.com', 'other-pass')).error, 'invalid');
        assert.equal((await c.rpc('sem_delete_account', { p_token: own.token })).data.error, 'forbidden');
    });
    await ok('repeated wrong guesses are locked out, even with the right password', async () => {
        await c.db.exec('delete from private.throttle'); for (let i = 0; i < 15; i++) assert.equal((await login('student_a', 'guess' + i)).error, 'invalid');
        assert.equal((await login('student_a', 'brand-new-pass')).error, 'throttled');
    });
    console.log('Server login database tests passed'); process.exit(0);
})().catch(e => { console.error('✗', e); process.exit(1); });
