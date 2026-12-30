-- Removes the phone notifications. Members' contributions and the emails are not touched.
begin;
select cron.unschedule('gmct-contribution-push');
drop trigger gmct_queue_contribution_push on public.entries;
drop function public.gmct_my_contribution_push(text, text, boolean), public.gmct_push_report(jsonb), public.gmct_push_claim(),
  public.gmct_push_allowed(text), public.gmct_push_save_key(text, jsonb), gmct_private.contribution_push_test(text), gmct_private.contribution_push_run(),
  gmct_private.contribution_push_due(), gmct_private.contribution_push_awake(), gmct_private.queue_contribution_push(), gmct_private.contribution_push_available(text);
drop table gmct_private.contribution_push_sends, gmct_private.contribution_push_queue, gmct_private.contribution_push_devices,
  gmct_private.contribution_push_settings;
delete from vault.secrets where name = 'contribution_push_key';
commit;
select 'contribution notifications removed' as result;
