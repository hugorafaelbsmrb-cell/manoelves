#!/bin/bash
# Instala o cron (pg_cron, a cada 5 min) dos lembretes push da agenda.
# O hook agenda-reminders decide o que enviar pelo horário de São Paulo:
# 08h (agenda do dia), 12h (conferência), 20h (resumo) e X min antes de cada horário.
#
# Uso (na VPS, como root):
#   APP_URL="http://209.50.229.117:3001" bash /opt/manoelves/vps-scripts/agenda-reminders-cron.sh
set -e
APP_URL="${APP_URL:-http://209.50.229.117:3001}"

docker exec -i supabase-db psql -U postgres -d postgres <<SQL
-- Garante as colunas (idempotente) caso a migration ainda não tenha rodado.
alter table public.integration_settings
  add column if not exists agenda_reminders_enabled boolean not null default true,
  add column if not exists agenda_morning_time text not null default '08:00',
  add column if not exists agenda_noon_time text not null default '12:00',
  add column if not exists agenda_summary_time text not null default '20:00',
  add column if not exists appointment_reminder_minutes_before integer not null default 60;

do \$\$
declare
  secret text;
begin
  select internal_hooks_secret into secret from integration_settings limit 1;
  if secret is null or secret = '' then
    raise exception 'internal_hooks_secret nao configurado em integration_settings';
  end if;

  if exists (select 1 from cron.job where jobname = 'agenda-reminders') then
    perform cron.unschedule('agenda-reminders');
  end if;

  perform cron.schedule(
    'agenda-reminders',
    '*/5 * * * *',
    format(
      'select net.http_post(url := %L, headers := %L::jsonb);',
      '${APP_URL}/api/public/hooks/agenda-reminders?secret=' || secret,
      '{"Content-Type": "application/json"}'
    )
  );
end \$\$;

select jobname, schedule from cron.job order by jobid;
SQL
