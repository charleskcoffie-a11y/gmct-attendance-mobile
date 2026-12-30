-- Phone notifications for contributions. Installing this sends nothing: mode starts as 'off'.
-- Needs sql/2026-12-24_contribution_emails.sql (pg_net, pg_cron) and the Edge Function supabase/functions/contribution-push.
-- The function checks its own key (function_key), so deploy it with "Verify JWT" off.
--   Try it with one member only: update gmct_private.contribution_push_settings set test_member_id = '<members.id>';
--   Send that member a notice now: select gmct_private.contribution_push_test('<members.id>');
--   Go live: update gmct_private.contribution_push_settings set mode = 'live';
--   Stop:    update gmct_private.contribution_push_settings set mode = 'off';
-- Undo: 2026-12-30_contribution_push_undo.sql
begin;

create table gmct_private.contribution_push_settings (
  id boolean primary key default true check (id),
  mode text not null default 'off' check (mode in ('off', 'live')),
  test_member_id text,                     -- while 'off', everything works for this one member
  function_url text not null,
  function_key text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),  -- lets the timer call the function
  public_key text,                         -- made by the function on its first run; the private half goes in Vault
  hold interval not null default '30 minutes'
);
insert into gmct_private.contribution_push_settings (function_url) values
  ('https://hxgojapfsqsmwveaszvn.supabase.co/functions/v1/contribution-push');

create table gmct_private.contribution_push_devices (
  id uuid primary key default gen_random_uuid(),
  member_id text not null,
  endpoint text not null unique,           -- one phone or browser belongs to one member at a time
  created_at timestamptz not null default now()
);
create index on gmct_private.contribution_push_devices (member_id);

create table gmct_private.contribution_push_queue (
  entry_id text primary key,               -- an entry is thanked for once, ever
  member_id text not null,
  queued_at timestamptz not null default now(),
  status text not null default 'waiting' check (status in ('waiting', 'done', 'skipped'))
);
create index on gmct_private.contribution_push_queue (status, member_id);

create table gmct_private.contribution_push_sends (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references gmct_private.contribution_push_devices(id) on delete cascade,
  test boolean not null default false,
  status text not null default 'ready' check (status in ('ready', 'sending', 'sent', 'failed')),
  attempts int not null default 0,
  last_try timestamptz,
  error text,
  created_at timestamptz not null default now()
);
create index on gmct_private.contribution_push_sends (status);
create index on gmct_private.contribution_push_sends (device_id);

do $$ declare t text; begin
  foreach t in array array['contribution_push_settings', 'contribution_push_devices', 'contribution_push_queue', 'contribution_push_sends'] loop
    execute format('alter table gmct_private.%I enable row level security', t);
    execute format('revoke all on gmct_private.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;

create function gmct_private.contribution_push_available(p_member_id text)
returns boolean language sql stable security definer set search_path = '' as $$
  select mode = 'live' or test_member_id is not distinct from p_member_id from gmct_private.contribution_push_settings
$$;

-- Same rules as the emails. A problem here must never stop the office saving an entry.
create function gmct_private.queue_contribution_push()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.society_id = 'gmct' and new.member_id is not null and new.amount > 0 and new.deleted is not true
     and new.type::text not in ('pledge', 'harvest-pledge')
     and new.date::date > (now() at time zone 'America/Toronto')::date - 14
     and gmct_private.contribution_push_available(new.member_id::text)
     and exists (select 1 from gmct_private.contribution_push_devices where member_id = new.member_id::text) then
    insert into gmct_private.contribution_push_queue (entry_id, member_id)
      values (new.id::text, new.member_id::text) on conflict do nothing;
  end if;
  return null;
exception when others then
  raise warning 'Contribution notice not queued: %', sqlerrm;
  return null;
end $$;
create trigger gmct_queue_contribution_push after insert on public.entries
  for each row execute function gmct_private.queue_contribution_push();

create function gmct_private.contribution_push_awake()
returns boolean language sql stable set search_path = '' as $$
  select extract(hour from now() at time zone 'America/Toronto') between 8 and 20
$$;

-- What may go out now. A claimed notice with no answer after 10 minutes is tried again.
create function gmct_private.contribution_push_due()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select s.id from gmct_private.contribution_push_sends s join gmct_private.contribution_push_devices d on d.id = s.device_id
    where s.attempts < 3 and s.created_at > now() - interval '1 day'
      and (s.test or gmct_private.contribution_push_awake() and gmct_private.contribution_push_available(d.member_id))
      and (s.status = 'ready' and (s.last_try is null or s.last_try < now() - interval '10 minutes')
        or s.status = 'sending' and s.last_try < now() - interval '10 minutes')
    order by s.created_at
$$;

-- Runs every minute.
create function gmct_private.contribution_push_run()
returns void language plpgsql security definer set search_path = '' as $$
declare s gmct_private.contribution_push_settings; m record;
begin
  if not pg_try_advisory_xact_lock(hashtext('gmct_contribution_push_run')) then return; end if;
  select * into s from gmct_private.contribution_push_settings;
  delete from cron.job_run_details d using cron.job j
    where j.jobid = d.jobid and j.jobname = 'gmct-contribution-push' and d.end_time < now() - interval '3 days';

  if (s.mode = 'live' or s.test_member_id is not null) and gmct_private.contribution_push_awake() then
    -- One notice for everything entered for a member, once their newest entry has waited long enough.
    for m in select member_id from gmct_private.contribution_push_queue
        where status = 'waiting' and gmct_private.contribution_push_available(member_id)
        group by member_id having max(queued_at) <= now() - s.hold loop
      update gmct_private.contribution_push_queue q set status = 'skipped'
        where q.member_id = m.member_id and q.status = 'waiting' and not exists (
          select 1 from public.entries n where n.id::text = q.entry_id and n.member_id::text = q.member_id and n.society_id = 'gmct'
            and n.deleted is not true and n.amount > 0 and n.type::text not in ('pledge', 'harvest-pledge'));
      update gmct_private.contribution_push_queue set status = 'done' where member_id = m.member_id and status = 'waiting';
      if found then
        insert into gmct_private.contribution_push_sends (device_id)
          select id from gmct_private.contribution_push_devices where member_id = m.member_id;
      end if;
    end loop;
  end if;

  if s.public_key is null or exists (select 1 from gmct_private.contribution_push_due()) then
    perform net.http_post(url := s.function_url, body := '{}'::jsonb, timeout_milliseconds := 60000,
      headers := jsonb_build_object('Authorization', 'Bearer ' || s.function_key, 'Content-Type', 'application/json'));
  end if;
end $$;

create function gmct_private.contribution_push_test(p_member_id text)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  insert into gmct_private.contribution_push_sends (device_id, test)
    select id, true from gmct_private.contribution_push_devices where member_id = p_member_id;
  get diagnostics n = row_count;
  return n;
end $$;

-- The four functions below are for the Edge Function only.
create function public.gmct_push_allowed(p_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select function_key = p_key from gmct_private.contribution_push_settings
$$;

create function public.gmct_push_save_key(p_public text, p_private jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update gmct_private.contribution_push_settings set public_key = p_public where public_key is null;
  if found then perform vault.create_secret(p_private::text, 'contribution_push_key', 'Signs GMCT Connect phone notifications'); end if;
end $$;

create function public.gmct_push_claim()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare k text; pub text; list jsonb;
begin
  select public_key into pub from gmct_private.contribution_push_settings;
  if pub is null then return jsonb_build_object('key', null, 'sends', '[]'::jsonb); end if;
  select decrypted_secret into k from vault.decrypted_secrets where name = 'contribution_push_key';
  if k is null then raise exception 'The notification key is missing from Vault (contribution_push_key)'; end if;
  with picked as (
    select id from gmct_private.contribution_push_sends where id in (select * from gmct_private.contribution_push_due() limit 50)
      for update skip locked
  ), claimed as (
    update gmct_private.contribution_push_sends s set status = 'sending', attempts = attempts + 1, last_try = now()
      from picked where s.id = picked.id returning s.id, s.device_id
  )
  select jsonb_agg(jsonb_build_object('id', c.id, 'endpoint', d.endpoint)) into list
    from claimed c join gmct_private.contribution_push_devices d on d.id = c.device_id;
  return jsonb_build_object('key', jsonb_build_object('public', pub, 'private', k::jsonb), 'sends', coalesce(list, '[]'::jsonb));
end $$;

create function public.gmct_push_report(p_results jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in select * from jsonb_to_recordset(p_results) as x(id uuid, status int, error text) loop
    if r.status in (404, 410) then
      -- The member removed the app or blocked notices, so forget this phone.
      delete from gmct_private.contribution_push_devices where id = (select device_id from gmct_private.contribution_push_sends where id = r.id);
    else
      update gmct_private.contribution_push_sends set error = left(r.status || ' ' || r.error, 300),
        status = case when r.status between 200 and 299 then 'sent' when attempts >= 3 then 'failed' else 'ready' end where id = r.id;
    end if;
  end loop;
end $$;

-- GMCT Connect: a signed-in member turns notices on or off for the phone they are holding.
create function public.gmct_my_contribution_push(p_member_id text, p_endpoint text default null, p_on boolean default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare pub text;
begin
  if not exists (select 1 from gmct_private.my_member_ids() i where i = p_member_id) then
    raise exception 'Sign in as this member first' using errcode = '42501'; end if;
  select public_key into pub from gmct_private.contribution_push_settings;
  if pub is null or not gmct_private.contribution_push_available(p_member_id) then return jsonb_build_object('available', false); end if;
  if p_on then
    -- The server posts to this address, so allow only the browsers' own notification services.
    if p_endpoint is null or length(p_endpoint) > 1000 or p_endpoint !~
       '^https://([a-z0-9-]+[.])*(googleapis[.]com|google[.]com|push[.]services[.]mozilla[.]com|push[.]apple[.]com|notify[.]windows[.]com)/[^[:space:]]+$' then
      raise exception 'Notifications do not work in this browser' using errcode = '22023'; end if;
    -- Removing the row also drops notices still waiting for the member who had this phone before.
    delete from gmct_private.contribution_push_devices where endpoint = p_endpoint and member_id <> p_member_id;
    insert into gmct_private.contribution_push_devices (member_id, endpoint) values (p_member_id, p_endpoint) on conflict do nothing;
    delete from gmct_private.contribution_push_devices where id in (
      select id from gmct_private.contribution_push_devices where member_id = p_member_id order by created_at desc offset 10);
  elsif not p_on then
    delete from gmct_private.contribution_push_devices where member_id = p_member_id and endpoint = p_endpoint;
  end if;
  return jsonb_build_object('available', true, 'key', pub,
    'on', exists (select 1 from gmct_private.contribution_push_devices where member_id = p_member_id and endpoint = p_endpoint));
end $$;

revoke all on function gmct_private.contribution_push_available(text), gmct_private.queue_contribution_push(), gmct_private.contribution_push_due(), gmct_private.contribution_push_awake(),
  gmct_private.contribution_push_run(), gmct_private.contribution_push_test(text), public.gmct_push_allowed(text), public.gmct_push_save_key(text, jsonb), public.gmct_push_claim(),
  public.gmct_push_report(jsonb), public.gmct_my_contribution_push(text, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.gmct_push_allowed(text), public.gmct_push_save_key(text, jsonb), public.gmct_push_claim(), public.gmct_push_report(jsonb) to service_role;
grant execute on function public.gmct_my_contribution_push(text, text, boolean) to authenticated;

select cron.schedule('gmct-contribution-push', '* * * * *', 'select gmct_private.contribution_push_run()');
commit;
select 'contribution notifications installed, mode off' as result;
