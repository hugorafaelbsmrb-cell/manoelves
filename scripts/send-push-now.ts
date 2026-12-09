// Dispara na hora uma notificação push de teste para todos os dispositivos
// com subscrição registrada (dono e equipe). Útil para validar o push.
// Uso (na VPS): cd /opt/manoelves && bun scripts/send-push-now.ts [pix]
import { createClient } from "@supabase/supabase-js";
import webpush from "web-push";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const vapidPub = process.env.VAPID_PUBLIC_KEY;
const vapidPriv = process.env.VAPID_PRIVATE_KEY;
if (!url || !key || !vapidPub || !vapidPriv) {
  console.error("Env ausente: SUPABASE_URL/SERVICE_ROLE/VAPID_*");
  process.exit(1);
}

const supabase = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});

webpush.setVapidDetails("mailto:contato@manoelves.vhex.app", vapidPub, vapidPriv);

const { data: subs } = await supabase
  .from("push_subscriptions")
  .select("id, endpoint, keys, user_id");
if (!subs || subs.length === 0) {
  console.log("Nenhuma subscrição registrada — nenhum dispositivo para notificar.");
  process.exit(0);
}

const mode = process.argv[2];
const title = mode === "pix" ? "Cadastre sua chave PIX" : "Mano Elves — teste";
const body =
  mode === "pix"
    ? "Cadastre sua chave PIX para enviar as cobranças no WhatsApp dos clientes. 💈"
    : "Notificação enviada agora! Se você está vendo isto, o push está funcionando. 🔔";
const payload = JSON.stringify({ title, body, url: "/", tag: mode === "pix" ? "pix-nudge-manual" : "manual-test-now" });

let sent = 0;
for (const sub of subs) {
  try {
    await webpush.sendNotification(
      {
        endpoint: sub.endpoint,
        keys: sub.keys as { p256dh: string; auth: string },
      },
      payload,
      { TTL: 3600 },
    );
    sent++;
    await supabase.from("push_logs").insert({
      user_id: sub.user_id,
      title,
      body,
      url: "/",
      tag: "manual-test-now",
      status: "sent",
    });
  } catch (e) {
    const err = e as { statusCode?: number };
    if (err.statusCode === 404 || err.statusCode === 410) {
      await supabase.from("push_subscriptions").delete().eq("id", sub.id);
    }
    console.error(`falha no envio: ${err.statusCode ?? e}`);
  }
}
console.log(`Enviadas: ${sent}/${subs.length}`);
