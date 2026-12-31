// A throwaway local Postgres set up like the live Supabase project before v3.5.1 (open table, public role "anon").
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const { PGlite } = require('@electric-sql/pglite'); const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');
const sql = f => fs.readFileSync(path.join(__dirname, '../../supabase', f), 'utf8');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const studentHash = (uid, pw) => sha('semestero_me_pwd_v3:' + uid + ':' + pw);
const OWNER_PASSWORD = 'throwaway-test-password';

async function createCloudDb({ students = [], owner = true } = {}) {
    const db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(`create role anon; create role authenticated; create role supabase_auth_admin; create schema extensions; create extension pgcrypto with schema extensions;
      grant usage on schema extensions, public to anon, authenticated;
      create table public.user_states (user_id text primary key, user_email text, user_name text, state_json jsonb, updated_at timestamptz default now());
      alter table public.user_states enable row level security;
      create policy "Allow public read write" on public.user_states for all using (true) with check (true);
      grant all on public.user_states to anon, authenticated; create publication supabase_realtime for table public.user_states;`);
    const add = (id, name, email, state) => db.query('insert into public.user_states values ($1,$2,$3,$4,now())', [id, email, name, state]);
    await add('adir_moshe', 'Owner', 'owner@example.com', { courses: { 104041: { grade: 90 } }, gpa: 90, credits: 5 });
    for (const s of students) await add(s.id, s.name, s.email, { ...(s.state || {}), ...(s.password ? { account_password_hash: studentHash(s.id, s.password) } : {}) });
    const api = {
        db, OWNER_PASSWORD, studentHash,
        install: () => db.exec(sql('001_server_login.sql')),
        seedOwner: () => db.query(`insert into private.accounts (user_id, scheme, pw) values ('adir_moshe','owner', extensions.crypt($1, extensions.gen_salt('bf', 10))) on conflict (user_id) do nothing`, [sha('semestero_me_auth_salt_v3:' + OWNER_PASSWORD)]),
        close: async () => { try { await db.exec(sql('002_close_public_access.sql')); } catch (e) { await db.exec('rollback'); throw e; } },
        upgrade: () => db.exec(sql('003_better_login.sql')),
        // Stands in for pg_net: keeps what would be sent, in the order it was sent.
        addNet: () => db.exec(`create schema net; create table net.sent (n serial, url text, body jsonb); create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 2000) returns bigint language sql as 'insert into net.sent (url, body) values ($1, $2) returning n::bigint'`),
        // Calls a function with a request header, the way Supabase passes it on.
        withHeader: (headers, fn, args = {}) => db.transaction(async tx => {
            await tx.query(`select set_config('request.headers', $1, true)`, [JSON.stringify(headers)]); await tx.exec('set local role anon');
            const keys = Object.keys(args); return (await tx.query(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map(k => args[k]))).rows[0].r;
        }),
        addReports: () => db.exec(sql('004_bug_reports.sql')),
        // Runs a query the way a visitor with the public key would.
        asPublic: (q, params) => db.transaction(async tx => { await tx.exec('set local role anon'); return tx.query(q, params); }),
        // Calls a function with an Auth session, the way the reset screen does after the code is accepted.
        asUser: (claims, fn, args) => db.transaction(async tx => {
            await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: 'authenticated', ...claims })]); await tx.exec('set local role authenticated');
            const keys = Object.keys(args); return (await tx.query(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, keys.map(k => args[k]))).rows[0].r;
        }),
        async rpc(fn, args = {}) {
            if (!/^sem_[a-z_]+$/.test(fn)) throw new Error('bad function ' + fn);
            const keys = Object.keys(args);
            const q = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
            try { return { data: (await api.asPublic(q, keys.map(k => args[k]))).rows[0].r, error: null }; } catch (e) { return { data: null, error: { message: e.message } }; }
        }
    };
    if (owner) { await api.install(); await api.seedOwner(); }
    return api;
}
module.exports = { createCloudDb, OWNER_PASSWORD, studentHash };
