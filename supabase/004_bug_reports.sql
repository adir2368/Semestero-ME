-- Semestero ME: bug reports and improvement requests sent from inside the app.
-- Run after 001, 002 and 003, and before the app version that uses it goes live. Safe while older versions are live: it adds one table and
-- four functions, and account deletion now also deletes that student's reports.
begin;

create table if not exists private.bug_reports (
  id         uuid primary key,                    -- made on the device; also the receipt that lets it ask for the status
  user_id    text,                                -- empty for guests and for students who chose not to attach their name
  kind       text not null default 'bug' check (kind in ('bug', 'idea')),  -- idea: an improvement the student is missing
  area       text not null,
  body       text not null,
  details    jsonb not null default '{}'::jsonb,  -- version, device type and recent errors, or empty
  status     text not null default 'new' check (status in ('new', 'working', 'fixed', 'closed')),
  fixed_in   text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bug_reports_user on private.bug_reports (user_id);
alter table private.bug_reports enable row level security;
revoke all on private.bug_reports from public;

create or replace function public.sem_report_bug(p_token text, p_id uuid, p_area text, p_text text, p_details jsonb default '{}'::jsonb,
  p_kind text default 'bug') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_text text := btrim(coalesce(p_text, '')); v_details jsonb := coalesce(p_details, '{}'::jsonb);
begin
  if p_id is null or length(v_text) < 5 or length(v_text) > 4000 or coalesce(p_area, '') !~ '^[a-z]{1,20}$'
     or coalesce(p_kind, '') not in ('bug', 'idea')
     or jsonb_typeof(v_details) <> 'object' or length(v_details::text) > 8000 then return jsonb_build_object('error', 'invalid'); end if;
  -- A device that never saw the answer sends the same report again.
  if exists (select 1 from private.bug_reports where id = p_id) then return jsonb_build_object('ok', true); end if;
  -- Many students share the campus address, so the limit is per address and generous.
  if not private.hit('report-ip:' || private.client_ip(), 30, interval '1 hour') then return jsonb_build_object('error', 'throttled'); end if;
  if (select count(*) from private.bug_reports where status = 'new') >= 2000 then return jsonb_build_object('error', 'throttled'); end if;
  delete from private.bug_reports where status in ('fixed', 'closed') and updated_at < now() - interval '1 year';
  insert into private.bug_reports (id, user_id, kind, area, body, details)
  values (p_id, private.session_user_id(p_token), p_kind, p_area, v_text, v_details) on conflict (id) do nothing;
  return jsonb_build_object('ok', true);
end $$;

-- Whoever holds a report's id sent it. Only its status is returned, never the text.
create or replace function public.sem_report_status(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('reports', coalesce(jsonb_agg(jsonb_build_object('id', id, 'status', status, 'fixed_in', fixed_in)), '[]'::jsonb))
  from private.bug_reports where id = any (p_ids[1:20])
$$;

create or replace function public.sem_admin_reports(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if private.session_user_id(p_token) is distinct from 'adir_moshe' then return jsonb_build_object('error', 'forbidden'); end if;
  return jsonb_build_object('reports', (select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc), '[]'::jsonb) from (
    select b.id, b.kind, b.area, b.body, b.details, b.status, b.fixed_in, b.created_at, u.user_name, u.user_email
    from private.bug_reports b left join public.user_states u on u.user_id = b.user_id
    order by b.status in ('new', 'working') desc, b.created_at desc limit 300) t));
end $$;

create or replace function public.sem_admin_update_report(p_token text, p_id uuid, p_status text, p_fixed_in text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if private.session_user_id(p_token) is distinct from 'adir_moshe' then return jsonb_build_object('error', 'forbidden'); end if;
  if p_status = 'deleted' then
    delete from private.bug_reports where id = p_id;
  elsif p_status in ('new', 'working', 'fixed', 'closed') and coalesce(p_fixed_in, '') ~ '^[0-9.]{0,20}$' then
    update private.bug_reports set status = p_status, updated_at = now(),
      fixed_in = case when p_status = 'fixed' then coalesce(p_fixed_in, '') else '' end where id = p_id;
  else return jsonb_build_object('error', 'invalid'); end if;
  if not found then return jsonb_build_object('error', 'missing'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- Same as in 001, and it also deletes the student's reports.
create or replace function public.sem_delete_account(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid text := private.session_user_id(p_token);
begin
  if v_uid is null then return jsonb_build_object('error', 'session'); end if;
  if v_uid = 'adir_moshe' then return jsonb_build_object('error', 'forbidden'); end if;
  delete from public.user_states where user_id = v_uid;
  delete from private.accounts where user_id = v_uid;
  delete from private.sessions where user_id = v_uid;
  delete from private.bug_reports where user_id = v_uid;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.sem_report_bug(text, uuid, text, text, jsonb, text), public.sem_report_status(uuid[]), public.sem_admin_reports(text),
  public.sem_admin_update_report(text, uuid, text, text) from public;
grant execute on function public.sem_report_bug(text, uuid, text, text, jsonb, text), public.sem_report_status(uuid[]), public.sem_admin_reports(text),
  public.sem_admin_update_report(text, uuid, text, text) to anon, authenticated;
commit;
notify pgrst, 'reload schema';
