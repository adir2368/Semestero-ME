// Password reset by email code and the new-password request, including attempts to misuse them.
const assert = require('assert'); const { createCloudDb, OWNER_PASSWORD } = require('./helpers/cloud_db');
(async () => {
    const ok = async (name, fn) => { await fn(); console.log('✓', name); };
    const c = await createCloudDb({ students: [
        { id: 'student_a', name: 'Noa', email: 'Noa@example.com', password: 'abcd', state: { credits: 7 } },
        { id: 'student_b', name: 'Dan', email: 'dan@example.com', password: 'dan-pass', state: {} }, { id: 'student_c', name: 'NoMail', email: '', password: 'c-pass', state: {} }] });
    await c.close(); await c.db.query(`update private.accounts set updated_at = now() - interval '1 hour' where user_id <> 'adir_moshe'`);
    const login = async (i, p) => (await c.rpc('sem_login', { p_ident: i, p_password: p })).data;
    const bTok = (await login('dan', 'dan-pass')).token; await c.rpc('sem_update_profile', { p_token: bTok, p_name: 'Dan', p_email: 'dan@example.com', p_new_password: 'changed-already' });
    await c.upgrade(); await c.upgrade();
    const now = () => Math.floor(Date.now() / 1000); const otp = (email, age = 5) => ({ email, amr: [{ method: 'otp', timestamp: now() - age }] });
    const reset = (claims, p) => c.asUser(claims, 'sem_reset_password', { p_new_password: p });
    const account = async t => (await c.rpc('sem_account', { p_token: t })).data;

    await ok('only students with an old password are asked for a new one', async () => {
        assert.equal((await account((await login('noa', 'abcd')).token)).needs_new, true); assert.equal((await account(bTok)).needs_new, false);
        assert.equal((await account((await login('adir_moshe', OWNER_PASSWORD)).token)).needs_new, false); assert.equal((await account('0'.repeat(64))).error, 'session');
    });
    await ok('choosing a new password: rules, and other devices are signed out', async () => {
        const a = (await login('noa', 'abcd')).token, b = (await login('noa', 'abcd')).token; const set = async p => (await c.rpc('sem_set_password', { p_token: a, p_new_password: p })).data;
        assert.equal((await set('short')).error, 'weak_password'); assert.equal((await set('first-new-pass')).ok, true); assert.equal((await set('first-new-pass')).error, 'same_password');
        assert.equal((await account(a)).needs_new, false); assert.equal((await account(b)).error, 'session'); assert.equal((await login('noa', 'abcd')).error, 'invalid');
    });
    await ok('a fresh email code resets the password, signs out every device and returns the data', async () => {
        const old = (await login('noa', 'first-new-pass')).token; assert.equal((await reset(otp('noa@example.com'), 'short')).error, 'weak_password');
        const r = await reset(otp('noa@example.com'), 'reset-pass-1'); assert.equal(r.user_id, 'student_a'); assert.equal(r.state_json.credits, 7); assert.equal((await account(r.token)).needs_new, false);
        assert.equal((await account(old)).error, 'session'); assert.equal((await login('noa', 'reset-pass-1')).user_id, 'student_a'); assert.equal((await login('dan', 'changed-already')).user_id, 'student_b');
    });
    await ok('refused: no code, old code, Auth password session, anonymous, other role, empty address, unknown address', async () => {
        await assert.rejects(c.asPublic(`select public.sem_reset_password('hacked-pass')`), /permission denied/);
        for (const claims of [{ email: 'noa@example.com' }, otp('noa@example.com', 1000), { email: 'noa@example.com', amr: [{ method: 'password', timestamp: now() }] }, { email: 'noa@example.com', amr: 'otp' }, { ...otp('noa@example.com'), role: 'anon' }, otp(''), otp(null)])
            assert.equal((await reset(claims, 'hacked-pass')).error, 'code', JSON.stringify(claims));
        assert.equal((await reset(otp('stranger@example.com'), 'hacked-pass')).error, 'missing'); assert.equal((await login('noa', 'reset-pass-1')).user_id, 'student_a'); assert.equal((await login('nomail', 'c-pass')).user_id, 'student_c');
    });
    await ok('the owner can reset by email too', async () => { assert.equal((await reset(otp('owner@example.com'), 'owner-new-1')).user_id, 'adir_moshe'); assert.equal((await login('adir_moshe', 'owner-new-1')).user_id, 'adir_moshe'); assert.equal((await login('adir_moshe', OWNER_PASSWORD)).error, 'invalid'); });
    await ok('a temporary password from the owner asks for a new one', async () => {
        const o = (await login('adir_moshe', 'owner-new-1')).token; assert.equal((await c.rpc('sem_admin_set_password', { p_token: o, p_user_id: 'student_b', p_password: 'temporary-1' })).data.ok, true);
        assert.equal((await account((await login('dan', 'temporary-1')).token)).needs_new, true); assert.equal((await c.rpc('sem_admin_set_password', { p_token: bTok, p_user_id: 'student_a', p_password: 'temporary-1' })).data.error, 'forbidden');
    });
    await ok('codes go only to known addresses, and only Auth can call the hook', async () => {
        const hook = email => c.db.transaction(async tx => { await tx.exec('set local role supabase_auth_admin'); return (await tx.query('select public.auth_only_known_emails($1) as r', [{ user: { email } }])).rows[0].r; });
        assert.deepEqual(await hook('NOA@example.com'), {}); for (const e of ['stranger@example.com', '', null]) assert.equal((await hook(e)).error.http_code, 403);
        await assert.rejects(c.asPublic(`select public.auth_only_known_emails('{}')`), /permission denied/); await assert.rejects(c.asPublic('select * from public.user_states'), /permission denied/); await assert.rejects(c.asPublic('select * from private.accounts'), /permission denied/);
    });
    console.log('Better login database tests passed'); process.exit(0);
})().catch(e => { console.error('✗', e); process.exit(1); });
