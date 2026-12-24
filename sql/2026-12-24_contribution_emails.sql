-- Thank-you emails for contributions. Installing this sends nothing: mode starts as 'off'.
-- Needs the Resend key in Vault, named resend_api_key. Undo: undo.sql
--   Sample:  select gmct_private.contribution_email_test('you@example.com');
--   Try it with one member only: update gmct_private.contribution_email_settings set test_member_id = '<members.id>';
--   Go live: update gmct_private.contribution_email_settings set mode = 'live';
--   Stop:    update gmct_private.contribution_email_settings set mode = 'off';
begin;
create extension if not exists pg_net;
create extension if not exists pg_cron;

create table gmct_private.contribution_email_settings (
  id boolean primary key default true check (id),
  mode text not null default 'off' check (mode in ('off', 'live')),
  test_member_id text,                     -- while 'off', everything works for this one member
  from_address text not null,
  reply_to text not null,
  preferences_url text not null,
  hold interval not null default '30 minutes',
  daily_limit int not null default 95      -- Resend's free plan allows 100 a day; the rest wait for the next day
);
insert into gmct_private.contribution_email_settings (from_address, reply_to, preferences_url) values
  ('Ghana Methodist Church of Toronto <info@gmct-ca.org>', 'info@gmct-ca.org',
   'https://gmctattendance.netlify.app/email-preferences');

-- Members add their address in GMCT Connect and confirm it from an email. It is kept apart from members.email,
-- which decides who can sign in. The random tokens are the only thing in the links.
create table gmct_private.contribution_email_members (
  member_id text primary key,
  token uuid not null unique default gen_random_uuid(),
  email text,                                      -- confirmed
  pending_email text,
  confirm_token uuid unique,
  confirm_sent_at timestamptz,
  opted_out_at timestamptz
);

create table gmct_private.contribution_emails (
  id uuid primary key default gen_random_uuid(),   -- also Resend's idempotency key, so a retry can't send twice
  member_id text,
  kind text not null default 'thanks' check (kind in ('thanks', 'confirm', 'sample')),
  payload jsonb,                                   -- cleared once sent
  status text not null default 'ready' check (status in ('ready', 'sending', 'sent', 'failed')),
  request_id bigint,
  attempts int not null default 0,
  last_try timestamptz,
  error text,
  created_at timestamptz not null default now()
);
create index on gmct_private.contribution_emails (status);

create table gmct_private.contribution_email_queue (
  entry_id text primary key,                       -- an entry is thanked for once, ever
  member_id text not null,
  queued_at timestamptz not null default now(),
  status text not null default 'waiting' check (status in ('waiting', 'emailed', 'skipped')),
  reason text,
  email_id uuid references gmct_private.contribution_emails(id) on delete set null
);
create index on gmct_private.contribution_email_queue (status, member_id);

do $$ declare t text; begin
  foreach t in array array['contribution_email_settings', 'contribution_email_members', 'contribution_emails', 'contribution_email_queue'] loop
    execute format('alter table gmct_private.%I enable row level security', t);
    execute format('revoke all on gmct_private.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;

create function gmct_private.contribution_email_available(p_member_id text)
returns boolean language sql stable security definer set search_path = '' as $$
  select mode = 'live' or test_member_id is not distinct from p_member_id from gmct_private.contribution_email_settings
$$;

-- New GMCT contributions join the queue. A problem here must never stop the office saving an entry.
create function gmct_private.queue_contribution_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.society_id = 'gmct' and new.member_id is not null and new.amount > 0 and new.deleted is not true
     and new.type::text not in ('pledge', 'harvest-pledge')          -- a promise, not money received
     and new.date::date > (now() at time zone 'America/Toronto')::date - 14   -- not old records being loaded
     and gmct_private.contribution_email_available(new.member_id::text)
     and exists (select 1 from gmct_private.contribution_email_members where member_id = new.member_id::text and email is not null and opted_out_at is null) then
    insert into gmct_private.contribution_email_queue (entry_id, member_id)
      values (new.id::text, new.member_id::text) on conflict do nothing;
  end if;
  return null;
exception when others then
  raise warning 'Contribution email not queued: %', sqlerrm;
  return null;
end $$;
create trigger gmct_queue_contribution_email after insert on public.entries
  for each row execute function gmct_private.queue_contribution_email();

create function gmct_private.contribution_email_payload(p_to text, p_name text, p_lines jsonb, p_link text, p_test boolean)
returns jsonb language plpgsql stable set search_path = '' as $$
declare s gmct_private.contribution_email_settings; l jsonb; amount text; day text; kind text; hello text; total text;
  rows_html text := ''; rows_text text := '';
begin
  select * into s from gmct_private.contribution_email_settings;
  for l in select value from jsonb_array_elements(p_lines) loop
    amount := to_char((l ->> 'amount')::numeric, 'FM$999,999,990.00');
    day := to_char((l ->> 'date')::date, 'FMMonth FMDD, YYYY');
    kind := case l ->> 'type' when 'harvest' then 'Main Harvest' when 'day-born' then 'Kofi & Ama'
      else initcap(replace(l ->> 'type', '-', ' ')) end;
    rows_text := rows_text || format(E'%s, %s: %s\n', day, kind, amount);
    rows_html := rows_html || format('<tr><td style="padding:10px 0;border-bottom:1px solid #e5e7eb">%s<br><span style="color:#6b7280;font-size:14px">%s</span></td><td align="right" style="padding:10px 0;border-bottom:1px solid #e5e7eb"><strong>%s</strong></td></tr>',
      replace(kind, '&', '&amp;'), day, amount);
  end loop;
  if jsonb_array_length(p_lines) > 1 then
    select to_char(sum((value ->> 'amount')::numeric), 'FM$999,999,990.00') into total from jsonb_array_elements(p_lines);
    rows_text := rows_text || format(E'Total: %s\n', total);
    rows_html := rows_html || format('<tr><td style="padding:10px 0">Total</td><td align="right" style="padding:10px 0"><strong>%s</strong></td></tr>', total);
  end if;
  hello := coalesce(nullif(btrim(regexp_replace(p_name, '\s+', ' ', 'g')), ''), 'Friend');
  return jsonb_build_object(
    'from', s.from_address, 'to', jsonb_build_array(p_to), 'reply_to', s.reply_to,
    'subject', case when p_test then '[TEST] ' else '' end || 'Thank you for your contribution',
    'headers', jsonb_build_object('List-Unsubscribe', '<' || p_link || '>'),
    'text', format(E'Dear %s,\n\nThank you for your contribution to Ghana Methodist Church of Toronto. We have recorded:\n\n%s\nIf anything looks wrong, please contact the Stewards.\n\nGod bless you.\nGhana Methodist Church of Toronto\n69 Milvan Drive, North York, ON M9L 1Y8\n\nThis is not an official tax receipt.\nStop these emails: %s\n', hello, rows_text, p_link),
    'html', format('<div style="background:#f3f4f6;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#111827;font-size:16px;line-height:1.5"><div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:8px;padding:28px"><p style="margin-top:0">Dear %s,</p><p>Thank you for your contribution to Ghana Methodist Church of Toronto. We have recorded:</p><table width="100%%" cellpadding="0" cellspacing="0" style="font-size:16px">%s</table><p>If anything looks wrong, please contact the Stewards.</p><p>God bless you.<br>Ghana Methodist Church of Toronto</p><p style="color:#6b7280;font-size:13px;margin-bottom:0">69 Milvan Drive, North York, ON M9L 1Y8<br>This is not an official tax receipt.<br><a href="%s" style="color:#6b7280">Stop these emails</a></p></div></div>',
      replace(replace(replace(hello, '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), rows_html, p_link));
end $$;

create function gmct_private.contribution_email_post(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare key text; req bigint;
begin
  select decrypted_secret into key from vault.decrypted_secrets where name = 'resend_api_key';
  if coalesce(btrim(key), '') = '' then raise exception 'The Resend key is missing from Vault (resend_api_key)'; end if;
  select net.http_post(url := 'https://api.resend.com/emails', body := payload,
      headers := jsonb_build_object('Authorization', 'Bearer ' || btrim(key), 'Content-Type', 'application/json', 'Idempotency-Key', id::text),
      timeout_milliseconds := 15000) into req
    from gmct_private.contribution_emails where id = p_id;
  update gmct_private.contribution_emails
    set status = 'sending', request_id = req, attempts = attempts + 1, last_try = now() where id = p_id;
end $$;

-- Runs every minute.
create function gmct_private.contribution_email_run()
returns void language plpgsql security definer set search_path = '' as $$
declare s gmct_private.contribution_email_settings; m record; e record; r record; who record; lines jsonb; ids text[]; new_id uuid; room int;
begin
  if not pg_try_advisory_xact_lock(hashtext('gmct_contribution_email_run')) then return; end if;
  select * into s from gmct_private.contribution_email_settings;

  -- 1. What happened to the emails already handed over?
  for e in select * from gmct_private.contribution_emails where status = 'sending' for update loop
    select status_code, content, error_msg into r from net._http_response where id = e.request_id;
    if not found and e.last_try > now() - interval '5 minutes' then continue; end if;
    if r.status_code between 200 and 299 then
      update gmct_private.contribution_emails set status = 'sent', payload = null, error = null where id = e.id;
    elsif r.status_code in (400, 422) or e.created_at < now() - interval '3 days'
       -- With no answer it may have gone out, and Resend forgets the id after a day, so stop before that.
       or (r.status_code is null and e.created_at < now() - interval '20 hours') then
      update gmct_private.contribution_emails set status = 'failed', payload = null,
        error = left(coalesce(r.status_code::text || ' ' || r.content, r.error_msg, 'no answer'), 500) where id = e.id;
    else
      update gmct_private.contribution_emails set status = 'ready',
        error = left(coalesce(r.status_code::text || ' ' || r.content, r.error_msg, 'no answer'), 500) where id = e.id;
    end if;
  end loop;
  delete from cron.job_run_details d using cron.job j
    where j.jobid = d.jobid and j.jobname = 'gmct-contribution-emails' and d.end_time < now() - interval '3 days';

  if (s.mode <> 'live' and s.test_member_id is null) or extract(hour from now() at time zone 'America/Toronto') not between 8 and 20 then return; end if;
  -- Resend counts its day in UTC.
  select s.daily_limit - count(*) into room from gmct_private.contribution_emails
    where last_try >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC';
  room := least(room, 5);

  -- 2. Try again, an hour apart. The choice or address may have changed since the first try.
  update gmct_private.contribution_emails x set status = 'failed', payload = null, error = 'turned off or address changed'
    where x.status = 'ready' and x.kind <> 'sample' and not exists (select 1 from gmct_private.contribution_email_members c
      where c.member_id = x.member_id and case x.kind when 'confirm' then c.pending_email else c.email end = x.payload -> 'to' ->> 0
        and (x.kind = 'confirm' or c.opted_out_at is null));
  for e in select id from gmct_private.contribution_emails
      where status = 'ready' and kind <> 'sample' and last_try < now() - interval '1 hour' and gmct_private.contribution_email_available(member_id) order by created_at limit greatest(room, 0) loop
    perform gmct_private.contribution_email_post(e.id);
    room := room - 1;
  end loop;

  -- 3. Members whose newest entry has waited long enough get one email for everything waiting.
  for m in select member_id from gmct_private.contribution_email_queue where status = 'waiting' and gmct_private.contribution_email_available(member_id)
      group by member_id having max(queued_at) <= now() - s.hold order by min(queued_at) loop
    exit when room <= 0;
    select x.name, c.email, c.token into who from gmct_private.contribution_email_members c join public.members x on x.id::text = c.member_id
      where c.member_id = m.member_id and c.email is not null and c.opted_out_at is null;
    if not found then
      update gmct_private.contribution_email_queue set status = 'skipped', reason = 'no email or turned off' where member_id = m.member_id and status = 'waiting';
      continue;
    end if;
    -- Entries deleted, moved to another member or changed to a pledge during the wait are left out.
    update gmct_private.contribution_email_queue q set status = 'skipped', reason = 'entry removed or changed'
      where q.member_id = m.member_id and q.status = 'waiting' and not exists (
        select 1 from public.entries n where n.id::text = q.entry_id and n.member_id::text = q.member_id and n.society_id = 'gmct'
          and n.deleted is not true and n.amount > 0 and n.type::text not in ('pledge', 'harvest-pledge'));
    select jsonb_agg(jsonb_build_object('date', n.date, 'type', n.type, 'amount', n.amount) order by n.date, n.type), array_agg(q.entry_id) into lines, ids
      from gmct_private.contribution_email_queue q join public.entries n on n.id::text = q.entry_id
      where q.member_id = m.member_id and q.status = 'waiting';
    if lines is null then continue; end if;
    insert into gmct_private.contribution_emails (member_id, payload)
      values (m.member_id, gmct_private.contribution_email_payload(who.email, who.name, lines, s.preferences_url || '#' || who.token, false))
      returning id into new_id;
    update gmct_private.contribution_email_queue set status = 'emailed', email_id = new_id where entry_id = any(ids);
    perform gmct_private.contribution_email_post(new_id);
    room := room - 1;
  end loop;
end $$;

-- A sample with made-up amounts, to one address. Works while the mode is 'off' and touches no real record.
create function gmct_private.contribution_email_test(p_to text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare new_id uuid; today date := (now() at time zone 'America/Toronto')::date;
begin
  insert into gmct_private.contribution_emails (kind, payload) values ('sample', gmct_private.contribution_email_payload(p_to, 'Test Member',
    jsonb_build_array(jsonb_build_object('date', today, 'type', 'tithe', 'amount', 100), jsonb_build_object('date', today, 'type', 'thanksgiving-offering', 'amount', 25.5)),
    (select preferences_url from gmct_private.contribution_email_settings) || '#test', true)) returning id into new_id;
  perform gmct_private.contribution_email_post(new_id);
  return new_id;
end $$;

-- GMCT Connect: a signed-in member reads or changes their own choice. Nothing goes to an address until it is confirmed.
create function public.gmct_my_contribution_email(p_member_id text, p_email text default null, p_on boolean default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s gmct_private.contribution_email_settings; c gmct_private.contribution_email_members; addr text := lower(btrim(p_email)); link text; new_id uuid; tok uuid := gen_random_uuid();
begin
  if not exists (select 1 from gmct_private.my_member_ids() i where i = p_member_id) then
    raise exception 'Sign in as this member first' using errcode = '42501'; end if;
  if not gmct_private.contribution_email_available(p_member_id) then return jsonb_build_object('available', false); end if;
  select * into s from gmct_private.contribution_email_settings;
  if addr is not null then
    if length(addr) > 254 or addr !~ '^[^@[:space:]<>,;"]+@[^@[:space:]<>,;"]+[.][^@[:space:]<>,;"]+$' or addr like '%@gmct.member' then
      raise exception 'Enter a valid email address' using errcode = '22023'; end if;
    insert into gmct_private.contribution_email_members (member_id) values (p_member_id) on conflict do nothing;
    perform 1 from gmct_private.contribution_email_members where member_id = p_member_id for update;
    if (select count(*) from gmct_private.contribution_emails where member_id = p_member_id and kind = 'confirm' and created_at > now() - interval '1 day') >= 5 then
      raise exception 'Too many tries today. Please try again tomorrow.' using errcode = '54000'; end if;
    update gmct_private.contribution_email_members set pending_email = addr, confirm_token = tok, confirm_sent_at = now() where member_id = p_member_id;
    link := s.preferences_url || '#confirm=' || tok;
    insert into gmct_private.contribution_emails (member_id, kind, payload) values (p_member_id, 'confirm', jsonb_build_object(
      'from', s.from_address, 'to', jsonb_build_array(addr), 'reply_to', s.reply_to, 'subject', 'Confirm your email for GMCT Connect',
      'text', format(E'Someone signed in to GMCT Connect asked to get contribution emails from Ghana Methodist Church of Toronto at this address.\n\nIf that was you, open this link and confirm: %s\n\nThe link works for 7 days. If it was not you, ignore this email and nothing more will be sent.\n', link),
      'html', format('<div style="background:#f3f4f6;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#111827;font-size:16px;line-height:1.5"><div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:8px;padding:28px"><p style="margin-top:0">Someone signed in to GMCT Connect asked to get contribution emails from Ghana Methodist Church of Toronto at this address.</p><p><a href="%s" style="display:inline-block;background:#1d4ed8;color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">Confirm my email</a></p><p style="color:#6b7280;font-size:13px;margin-bottom:0">The link works for 7 days. If it was not you, ignore this email and nothing more will be sent.</p></div></div>', link)))
      returning id into new_id;
    perform gmct_private.contribution_email_post(new_id);
  elsif p_on is not null then
    update gmct_private.contribution_email_members set opted_out_at = case when p_on then null else coalesce(opted_out_at, now()) end where member_id = p_member_id;
  end if;
  select * into c from gmct_private.contribution_email_members where member_id = p_member_id;
  return jsonb_build_object('available', true, 'email', c.email, 'pending', c.pending_email, 'on', c.email is not null and c.opted_out_at is null);
end $$;

create function public.gmct_contribution_email_confirm(p_token uuid)
returns text language plpgsql security definer set search_path = '' as $$
begin
  update gmct_private.contribution_email_members set email = pending_email, pending_email = null, opted_out_at = null
    where confirm_token = p_token and pending_email is not null and confirm_sent_at > now() - interval '7 days';
  if found then return 'on'; end if;
  -- Pressing the button twice still says it worked.
  return case when exists (select 1 from gmct_private.contribution_email_members where confirm_token = p_token and pending_email is null and email is not null)
    then 'on' else 'unknown' end;
end $$;

-- The opt-out page. Knowing the random token is the only way in, and it gives back only on or off.
create function public.gmct_contribution_email_preference(p_token uuid, p_on boolean default null)
returns text language plpgsql security definer set search_path = '' as $$
declare off_at timestamptz;
begin
  if p_on is not null then
    update gmct_private.contribution_email_members set opted_out_at = case when p_on then null else coalesce(opted_out_at, now()) end where token = p_token;
  end if;
  select opted_out_at into off_at from gmct_private.contribution_email_members where token = p_token;
  if not found then return 'unknown'; end if;
  return case when off_at is null then 'on' else 'off' end;
end $$;

revoke all on function gmct_private.queue_contribution_email(), gmct_private.contribution_email_payload(text, text, jsonb, text, boolean),
  gmct_private.contribution_email_post(uuid), gmct_private.contribution_email_run(), gmct_private.contribution_email_test(text),
  public.gmct_contribution_email_preference(uuid, boolean), public.gmct_contribution_email_confirm(uuid),
  public.gmct_my_contribution_email(text, text, boolean), gmct_private.contribution_email_available(text) from public, anon, authenticated, service_role;
grant execute on function public.gmct_contribution_email_preference(uuid, boolean), public.gmct_contribution_email_confirm(uuid) to anon, authenticated;
grant execute on function public.gmct_my_contribution_email(text, text, boolean) to authenticated;

select cron.schedule('gmct-contribution-emails', '* * * * *', 'select gmct_private.contribution_email_run()');
commit;
select 'contribution emails installed, mode off' as result;
