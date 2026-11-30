-- Lembretes automáticos da agenda via push.
-- Horários no fuso America/Sao_Paulo (o hook faz a conversão).
ALTER TABLE public.integration_settings
  ADD COLUMN IF NOT EXISTS agenda_reminders_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS agenda_morning_time text NOT NULL DEFAULT '08:00',
  ADD COLUMN IF NOT EXISTS agenda_noon_time text NOT NULL DEFAULT '12:00',
  ADD COLUMN IF NOT EXISTS agenda_summary_time text NOT NULL DEFAULT '20:00',
  ADD COLUMN IF NOT EXISTS appointment_reminder_minutes_before integer NOT NULL DEFAULT 60;

-- Busca rápida dos agendamentos na janela do lembrete "X minutos antes".
CREATE INDEX IF NOT EXISTS appointments_start_at_idx ON public.appointments (start_at);
-- Idempotência dos lembretes: o hook consulta push_logs pela tag.
CREATE INDEX IF NOT EXISTS push_logs_tag_idx ON public.push_logs (tag);
