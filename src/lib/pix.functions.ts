import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { normalizeWapiNumber, wapiSendText } from "@/lib/wapi.functions";

// ============================================================
// Envio de cobrança PIX via WhatsApp SEM gateway.
// Usa a CHAVE PIX cadastrada nas configurações
// (integration_settings.pix_key) — a W-API envia a chave como
// texto para o cliente fazer o Pix direto para a barbearia.
// A infra de Mercado Pago (payments.functions) fica pronta,
// porém inativa — não é chamada pelo fluxo da comanda.
// ============================================================

function brl(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

/** Chave PIX cadastrada pelo dono (pública por natureza). */
export const getPixKey = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<{ key: string }> => {
    const { data } = await supabaseAdmin
      .from("integration_settings")
      .select("pix_key")
      .limit(1)
      .maybeSingle();
    return { key: data?.pix_key ?? "" };
  });

function pixMessage(
  firstName: string,
  shopName: string,
  valor: string,
  invoice: string,
  pixKey: string,
) {
  return (
    `Olá, ${firstName}! ✂️\n` +
    `Aqui está o PIX da sua comanda *${invoice}* na ${shopName}.\n\n` +
    `Valor: *${valor}*\n\n` +
    `Abra o app do seu banco em *Pix* e envie para a chave abaixo. Pronto! 🚀\n\n` +
    `*Chave PIX:*\n` +
    "```" +
    `\n${pixKey}\n` +
    "```"
  );
}

/** Envia a chave PIX cadastrada para o WhatsApp do cliente da comanda. */
export const sendPixKeyWhatsApp = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ orderId: z.string().uuid() }).parse(d))
  .handler(async ({ data }): Promise<{ ok: boolean; skipped?: string }> => {
    const { data: order, error } = await supabaseAdmin
      .from("orders")
      .select("id, client_name, client_whatsapp, total_cents, invoice_number")
      .eq("id", data.orderId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!order) throw new Error("Comanda não encontrada");
    if (!order.client_whatsapp) return { ok: false, skipped: "sem telefone" };

    const { data: settings } = await supabaseAdmin
      .from("integration_settings")
      .select("pix_key")
      .limit(1)
      .maybeSingle();
    const pixKey = settings?.pix_key?.trim();
    if (!pixKey) {
      throw new Error("Chave PIX não cadastrada. Cadastre em Configurações → W-API.");
    }

    const { data: shop } = await supabaseAdmin
      .from("barbershop")
      .select("name")
      .limit(1)
      .maybeSingle();

    const firstName = (order.client_name ?? "").split(" ")[0] || "tudo bem";
    const shopName = shop?.name ?? "a barbearia";
    const valor = brl(order.total_cents);
    const text = pixMessage(
      firstName,
      shopName,
      valor,
      order.invoice_number ?? "",
      pixKey,
    );

    const number = normalizeWapiNumber(order.client_whatsapp);

    try {
      await wapiSendText(number, text);
    } catch (e) {
      await supabaseAdmin.from("messages_log").insert({
        kind: "pix",
        to_phone: number,
        to_name: order.client_name,
        payload: `[ERRO] ${e instanceof Error ? e.message : String(e)}`,
      });
      throw e;
    }

    await supabaseAdmin.from("messages_log").insert({
      kind: "pix",
      to_phone: number,
      to_name: order.client_name,
      payload: `PIX ${order.invoice_number ?? ""} ${valor}`,
    });
    return { ok: true };
  });

// Botão exclusivo da W-API (Configurações): envia a chave PIX de teste
// para um número informado — serve para validar a mensagem/cadastro.
export const sendPixKeyTest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ phone: z.string().min(8).max(20) }).parse(d))
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    const { data: settings } = await supabaseAdmin
      .from("integration_settings")
      .select("pix_key")
      .limit(1)
      .maybeSingle();
    const pixKey = settings?.pix_key?.trim();
    if (!pixKey) throw new Error("Chave PIX não cadastrada. Salve a chave primeiro.");

    const { data: shop } = await supabaseAdmin
      .from("barbershop")
      .select("name")
      .limit(1)
      .maybeSingle();

    const text = pixMessage(
      "tudo bem",
      shop?.name ?? "a barbearia",
      "R$ 0,00",
      "TESTE",
      pixKey,
    );
    const number = normalizeWapiNumber(data.phone);
    await wapiSendText(number, text);

    await supabaseAdmin.from("messages_log").insert({
      kind: "pix",
      to_phone: number,
      to_name: "Teste de chave PIX",
      payload: "PIX TESTE (chave cadastrada)",
    });
    return { ok: true };
  });
