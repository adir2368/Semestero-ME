-- Semestero ME v3.5.1: closes direct access to student data. Run only after the app version that uses 001 is live.
-- Cancels itself if the owner or any student with a password would be left without a server login.
begin;
select private.import_accounts();
do $$
begin
  if not exists (select 1 from private.accounts where user_id = 'adir_moshe') then raise exception 'cancelled: the owner has no server login yet'; end if;
  if exists (select 1 from public.user_states u where left(user_id, 2) <> '__' and state_json ? 'account_password_hash'
             and not exists (select 1 from private.accounts a where a.user_id = u.user_id)) then
    raise exception 'cancelled: some students have no server login'; end if;
end $$;
update public.user_states set state_json = private.strip_passwords(state_json)
  where state_json is distinct from private.strip_passwords(state_json);
drop policy if exists "Allow public read write" on public.user_states;
alter table public.user_states enable row level security;
revoke all on public.user_states from anon, authenticated;
do $$ begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'user_states') then
    alter publication supabase_realtime drop table public.user_states;
  end if;
end $$;
commit;
