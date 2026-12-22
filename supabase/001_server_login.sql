-- Semestero ME v3.5.1: server-side login.
-- Safe to run while older app versions are live: it only adds things. 002_close_public_access.sql locks the table.
-- Every function returns {"error": "..."} instead of raising, so that failed-login counters are not rolled back.

create extension if not exists pgcrypto with schema extensions;
create schema if not exists private;
revoke all on schema private from public;

create table if not exists private.accounts (
  user_id    text primary key,
  scheme     text not null default 'student' check (scheme in ('student', 'owner')),
  pw         text not null,                       -- bcrypt of the app's earlier SHA-256 digest
  updated_at timestamptz not null default now()
);
create table if not exists private.sessions (
  token_hash bytea primary key,
  user_id    text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists sessions_user on private.sessions (user_id);
create table if not exists private.throttle (
  key          text primary key,
  fails        int not null default 0,
  window_start timestamptz not null default now()
);
alter table private.accounts enable row level security;
alter table private.sessions enable row level security;
alter table private.throttle enable row level security;
revoke all on all tables in schema private from public;

-- ---------- helpers ----------
create or replace function private.digest_password(p_uid text, p_password text, p_scheme text) returns text
language sql immutable set search_path = '' as $$
  select encode(extensions.digest(convert_to(
    case when p_scheme = 'owner' then 'semestero_me_auth_salt_v3:' || btrim(p_password)
         else 'semestero_me_pwd_v3:' || lower(btrim(p_uid)) || ':' || btrim(p_password) end, 'UTF8'), 'sha256'), 'hex')
$$;

create or replace function private.strip_passwords(p_state jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(s->'revisions') = 'array' then
    jsonb_set(s, '{revisions}', coalesce((
      select jsonb_agg(case when jsonb_typeof(e->'stateSnapshot') = 'object'
        then jsonb_set(e, '{stateSnapshot}', (e->'stateSnapshot') - 'account_password' - 'account_password_hash' - 'password')
        else e end order by o)
      from jsonb_array_elements(s->'revisions') with ordinality x(e, o)), '[]'::jsonb))
    else s end
  from (select p_state - 'account_password' - 'account_password_hash' - 'password' as s) t
$$;

create or replace function private.client_ip() returns text
language plpgsql stable set search_path = '' as $$
begin
  return coalesce(nullif(btrim(split_part((current_setting('request.headers', true)::json)->>'x-forwarded-for', ',', 1)), ''), 'unknown');
exception when others then return 'unknown';
end $$;

-- Counts one event for a key; true while the key is still under its limit for the time window.
create or replace function private.hit(p_key text, p_max int, p_window interval) returns boolean
language plpgsql set search_path = '' as $$
declare n int;
begin
  insert into private.throttle as t (key, fails, window_start) values (p_key, 1, now())
  on conflict (key) do update set
    fails = case when t.window_start < now() - p_window then 1 else t.fails + 1 end,
    window_start = case when t.window_start < now() - p_window then now() else t.window_start end
  returning fails into n;
  if random() < 0.01 then delete from private.throttle where window_start < now() - interval '1 day'; end if;
  return n <= p_max;
end $$;

create or replace function private.new_session(p_uid text) returns text
language plpgsql set search_path = '' as $$
declare t text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  delete from private.sessions where expires_at < now();
  insert into private.sessions (token_hash, user_id, expires_at)
  values (extensions.digest(t, 'sha256'), p_uid, now() + interval '90 days');
  return t;
end $$;

create or replace function private.session_user_id(p_token text) returns text
language plpgsql set search_path = '' as $$
declare s private.sessions;
begin
  if p_token is null or length(p_token) <> 64 then return null; end if;
  select * into s from private.sessions where token_hash = extensions.digest(p_token, 'sha256') and expires_at > now();
  if not found then return null; end if;
  if s.expires_at < now() + interval '80 days' then
    update private.sessions set expires_at = now() + interval '90 days' where token_hash = s.token_hash;
  end if;
  return s.user_id;
end $$;

create or replace function private.set_password(p_uid text, p_password text) returns void
language plpgsql set search_path = '' as $$
declare v_scheme text := coalesce((select scheme from private.accounts where user_id = p_uid), 'student');
begin
  insert into private.accounts (user_id, scheme, pw)
  values (p_uid, v_scheme, extensions.crypt(private.digest_password(p_uid, p_password, v_scheme), extensions.gen_salt('bf', 10)))
  on conflict (user_id) do update set pw = excluded.pw, updated_at = now();
end $$;

-- Copies hashes of students who have no server account yet (also run again just before closing access).
create or replace function private.import_accounts() returns int
language plpgsql set search_path = '' as $$
declare n int;
begin
  insert into private.accounts (user_id, scheme, pw)
  select user_id, 'student', extensions.crypt(state_json->>'account_password_hash', extensions.gen_salt('bf', 10))
  from public.user_states
  where user_id <> 'adir_moshe' and left(user_id, 2) <> '__' and state_json->>'account_password_hash' ~ '^[0-9a-f]{64}$'
  on conflict (user_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- functions the app may call ----------
create or replace function public.sem_login(p_ident text, p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_ident text := lower(btrim(coalesce(p_ident, ''))); r record; a private.accounts; v_tries int := 0;
begin
  if v_ident = '' or btrim(coalesce(p_password, '')) = '' or length(v_ident) > 200 or length(p_password) > 200 or left(v_ident, 2) = '__' then
    return jsonb_build_object('error', 'invalid');
  end if;
  if (select fails from private.throttle where key = 'login-ip:' || private.client_ip() and window_start > now() - interval '15 minutes') >= 30
     or (select fails from private.throttle where key = 'login-id:' || v_ident and window_start > now() - interval '15 minutes') >= 15 then
    return jsonb_build_object('error', 'throttled');
  end if;
  for r in select * from public.user_states u
    where left(u.user_id, 2) <> '__' and (lower(u.user_id) = v_ident or lower(btrim(u.user_email)) = v_ident or lower(btrim(u.user_name)) = v_ident)
    order by u.updated_at desc nulls last limit 5
  loop
    v_tries := v_tries + 1;
    select * into a from private.accounts where user_id = r.user_id;
    if not found and r.user_id <> 'adir_moshe' and r.state_json->>'account_password_hash' ~ '^[0-9a-f]{64}$' then
      insert into private.accounts (user_id, pw) values (r.user_id, extensions.crypt(r.state_json->>'account_password_hash', extensions.gen_salt('bf', 10)))
      on conflict (user_id) do nothing;
      select * into a from private.accounts where user_id = r.user_id;
    end if;
    if a.user_id is not null and a.pw = extensions.crypt(private.digest_password(r.user_id, p_password, a.scheme), a.pw) then
      delete from private.throttle where key = 'login-id:' || v_ident;
      return jsonb_build_object('token', private.new_session(r.user_id), 'user_id', r.user_id, 'user_name', r.user_name,
        'user_email', r.user_email, 'state_json', private.strip_passwords(r.state_json), 'updated_at', r.updated_at);
    end if;
  end loop;
  if v_tries = 0 then perform extensions.crypt('x', extensions.gen_salt('bf', 10)); end if; -- same delay when the name is unknown
  perform private.hit('login-ip:' || private.client_ip(), 30, interval '15 minutes');
  perform private.hit('login-id:' || v_ident, 15, interval '15 minutes');
  return jsonb_build_object('error', 'invalid');
end $$;

create or replace function public.sem_register(p_name text, p_email text, p_password text, p_state jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_name text := btrim(regexp_replace(coalesce(p_name, ''), '[<>]', '', 'g')); v_email text := lower(btrim(coalesce(p_email, '')));
  v_uid text; v_now timestamptz := clock_timestamp();
begin
  if v_name = '' or length(v_name) > 100 or v_email !~ '^[^@\s]+@[^@\s]+$' or length(v_email) > 200 or left(v_name, 2) = '__' then
    return jsonb_build_object('error', 'invalid'); end if;
  if length(btrim(coalesce(p_password, ''))) < 8 or length(p_password) > 200 then return jsonb_build_object('error', 'weak_password'); end if;
  if jsonb_typeof(p_state) is distinct from 'object' or pg_column_size(p_state) > 3000000 then return jsonb_build_object('error', 'bad_state'); end if;
  if not private.hit('register-ip:' || private.client_ip(), 10, interval '1 hour') then return jsonb_build_object('error', 'throttled'); end if;
  perform pg_advisory_xact_lock(hashtext('sem_email:' || v_email));
  if exists (select 1 from public.user_states where lower(btrim(user_email)) = v_email) then return jsonb_build_object('error', 'email_taken'); end if;
  v_uid := 'student_' || encode(extensions.gen_random_bytes(8), 'hex');
  insert into public.user_states (user_id, user_name, user_email, state_json, updated_at)
  values (v_uid, v_name, v_email, private.strip_passwords(p_state), v_now);
  perform private.set_password(v_uid, p_password);
  return jsonb_build_object('token', private.new_session(v_uid), 'user_id', v_uid, 'user_name', v_name, 'user_email', v_email, 'updated_at', v_now);
end $$;

create or replace function public.sem_load(p_token text, p_known timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid text := private.session_user_id(p_token); v_ts timestamptz;
begin
  if v_uid is null then return jsonb_build_object('error', 'session'); end if;
  select updated_at into v_ts from public.user_states where user_id = v_uid;
  if not found then return jsonb_build_object('missing', true); end if;
  if p_known is not null and v_ts = p_known then return jsonb_build_object('unchanged', true, 'updated_at', v_ts); end if;
  return (select jsonb_build_object('state_json', private.strip_passwords(state_json), 'updated_at', updated_at) from public.user_states where user_id = v_uid);
end $$;

-- p_base is the version the device last saw. If another device saved since, nothing is written and the app merges first.
create or replace function public.sem_save(p_token text, p_state jsonb, p_base timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid text := private.session_user_id(p_token); v_new jsonb; v_old jsonb; v_ts timestamptz; v_now timestamptz;
begin
  if v_uid is null then return jsonb_build_object('error', 'session'); end if;
  if jsonb_typeof(p_state) is distinct from 'object' or pg_column_size(p_state) > 3000000 then return jsonb_build_object('error', 'bad_state'); end if;
  v_new := private.strip_passwords(p_state);
  select state_json, updated_at into v_old, v_ts from public.user_states where user_id = v_uid for update;
  if not found then return jsonb_build_object('error', 'missing'); end if;
  if p_base is null or p_base <> v_ts then return jsonb_build_object('conflict', true); end if;
  if v_new - 'lastModified' = v_old - 'lastModified' then return jsonb_build_object('updated_at', v_ts, 'same', true); end if;
  v_now := greatest(clock_timestamp(), v_ts + interval '1 millisecond');
  update public.user_states set state_json = v_new, updated_at = v_now where user_id = v_uid;
  return jsonb_build_object('updated_at', v_now);
end $$;

create or replace function public.sem_update_profile(p_token text, p_name text, p_email text, p_new_password text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid text := private.session_user_id(p_token); v_name text := btrim(regexp_replace(coalesce(p_name, ''), '[<>]', '', 'g'));
  v_email text := lower(btrim(coalesce(p_email, ''))); v_pw text := btrim(coalesce(p_new_password, ''));
begin
  if v_uid is null then return jsonb_build_object('error', 'session'); end if;
  if v_name = '' or length(v_name) > 100 or left(v_name, 2) = '__' or (v_email <> '' and (v_email !~ '^[^@\s]+@[^@\s]+$' or length(v_email) > 200)) then
    return jsonb_build_object('error', 'invalid'); end if;
  if v_pw <> '' and (length(v_pw) < 8 or length(v_pw) > 200) then return jsonb_build_object('error', 'weak_password'); end if;
  if v_email <> '' then
    perform pg_advisory_xact_lock(hashtext('sem_email:' || v_email));
    if exists (select 1 from public.user_states where lower(btrim(user_email)) = v_email and user_id <> v_uid) then return jsonb_build_object('error', 'email_taken'); end if;
  end if;
  update public.user_states set user_name = v_name, user_email = v_email where user_id = v_uid;
  if v_pw <> '' then
    perform private.set_password(v_uid, v_pw);
    delete from private.sessions where user_id = v_uid and token_hash <> extensions.digest(p_token, 'sha256'); -- signs out other devices
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.sem_logout(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if p_token is not null then delete from private.sessions where token_hash = extensions.digest(p_token, 'sha256'); end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.sem_delete_account(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid text := private.session_user_id(p_token);
begin
  if v_uid is null then return jsonb_build_object('error', 'session'); end if;
  if v_uid = 'adir_moshe' then return jsonb_build_object('error', 'forbidden'); end if;
  delete from public.user_states where user_id = v_uid;
  delete from private.accounts where user_id = v_uid;
  delete from private.sessions where user_id = v_uid;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.sem_admin_stats(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if private.session_user_id(p_token) is distinct from 'adir_moshe' then return jsonb_build_object('error', 'forbidden'); end if;
  return jsonb_build_object(
    'telemetry', (select state_json from public.user_states where user_id = '__ast_site_telemetry__'),
    'students', (select coalesce(jsonb_agg(jsonb_build_object(
      'user_id', user_id, 'user_name', user_name, 'user_email', user_email, 'updated_at', updated_at,
      'active_sem', state_json->'currentActiveSemester', 'completed_cnt', state_json->'completedCourses',
      'credits_val', state_json->'credits', 'gpa_val', state_json->'gpa', 'usage_tel', state_json->'usageTelemetry',
      'degree_plan', state_json->'degreePlan', 'study_trk', state_json->'studyTracking', 'att_data', state_json->'attendance',
      'timetable_data', state_json->'timetable', 'moodle_sync_ts', state_json->'lastMoodleSyncTime',
      'has_moodle', length(state_json->>'moodleCalendarUrl') > 8, 'has_cf', length(state_json->'userProfile'->>'cheeseforkUrl') > 8)), '[]'::jsonb)
      from public.user_states where left(user_id, 2) <> '__'));
end $$;

-- Replaces self-service reset: the owner sets a temporary password after checking who is asking.
create or replace function public.sem_admin_set_password(p_token text, p_user_id text, p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if private.session_user_id(p_token) is distinct from 'adir_moshe' then return jsonb_build_object('error', 'forbidden'); end if;
  if p_user_id is null or p_user_id = 'adir_moshe' or left(p_user_id, 2) = '__' or not exists (select 1 from public.user_states where user_id = p_user_id) then
    return jsonb_build_object('error', 'missing'); end if;
  if length(btrim(coalesce(p_password, ''))) < 8 or length(p_password) > 200 then return jsonb_build_object('error', 'weak_password'); end if;
  perform private.set_password(p_user_id, p_password);
  delete from private.sessions where user_id = p_user_id;
  return jsonb_build_object('ok', true);
end $$;

-- Anonymous usage counters. The device sends only what to add, so it can neither read nor overwrite the totals.
create or replace function public.sem_track(p_token text, p_delta jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid text; s jsonb; d jsonb; v_day text := to_char(now() at time zone 'Asia/Jerusalem', 'YYYY-MM-DD');
  v_vis int; v_guest int; v_off int; v_min numeric; k text; m numeric; r jsonb := p_delta->'rollup';
begin
  if jsonb_typeof(p_delta) is distinct from 'object' or pg_column_size(p_delta) > 20000 then return jsonb_build_object('error', 'invalid'); end if;
  if not private.hit('track-ip:' || private.client_ip(), 600, interval '1 hour') then return jsonb_build_object('error', 'throttled'); end if;
  v_vis   := least(greatest(coalesce((p_delta->>'visits')::numeric, 0), 0), 50)::int;
  v_guest := least(greatest(coalesce((p_delta->>'guest')::numeric, 0), 0), 50)::int;
  v_off   := least(greatest(coalesce((p_delta->>'offline')::numeric, 0), 0), 50)::int;
  v_min   := least(greatest(coalesce((p_delta->>'minutes')::numeric, 0), 0), 60);
  insert into public.user_states (user_id, user_name, user_email, state_json, updated_at)
  values ('__ast_site_telemetry__', 'Site Telemetry & Traffic', 'telemetry@semesterome.internal', '{}', now()) on conflict (user_id) do nothing;
  select state_json into s from public.user_states where user_id = '__ast_site_telemetry__' for update;
  s := s || jsonb_build_object('total_visits', coalesce((s->>'total_visits')::numeric, 0) + v_vis,
    'guest_visits', coalesce((s->>'guest_visits')::numeric, 0) + v_guest,
    'offline_visits', coalesce((s->>'offline_visits')::numeric, 0) + v_off, 'last_updated', now());
  d := coalesce(s->'daily_series'->v_day, '{}'::jsonb);
  d := jsonb_build_object('visits', coalesce((d->>'visits')::numeric, 0) + v_vis, 'guest_visits', coalesce((d->>'guest_visits')::numeric, 0) + v_guest,
    'offline_visits', coalesce((d->>'offline_visits')::numeric, 0) + v_off, 'active_minutes', round(coalesce((d->>'active_minutes')::numeric, 0) + v_min, 2));
  s := jsonb_set(s, '{daily_series}', (select jsonb_object_agg(key, value) from (
    select key, value from jsonb_each(coalesce(s->'daily_series', '{}'::jsonb) || jsonb_build_object(v_day, d)) order by key desc limit 45) t));
  foreach k in array array['curriculum', 'planner', 'tasks', 'calendar', 'study', 'today', 'settings'] loop
    m := least(greatest(coalesce((p_delta->'tabs'->>k)::numeric, 0), 0), 60);
    if m > 0 then s := jsonb_set(s, '{module_minutes}', coalesce(s->'module_minutes', '{}'::jsonb)
      || jsonb_build_object(k, round(coalesce((s->'module_minutes'->>k)::numeric, 0) + m, 2))); end if;
  end loop;
  v_uid := private.session_user_id(p_token);
  if v_uid is not null and jsonb_typeof(r) = 'object' then
    s := jsonb_set(s, '{user_rollups}', coalesce(s->'user_rollups', '{}'::jsonb) || jsonb_build_object(v_uid, r));
  end if;
  update public.user_states set state_json = s, updated_at = now() where user_id = '__ast_site_telemetry__';
  return jsonb_build_object('ok', true);
exception when invalid_text_representation or numeric_value_out_of_range then return jsonb_build_object('error', 'invalid');
end $$;

revoke all on all functions in schema private from public;
do $$
declare f text;
begin
  for f in select oid::regprocedure::text from pg_proc where pronamespace = 'public'::regnamespace and proname like 'sem\_%' loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;

select private.import_accounts() as accounts_imported;
notify pgrst, 'reload schema';
