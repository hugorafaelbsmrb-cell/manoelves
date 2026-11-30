import { createFileRoute } from "@tanstack/react-router";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import {
  notifyAgendaMorning,
  notifyAgendaNoon,
  notifyAgendaSummary,
  notifyAppointmentSoon,
} from "@/lib/push.server";

/**
 * Cron (pg_cron, a cada 5 min) — lembretes push da agenda para dono e equipe:
 *  - 08h: agenda do dia (quantidade + valor + primeiro horário)
 *  - 12h: conferência dos agendamentos restantes
 *  - 20h: resumo do dia (agendamentos e valores)
 *  - X minutos antes de cada horário: lembrete do agendamento
 *
 * Horários salvos em integration_settings são interpretados no fuso de
 * São Paulo. Protegido por secret (mesmo padrão do birthday-notify):
 *  - Exige ?secret=<internal_hooks_secret> ou header x-webhook-secret.
 */

const TZ = "America/Sao_Paulo";
// Brasil não usa mais horário de verão: offset fixo de -03:00.
const SP_OFFSET = "-03:00";

type AgendaSettings = {
  agenda_reminders_enabled: boolean;
  agenda_morning_time: string;
  agenda_noon_time: string;
  agenda_summary_time: string;
  appointment_reminder_minutes_before: number;
  internal_hooks_secret: string | null;
};

type ApptRow = {
  id: string;
  client_name: string;
  start_at: string;
  status: string;
  total_cents: number;
  barber_id: string;
};

/** Data (YYYY-MM-DD) e minutos desde a meia-noite no fuso de São Paulo. */
function spClock(now: Date): { dateKey: string; minutes: number } {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts: Record<string, string> = {};
  for (const p of fmt.formatToParts(now)) parts[p.type] = p.value;
  return {
    dateKey: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

/** "HH:MM" → minutos desde a meia-noite (fallback em caso de valor inválido). */
function parseTime(value: string | null | undefined, fallback: string): number {
  const raw = (value ?? "").trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw);
  const [fh, fm] = fallback.split(":").map(Number);
  if (!match) return fh * 60 + fm;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 23 || m > 59) return fh * 60 + fm;
  return h * 60 + m;
}

function dayBounds(dateKey: string): { startIso: string; endIso: string } {
  const start = new Date(`${dateKey}T00:00:00${SP_OFFSET}`);
  return {
    startIso: start.toISOString(),
    endIso: new Date(start.getTime() + 86_400_000).toISOString(),
  };
}

function timeLabel(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString("pt-BR", {
      timeZone: TZ,
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

/** Tags já registradas em push_logs (idempotência dos lembretes). */
async function tagsAlreadySent(tags: string[]): Promise<Set<string>> {
  if (tags.length === 0) return new Set();
  const { data } = await supabaseAdmin.from("push_logs").select("tag").in("tag", tags);
  return new Set((data ?? []).map((r) => r.tag).filter((t): t is string => Boolean(t)));
}

/** Tag do lembrete "X min antes" — muda quando o agendamento é remarcado. */
function soonTag(a: ApptRow): string {
  return `appt-soon-${a.id}-${new Date(a.start_at).getTime()}`;
}

async function runAgendaReminders() {
  const { data: rawSettings, error } = await supabaseAdmin
    .from("integration_settings")
    .select(
      "agenda_reminders_enabled, agenda_morning_time, agenda_noon_time, agenda_summary_time, appointment_reminder_minutes_before, internal_hooks_secret",
    )
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!rawSettings) return { skipped: "no-settings" };

  const settings = rawSettings as unknown as AgendaSettings;
  if (!settings.agenda_reminders_enabled) return { skipped: "disabled" };

  const now = new Date();
  const { dateKey, minutes } = spClock(now);
  const { startIso, endIso } = dayBounds(dateKey);

  const { data: dayRows } = await supabaseAdmin
    .from("appointments")
    .select("id, client_name, start_at, status, total_cents, barber_id")
    .gte("start_at", startIso)
    .lt("start_at", endIso)
    .order("start_at");
  const appts = (dayRows ?? []) as unknown as ApptRow[];

  const active = appts.filter((a) => a.status !== "cancelled");
  const expectedCents = active
    .filter((a) => a.status !== "no_show")
    .reduce((sum, a) => sum + (a.total_cents ?? 0), 0);
  const completed = appts.filter((a) => a.status === "completed");
  const missed = appts.filter((a) => a.status === "cancelled" || a.status === "no_show");

  const morningAt = parseTime(settings.agenda_morning_time, "08:00");
  const noonAt = parseTime(settings.agenda_noon_time, "12:00");
  const summaryAt = parseTime(settings.agenda_summary_time, "20:00");
  const leadMinutes = Math.min(
    720,
    Math.max(5, settings.appointment_reminder_minutes_before ?? 60),
  );

  const result: Record<string, unknown> = { dateKey };

  // 08h — agenda do dia (janela de 90 min para tolerar reinício do app).
  if (minutes >= morningAt && minutes < morningAt + 90) {
    const tag = `agenda-morning-${dateKey}`;
    if ((await tagsAlreadySent([tag])).has(tag)) {
      result.morning = "already-sent";
    } else {
      const first = active[0] ?? null;
      result.morning = await notifyAgendaMorning({
        dateKey,
        activeCount: active.length,
        expectedCents,
        first: first ? { time: timeLabel(first.start_at), clientName: first.client_name } : null,
      });
    }
  }

  // 12h — conferir o que ainda falta hoje.
  if (minutes >= noonAt && minutes < noonAt + 60) {
    const tag = `agenda-noon-${dateKey}`;
    const remaining = active.filter(
      (a) => a.status !== "no_show" && new Date(a.start_at).getTime() > now.getTime(),
    );
    if ((await tagsAlreadySent([tag])).has(tag)) {
      result.noon = "already-sent";
    } else {
      const next = remaining[0] ?? null;
      result.noon = await notifyAgendaNoon({
        dateKey,
        remainingCount: remaining.length,
        remainingCents: remaining.reduce((sum, a) => sum + (a.total_cents ?? 0), 0),
        next: next ? { time: timeLabel(next.start_at), clientName: next.client_name } : null,
      });
    }
  }

  // 20h — resumo do dia.
  if (minutes >= summaryAt && minutes < summaryAt + 60) {
    const tag = `agenda-summary-${dateKey}`;
    if ((await tagsAlreadySent([tag])).has(tag)) {
      result.summary = "already-sent";
    } else {
      result.summary = await notifyAgendaSummary({
        dateKey,
        activeCount: active.length,
        expectedCents,
        completedCount: completed.length,
        completedCents: completed.reduce((sum, a) => sum + (a.total_cents ?? 0), 0),
        cancelledCount: missed.length,
      });
    }
  }

  // X minutos antes de cada agendamento (janela de 5 min até o lead configurado).
  const windowStartIso = new Date(now.getTime() + 5 * 60_000).toISOString();
  const windowEndIso = new Date(now.getTime() + leadMinutes * 60_000).toISOString();
  const { data: soonRows } = await supabaseAdmin
    .from("appointments")
    .select("id, client_name, start_at, status, total_cents, barber_id")
    .gte("start_at", windowStartIso)
    .lte("start_at", windowEndIso)
    .in("status", ["confirmed", "pending_payment"])
    .order("start_at");
  const soon = (soonRows ?? []) as unknown as ApptRow[];

  let soonSent = 0;
  if (soon.length > 0) {
    const already = await tagsAlreadySent(soon.map(soonTag));
    const barberIds = [...new Set(soon.map((a) => a.barber_id))];
    const { data: profiles } = await supabaseAdmin
      .from("profiles")
      .select("id, full_name")
      .in("id", barberIds);
    const nameById = new Map((profiles ?? []).map((p) => [p.id, p.full_name ?? "Barbeiro"]));

    for (const a of soon) {
      if (already.has(soonTag(a))) continue;
      soonSent += await notifyAppointmentSoon({
        id: a.id,
        startAt: a.start_at,
        barberId: a.barber_id,
        clientName: a.client_name,
        timeLabel: timeLabel(a.start_at),
        barberName: nameById.get(a.barber_id) ?? "Barbeiro",
      });
    }
  }

  return { ...result, appointments: appts.length, soon: soon.length, soonSent };
}

export const Route = createFileRoute("/api/public/hooks/agenda-reminders")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const url = new URL(request.url);
        const { data: settings } = await supabaseAdmin
          .from("integration_settings")
          .select("internal_hooks_secret")
          .limit(1)
          .maybeSingle();

        // Secret obrigatório quando configurado — impede disparo externo do hook.
        if (settings?.internal_hooks_secret) {
          const provided =
            url.searchParams.get("secret") ?? request.headers.get("x-webhook-secret");
          if (provided !== settings.internal_hooks_secret) {
            return new Response("unauthorized", { status: 401 });
          }
        }

        try {
          const res = await runAgendaReminders();
          // Visível no `pm2 logs manoelves` para conferir o que o cron disparou.
          console.log("[agenda-reminders]", JSON.stringify(res));
          return Response.json({ ok: true, ...res });
        } catch (e) {
          return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "erro" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }
      },
    },
  },
});
