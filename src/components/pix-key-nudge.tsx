import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { getPixKey } from "@/lib/pix.functions";
import { saveIntegrationSettings } from "@/lib/settings.functions";

// Pop-up exibido logo após o login (dono) quando a chave PIX ainda não foi
// cadastrada. Some sozinho quando a chave já existe no banco; se o usuário
// fechar sem salvar, só volta a aparecer na próxima sessão (recarregar).
const DISMISS_KEY = "manoelves-pix-nudge-dismissed";

// Notificação de sistema (popup do navegador) — usa a permissão já concedida
// pelo PushNotificationManager; em PWAs standalone cai no service worker.
function systemNotify(title: string, body: string) {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const n = new Notification(title, { body, tag: "manoelves-pix" });
    n.onclick = () => {
      n.close();
      window.focus();
    };
  } catch {
    navigator.serviceWorker?.getRegistration?.().then((reg) =>
      reg?.showNotification(title, { body, tag: "manoelves-pix" }),
    );
  }
}

export function PixKeyNudge() {
  const getKeyFn = useServerFn(getPixKey);
  const saveFn = useServerFn(saveIntegrationSettings);
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (typeof sessionStorage !== "undefined" && sessionStorage.getItem(DISMISS_KEY)) return;
    getKeyFn()
      .then((r) => {
        // Desativa o pop-up se a chave já estiver cadastrada.
        if (!r.key) {
          setOpen(true);
          systemNotify(
            "Mano Elves",
            "Cadastre sua chave PIX para enviar as cobranças no WhatsApp dos clientes.",
          );
        }
      })
      .catch(() => {});
  }, [getKeyFn]);

  function dismiss() {
    if (typeof sessionStorage !== "undefined") sessionStorage.setItem(DISMISS_KEY, "1");
    setOpen(false);
  }

  async function save() {
    const v = key.trim();
    if (!v) return toast.error("Digite a chave PIX.");
    setSaving(true);
    try {
      await saveFn({ data: { pix_key: v } });
      toast.success("Chave PIX salva!");
      setOpen(false);
      systemNotify("Mano Elves", "Chave PIX cadastrada com sucesso! ✅");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao salvar");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && dismiss()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Cadastre sua chave PIX</DialogTitle>
          <DialogDescription>
            Ao fechar uma comanda com PIX, o sistema envia essa chave no WhatsApp do cliente — sem
            taxa de gateway. Cadastre agora para o fluxo funcionar.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Input
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="ex.: pix@manoelves.com.br, CPF ou celular"
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={dismiss}>
              Agora não
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? "Salvando..." : "Salvar chave"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
