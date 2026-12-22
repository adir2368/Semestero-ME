-- Semestero ME v3.5.2: password reset by email code, and a request to choose a new password.
-- Run after 001 and 002. Safe while v3.5.1 is live: it adds functions and one column.
-- The code itself is sent and checked by Supabase Auth. These functions only accept a session that Auth created from a fresh code.
begin;

alter table private.accounts add column if not exists needs_new boolean not null default false;
-- Passwords from before the table was closed: everyone imported together. Anyone who has changed theirs since has a later date.
update private.accounts set needs_new = true
where scheme = 'student' and updated_at = (select min(updated_at) from private.accounts where scheme = 'student');

create or replace function private.set_password(p_uid text, p_password text) returns void
language plpgsql set search_path = '' as $$
declare v_scheme text := coalesce((select scheme from private.accounts where user_id = p_uid), 'student');
begin
  insert into private.accounts (user_id, scheme, pw)
  values (p_uid, v_scheme, extensions.crypt(private.digest_password(p_uid, p_password, v_scheme), extensions.gen_salt('bf', 10)))
  on conflict (user_id) do update set pw = excluded.pw, updated_at = now(), needs_new = false;
end $$;

create or replace function private.is_current_password(p_uid text, p_password text) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from private.accounts where user_id = p_uid
    and pw = extensions.crypt(private.digest_password(p_uid, p_password, scheme), pw))
$$;

create or replace function public.sem_account(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid text := private.session_user_id(p_token);
begin
  if v_uid is null then return jsonb_build_object('error', 'session'); end if;
  return jsonb_build_object('needs_new', coalesce((select needs_new from private.accounts where user_id = v_uid), false),
    'user_email', (select user_email from public.user_states where user_id = v_uid));
end $$;

create or replace function public.sem_set_password(p_token text, p_new_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid text := private.session_user_id(p_token); v_pw text := btrim(coalesce(p_new_password, ''));
begin
  if v_uid is null then return jsonb_build_object('error', 'session'); end if;
  if length(v_pw) < 8 or length(v_pw) > 200 then return jsonb_build_object('error', 'weak_password'); end if;
  if private.is_current_password(v_uid, v_pw) then return jsonb_build_object('error', 'same_password'); end if;
  perform private.set_password(v_uid, v_pw);
  delete from private.sessions where user_id = v_uid and token_hash <> extensions.digest(p_token, 'sha256'); -- signs out other devices
  return jsonb_build_object('ok', true);
end $$;

-- The caller must hold an Auth session made with an email code in the last 15 minutes. A session made with an Auth password
-- or by a plain sign-up does not count, because those do not prove who reads the mailbox.
create or replace function public.sem_reset_password(p_new_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb; v_email text; v_pw text := btrim(coalesce(p_new_password, ''));
  r record; v_first record;
begin
  v_email := lower(btrim(coalesce(c->>'email', '')));
  if c->>'role' is distinct from 'authenticated' or v_email = '' or jsonb_typeof(c->'amr') is distinct from 'array'
     or not exists (select 1 from jsonb_array_elements(c->'amr') a where a->>'method' = 'otp'
       and (a->>'timestamp')::numeric > extract(epoch from now() - interval '15 minutes')) then
    return jsonb_build_object('error', 'code'); end if;
  if length(v_pw) < 8 or length(v_pw) > 200 then return jsonb_build_object('error', 'weak_password'); end if;
  for r in select * from public.user_states where left(user_id, 2) <> '__' and lower(btrim(user_email)) = v_email order by (user_id = 'adir_moshe') desc, updated_at desc nulls last loop
    if v_first is null then v_first := r; end if;
    perform private.set_password(r.user_id, v_pw);
    delete from private.sessions where user_id = r.user_id;
    delete from private.throttle where key in ('login-id:' || v_email, 'login-id:' || lower(r.user_id), 'login-id:' || lower(btrim(r.user_name)));
  end loop;
  if v_first is null then return jsonb_build_object('error', 'missing'); end if;
  return jsonb_build_object('token', private.new_session(v_first.user_id), 'user_id', v_first.user_id, 'user_name', v_first.user_name,
    'user_email', v_first.user_email, 'state_json', private.strip_passwords(v_first.state_json), 'updated_at', v_first.updated_at);
end $$;

-- A password set by the owner is temporary, so the student is asked to choose their own.
create or replace function public.sem_admin_set_password(p_token text, p_user_id text, p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if private.session_user_id(p_token) is distinct from 'adir_moshe' then return jsonb_build_object('error', 'forbidden'); end if;
  if p_user_id is null or p_user_id = 'adir_moshe' or left(p_user_id, 2) = '__' or not exists (select 1 from public.user_states where user_id = p_user_id) then
    return jsonb_build_object('error', 'missing'); end if;
  if length(btrim(coalesce(p_password, ''))) < 8 or length(p_password) > 200 then return jsonb_build_object('error', 'weak_password'); end if;
  perform private.set_password(p_user_id, p_password);
  update private.accounts set needs_new = true where user_id = p_user_id;
  delete from private.sessions where user_id = p_user_id;
  return jsonb_build_object('ok', true);
end $$;

-- "Before user created" hook for Supabase Auth: codes are only sent to addresses that belong to a Semestero account.
create or replace function public.auth_only_known_emails(event jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.user_states where left(user_id, 2) <> '__' and btrim(user_email) <> ''
             and lower(btrim(user_email)) = lower(btrim(event->'user'->>'email'))) then return '{}'::jsonb; end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'unknown address'));
end $$;

revoke all on all functions in schema private from public;
revoke all on function public.sem_account(text), public.sem_set_password(text, text), public.sem_reset_password(text), public.sem_admin_set_password(text, text, text) from public;
grant execute on function public.sem_account(text), public.sem_set_password(text, text), public.sem_admin_set_password(text, text, text) to anon, authenticated;
revoke all on function public.sem_reset_password(text) from anon;
grant execute on function public.sem_reset_password(text) to authenticated;
revoke all on function public.auth_only_known_emails(jsonb) from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.auth_only_known_emails(jsonb) to supabase_auth_admin;
commit;
notify pgrst, 'reload schema';
