import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { addDays, addMinutes, format, isSameDay, startOfDay } from "date-fns";
import { ptBR } from "date-fns/locale";
import { ArrowLeft, Check, Copy, QrCode, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { sendBookingConfirmation } from "@/lib/wapi.functions";
import { requestClientOtp, verifyClientOtp } from "@/lib/client-auth.functions";
import { createPublicBooking, confirmBookingPayment } from "@/lib/booking.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { brl, minutesLabel } from "@/lib/format";

const searchSchema = z.object({
  comboId: z.string().optional(),
  serviceId: z.string().optional(),
  serviceIds: z.string().optional(),
});

export const Route = createFileRoute("/$slug_/agendar")({
  validateSearch: (s) => searchSchema.parse(s),
  head: () => ({ meta: [{ title: "Agendar — Mano Elves" }] }),
  component: BookingPage,
});

interface Selection {
  name: string;
  totalMinutes: number;
  totalCents: number;
  comboId?: string;
  serviceIds: string[];
}

function BookingPage() {
  const { slug } = Route.useParams();
  const { comboId, serviceId, serviceIds } = Route.useSearch();
  const navigate = useNavigate();
  const askOtp = useServerFn(requestClientOtp);
  const checkOtp = useServerFn(verifyClientOtp);
  const createBooking = useServerFn(createPublicBooking);
  const confirmPayment = useServerFn(confirmBookingPayment);

  const [step, setStep] = useState<"date" | "form" | "otp" | "pix" | "done">("date");
  const [selectedDate, setSelectedDate] = useState(() => startOfDay(new Date()));
  const [selectedSlot, setSelectedSlot] = useState<Date | null>(null);
  const [clientName, setClientName] = useState("");
  const [clientWhatsapp, setClientWhatsapp] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [otpLoading, setOtpLoading] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otpReused, setOtpReused] = useState(false);
  const [hasToken, setHasToken] = useState<boolean>(
    () => typeof window !== "undefined" && !!localStorage.getItem("client_token"),
  );

  const { data: barber } = useQuery({
    queryKey: ["barber", slug],
    queryFn: async () => {
      const { data } = await supabase
        .from("profiles")
        .select("id, full_name, slug, avatar_url")
        .eq("slug", slug)
        .maybeSingle();
      return data;
    },
  });

  const { data: shop } = useQuery({
    queryKey: ["barbershop"],
    queryFn: async () => {
      const { data } = await supabase.from("barbershop").select("*").limit(1).single();
      return data;
    },
  });

  const { data: selection } = useQuery<Selection | null>({
    queryKey: ["selection", comboId, serviceId, serviceIds],
    enabled: !!(comboId || serviceId || serviceIds),
    queryFn: async () => {
      if (comboId) {
        const { data: combo } = await supabase
          .from("combos")
          .select(
            "id, name, price_cents, combo_services(service_id, services(id, duration_minutes))",
          )
          .eq("id", comboId)
          .maybeSingle();
        if (!combo) return null;
        const items = combo.combo_services ?? [];
        return {
          name: combo.name,
          totalCents: combo.price_cents,
          totalMinutes: items.reduce(
            (s, cs) =>
              s + ((cs.services as { duration_minutes?: number } | null)?.duration_minutes ?? 0),
            0,
          ),
          comboId: combo.id,
          serviceIds: items.map((cs) => cs.service_id),
        };
      }
      const idList = serviceIds
        ? serviceIds.split(",").filter(Boolean)
        : serviceId
          ? [serviceId]
          : [];
      if (idList.length === 0) return null;
      const { data: svcs } = await supabase
        .from("services")
        .select("id, name, duration_minutes, price_cents")
        .in("id", idList);
      if (!svcs?.length) return null;
      return {
        name: svcs.map((s) => s.name).join(" + "),
        totalCents: svcs.reduce((s, x) => s + x.price_cents, 0),
        totalMinutes: svcs.reduce((s, x) => s + x.duration_minutes, 0),
        serviceIds: svcs.map((s) => s.id),
      };
    },
  });

  const { data: workingHours } = useQuery({
    queryKey: ["wh", barber?.id],
    enabled: !!barber?.id,
    queryFn: async () => {
      const { data } = await supabase
        .from("working_hours")
        .select("weekday, start_time, end_time")
        .eq("barber_id", barber!.id);
      return data ?? [];
    },
  });

  const { data: buffer } = useQuery({
    queryKey: ["buffer", barber?.id],
    enabled: !!barber?.id,
    queryFn: async () => {
      const { data } = await supabase
        .from("buffer_settings")
        .select("buffer_minutes")
        .eq("barber_id", barber!.id)
        .maybeSingle();
      return data?.buffer_minutes ?? 10;
    },
  });

  const dayStart = startOfDay(selectedDate);
  const dayEnd = addDays(dayStart, 1);
  const { data: dayAppointments } = useQuery({
    queryKey: ["appts", barber?.id, dayStart.toISOString()],
    enabled: !!barber?.id,
    queryFn: async () => {
      const { data } = await supabase
        .from("appointments")
        .select("start_at, end_at, status")
        .eq("barber_id", barber!.id)
        .gte("start_at", dayStart.toISOString())
        .lt("start_at", dayEnd.toISOString())
        .in("status", ["pending_payment", "confirmed"]);
      return data ?? [];
    },
  });

  const days = useMemo(
    () => Array.from({ length: 14 }, (_, i) => addDays(startOfDay(new Date()), i)),
    [],
  );

  const slots = useMemo(() => {
    if (!selection || !workingHours) return [] as Date[];
    const weekday = selectedDate.getDay();
    const windows = workingHours.filter((w) => w.weekday === weekday);
    if (windows.length === 0) return [];
    // Horários exibidos de 30 em 30 minutos (09:00, 09:30, 10:00, ...),
    // coerente com a grade de disponibilidade configurada no perfil do barbeiro.
    const stepMin = 30;
    const totalMin = selection.totalMinutes + (buffer ?? 10);
    const result: Date[] = [];
    for (const w of windows) {
      const [sh, sm] = w.start_time.split(":").map(Number);
      const [eh, em] = w.end_time.split(":").map(Number);
      const start = new Date(selectedDate);
      start.setHours(sh, sm, 0, 0);
      const end = new Date(selectedDate);
      end.setHours(eh, em, 0, 0);
      for (let t = start; addMinutes(t, totalMin) <= end; t = addMinutes(t, stepMin)) {
        const slotEnd = addMinutes(t, totalMin);
        const conflict = (dayAppointments ?? []).some((a) => {
          const aS = new Date(a.start_at);
          const aE = new Date(a.end_at);
          return t < aE && slotEnd > aS;
        });
        if (!conflict && t > new Date()) result.push(new Date(t));
      }
    }
    return result;
  }, [selection, workingHours, selectedDate, buffer, dayAppointments]);

  useEffect(() => {
    setSelectedSlot(null);
  }, [selectedDate]);

  // Se hoje não tem mais horários disponíveis, avança para o próximo dia útil
  useEffect(() => {
    if (!workingHours || !selection) return;
    if (slots.length > 0) return;
    if (!isSameDay(selectedDate, startOfDay(new Date()))) return;
    const next = days.slice(1).find((d) => workingHours.some((w) => w.weekday === d.getDay()));
    if (next) setSelectedDate(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workingHours, selection, slots.length]);

  // Envia o código de acesso quando o passo exige (OTP do agendamento
  // ou área do cliente após concluir). Quem já tem token não precisa.
  useEffect(() => {
    if ((step !== "otp" && step !== "done") || otpSent || !clientWhatsapp || hasToken) return;
    setOtpSent(true);
    askOtp({ data: { phone: clientWhatsapp } })
      .then((r) => setOtpReused(r.reused))
      .catch((e) => {
        console.warn("Falha ao enviar OTP:", e);
        setOtpSent(false);
      });
  }, [step, otpSent, clientWhatsapp, askOtp, hasToken]);

  async function confirmOtp(e: React.FormEvent) {
    e.preventDefault();
    if (otpCode.length !== 6) return;
    setOtpLoading(true);
    try {
      const res = await checkOtp({ data: { phone: clientWhatsapp, code: otpCode } });
      localStorage.setItem("client_token", res.token);
      setHasToken(true);
      toast.success("Acesso liberado!");
      navigate({ to: "/cliente" });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Código inválido");
    } finally {
      setOtpLoading(false);
    }
  }

  // Verifica o código e, com o token obtido, cria o agendamento.
  async function confirmAndBook(e: React.FormEvent) {
    e.preventDefault();
    if (otpCode.length !== 6) return;
    setOtpLoading(true);
    try {
      const res = await checkOtp({ data: { phone: clientWhatsapp, code: otpCode } });
      localStorage.setItem("client_token", res.token);
      setHasToken(true);
      await submitBooking(res.token);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Código inválido");
    } finally {
      setOtpLoading(false);
    }
  }

  // Criação validada no SERVIDOR (createPublicBooking): token obrigatório,
  // rate limit, conflito de horário e preço/duração recalculados.
  async function submitBooking(token: string) {
    if (!barber || !selection || !selectedSlot) return;
    setSubmitting(true);
    try {
      const r = await createBooking({
        data: {
          barberId: barber.id,
          clientName,
          clientWhatsapp,
          startAt: selectedSlot.toISOString(),
          serviceIds: selection.serviceIds,
          comboId: selection.comboId,
          token,
        },
      });
      setCreatedId(r.id);

      if (r.requiresPix) {
        setStep("pix");
      } else {
        await sendConfirmation(r.id, token);
        setStep("done");
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Erro ao agendar";
      // Sessão/token inválido → volta para o passo OTP.
      if (msg.includes("Sessão") || msg.includes("Token") || msg.includes("código")) {
        localStorage.removeItem("client_token");
        setHasToken(false);
        setOtpSent(false);
        setOtpCode("");
        setStep("otp");
      }
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  }

  async function simulatePixPaid() {
    if (!createdId || !selectedSlot) return;
    await confirmPayment({ data: { appointmentId: createdId } });
    const token = localStorage.getItem("client_token") ?? "";
    await sendConfirmation(createdId, token);
    toast.success("Pagamento aprovado (simulado).");
    setStep("done");
  }

  // O log em messages_log é feito pela própria server fn (wapi.functions).
  async function sendConfirmation(apptId: string, token: string) {
    try {
      await sendBookingConfirmation({ data: { appointmentId: apptId, token } });
    } catch (e) {
      console.warn("Falha ao enviar WhatsApp:", e);
    }
  }

  const pixCode = useMemo(
    () =>
      `00020126360014BR.GOV.BCB.PIX0114${shop?.pix_key ?? "manoelves@pix"}5204000053039865802BR5913MANO ELVES6009SAO PAULO62070503***6304ABCD`,
    [shop?.pix_key],
  );

  if (!selection) {
    return (
      <div className="dark flex min-h-dvh items-center justify-center bg-background text-muted-foreground">
        Selecione um combo ou serviço.
      </div>
    );
  }

  return (
    <div className="dark min-h-dvh bg-background text-foreground">
      <header
        className="border-b border-border/40"
        style={{
          // Recuo da área segura (notch/status bar) no iPhone e Android.
          paddingTop: "env(safe-area-inset-top)",
        }}
      >
        <div className="mx-auto flex max-w-xl items-center justify-between px-5 py-4">
          <Link
            to="/$slug"
            params={{ slug }}
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Voltar
          </Link>
          <p className="text-xs text-muted-foreground">{barber?.full_name}</p>
        </div>
      </header>

      <div className="mx-auto max-w-xl px-5 py-6">
        <div className="rounded-lg border border-border bg-card p-4">
          <p className="text-xs uppercase tracking-wider text-muted-foreground">
            Você está agendando
          </p>
          <div className="mt-1 flex items-center justify-between">
            <p className="font-display text-xl tracking-wide">{selection.name}</p>
            <p className="font-display text-xl">{brl(selection.totalCents)}</p>
          </div>
          <p className="text-xs text-muted-foreground">
            Duração: {minutesLabel(selection.totalMinutes)}
            {buffer ? ` (+${buffer}min de preparo)` : ""}
          </p>
        </div>

        {step === "date" && (
          <>
            <h3 className="mt-6 font-display text-lg tracking-wider">Escolha o dia</h3>
            <div className="mt-3 flex gap-2 overflow-x-auto pb-2">
              {days.map((d) => {
                const active = isSameDay(d, selectedDate);
                return (
                  <button
                    key={d.toISOString()}
                    onClick={() => setSelectedDate(d)}
                    className={`flex min-w-[64px] flex-col items-center rounded-lg border px-3 py-2 text-xs ${
                      active
                        ? "border-foreground bg-foreground text-background"
                        : "border-border text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <span className="uppercase">{format(d, "EEE", { locale: ptBR })}</span>
                    <span className="font-display text-xl">{format(d, "dd")}</span>
                  </button>
                );
              })}
            </div>

            <h3 className="mt-6 font-display text-lg tracking-wider">Horários disponíveis</h3>
            {slots.length === 0 ? (
              <div className="mt-3 space-y-3 rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                <p>Nenhum horário disponível neste dia.</p>
                {barber && (
                  <WaitlistJoin
                    barberId={barber.id}
                    period={format(selectedDate, "EEEE", { locale: ptBR })}
                  />
                )}
              </div>
            ) : (
              <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4">
                {slots.map((s) => (
                  <button
                    key={s.toISOString()}
                    onClick={() => {
                      setSelectedSlot(s);
                      setStep("form");
                    }}
                    className="rounded-lg border border-border py-2 text-sm hover:border-foreground"
                  >
                    {format(s, "HH:mm")}
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {step === "form" && selectedSlot && (
          <>
            <button
              onClick={() => setStep("date")}
              className="mt-6 text-xs text-muted-foreground hover:text-foreground"
            >
              ← Trocar horário
            </button>
            <div className="mt-2 rounded-lg border border-border bg-card p-3 text-sm">
              <span className="text-muted-foreground">Horário:</span>{" "}
              <span className="font-medium">
                {format(selectedSlot, "EEEE, dd 'de' MMMM 'às' HH:mm", { locale: ptBR })}
              </span>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const token = localStorage.getItem("client_token");
                if (token) {
                  void submitBooking(token);
                } else {
                  // Sem token: exige confirmação do WhatsApp antes de agendar.
                  setOtpSent(false);
                  setOtpCode("");
                  setStep("otp");
                }
              }}
              className="mt-6 space-y-4"
            >
              <div className="space-y-1.5">
                <Label htmlFor="name">Seu nome</Label>
                <Input
                  id="name"
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  required
                  maxLength={120}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wpp">WhatsApp (com DDD)</Label>
                <Input
                  id="wpp"
                  value={clientWhatsapp}
                  onChange={(e) => setClientWhatsapp(e.target.value)}
                  required
                  maxLength={20}
                  placeholder="(11) 91234-5678"
                />
              </div>
              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? "Enviando..." : "Confirmar agendamento"}
              </Button>
            </form>
          </>
        )}

        {step === "otp" && (
          <div className="mt-6 space-y-4">
            <button
              onClick={() => setStep("form")}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              ← Voltar
            </button>
            <div className="rounded-xl border border-primary/40 bg-primary/5 p-6">
              <div className="flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-primary" />
                <h3 className="font-display text-lg tracking-wide">Confirme seu WhatsApp</h3>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {otpReused
                  ? "Você já possui um código válido enviado recentemente. Digite-o abaixo."
                  : `Enviamos um código de 6 dígitos no WhatsApp ${clientWhatsapp} para confirmar que é você.`}
              </p>
              <form onSubmit={confirmAndBook} className="mt-4 space-y-3">
                <Input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="••••••"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                  className="text-center text-lg tracking-[0.5em]"
                  required
                />
                <Button
                  type="submit"
                  className="w-full"
                  disabled={otpLoading || otpCode.length !== 6}
                >
                  {otpLoading ? "Verificando..." : "Verificar e agendar"}
                </Button>
              </form>
              <button
                type="button"
                onClick={() => {
                  setOtpSent(false);
                  setOtpCode("");
                }}
                className="mt-2 w-full text-center text-[11px] text-muted-foreground hover:text-foreground"
              >
                Não recebi — reenviar código
              </button>
            </div>
          </div>
        )}

        {step === "pix" && (
          <div className="mt-6 rounded-xl border border-border bg-card p-6 text-center">
            <QrCode className="mx-auto h-10 w-10" />
            <h3 className="mt-3 font-display text-xl tracking-wider">
              Pague o sinal para garantir
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {brl(shop?.no_show_deposit_cents ?? 2000)} de sinal — descontado no atendimento.
            </p>
            <div className="mt-4 break-all rounded-md border border-border bg-background p-3 text-left text-[10px] text-muted-foreground">
              {pixCode}
            </div>
            <Button
              variant="secondary"
              className="mt-3 w-full"
              onClick={() => {
                navigator.clipboard.writeText(pixCode);
                toast.success("Pix copiado!");
              }}
            >
              <Copy className="mr-2 h-4 w-4" /> Copiar Pix
            </Button>
            <Button onClick={simulatePixPaid} className="mt-2 w-full">
              <Check className="mr-2 h-4 w-4" /> Simular pagamento aprovado
            </Button>
            <p className="mt-3 text-[10px] text-muted-foreground">
              {/* TODO: integrar provedor Pix real (Mercado Pago / Asaas) */}
              Pix integrado em produção via provedor (mock para demo).
            </p>
          </div>
        )}

        {step === "done" && selectedSlot && (
          <div className="mt-6 space-y-4">
            <div className="rounded-xl border border-border bg-card p-6 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-success text-success-foreground">
                <Check className="h-6 w-6" />
              </div>
              <h3 className="mt-3 font-display text-2xl tracking-wider">Agendamento confirmado!</h3>
              <p className="mt-2 text-sm text-muted-foreground">
                {format(selectedSlot, "EEEE, dd 'de' MMMM 'às' HH:mm", { locale: ptBR })}
              </p>
            </div>

            <div className="rounded-xl border border-primary/40 bg-primary/5 p-6">
              <div className="flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-primary" />
                <h4 className="font-display text-lg tracking-wide">Acesse sua área de cliente</h4>
              </div>
              {hasToken ? (
                <Button className="mt-4 w-full" onClick={() => navigate({ to: "/cliente" })}>
                  Entrar na minha área
                </Button>
              ) : (
                <>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {otpReused
                      ? "Você já possui um código válido enviado recentemente. Digite-o abaixo."
                      : `Enviamos um código de 6 dígitos no WhatsApp ${clientWhatsapp}. Válido por 48 horas.`}
                  </p>
                  <form onSubmit={confirmOtp} className="mt-4 space-y-3">
                    <Input
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      placeholder="••••••"
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                      className="text-center text-lg tracking-[0.5em]"
                      required
                    />
                    <Button
                      type="submit"
                      className="w-full"
                      disabled={otpLoading || otpCode.length !== 6}
                    >
                      {otpLoading ? "Verificando..." : "Entrar na minha área"}
                    </Button>
                  </form>
                  <button
                    type="button"
                    onClick={() => {
                      setOtpSent(false);
                      setOtpCode("");
                    }}
                    className="mt-2 w-full text-center text-[11px] text-muted-foreground hover:text-foreground"
                  >
                    Não recebi — reenviar código
                  </button>
                </>
              )}
            </div>

            <Link
              to="/$slug"
              params={{ slug }}
              className="block text-center text-xs text-muted-foreground underline"
            >
              Voltar para a página do barbeiro
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

function WaitlistJoin({ barberId, period }: { barberId: string; period: string }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [sent, setSent] = useState(false);

  async function join() {
    if (!name || !phone) {
      toast.error("Preencha nome e WhatsApp");
      return;
    }
    const { error } = await supabase.from("waitlist").insert({
      barber_id: barberId,
      client_name: name,
      client_whatsapp: phone,
      preferred_period: period,
    });
    if (error) return toast.error(error.message);
    setSent(true);
    toast.success("Você está na fila! Avisaremos por WhatsApp.");
  }

  if (sent) {
    return <p className="text-xs text-foreground">✓ Adicionado à fila de espera.</p>;
  }

  return (
    <div className="space-y-2 text-left">
      <p className="text-xs">Entre na fila — avisamos se vagar:</p>
      <Input placeholder="Seu nome" value={name} onChange={(e) => setName(e.target.value)} />
      <Input placeholder="WhatsApp" value={phone} onChange={(e) => setPhone(e.target.value)} />
      <Button size="sm" className="w-full" onClick={join}>
        Entrar na fila
      </Button>
    </div>
  );
}
