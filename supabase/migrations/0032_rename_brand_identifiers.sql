-- Keep deployed pg_cron jobs aligned with the MeAau brand rename.
-- Historical jobs may already exist in production even though earlier
-- migrations now use the new names for fresh databases.

create extension if not exists pg_cron;

do $$
declare
  legacy_prefix text := concat('me', 'au_');
  job record;
begin
  for job in
    select jobname from cron.job where jobname like legacy_prefix || '%'
  loop
    perform cron.unschedule(job.jobname);
  end loop;
end $$;

do $$
begin
  perform cron.unschedule('meaau_expire_stale_rows');
exception when others then null;
end $$;

do $$
begin
  perform cron.unschedule('meaau_autopool_safety_net');
exception when others then null;
end $$;

do $$
begin
  perform cron.unschedule('meaau_publish_due_commutes');
exception when others then null;
end $$;

select cron.schedule(
  'meaau_expire_stale_rows',
  '* * * * *',
  $$ select public.expire_stale_rows(); $$
);

select cron.schedule(
  'meaau_autopool_safety_net',
  '* * * * *',
  $$ select public.run_autopool_matching(); $$
);

select cron.schedule(
  'meaau_publish_due_commutes',
  '* * * * *',
  $$ select public.publish_due_commutes(); $$
);
