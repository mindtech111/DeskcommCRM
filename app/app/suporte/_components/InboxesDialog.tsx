"use client";

import { useState } from "react";
import { useT } from "@/hooks/i18n/useT";
import { copyToClipboard } from "@/lib/clipboard";
import { HEADER_ASSINATURA_DE_ENTRADA } from "@/lib/webhooks/assinatura";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Check,
  Copy,
  Key,
  PencilSimple,
  Plus,
  Warning,
} from "@/lib/ui/icons";
import type { SupportInboxSummary } from "@/lib/support/types";

interface InboxesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  inboxes: SupportInboxSummary[];
  canManage: boolean;
  onChanged: () => void;
}

export function InboxesDialog({
  open,
  onOpenChange,
  inboxes,
  canManage,
  onChanged,
}: InboxesDialogProps) {
  const t = useT();
  const [editing, setEditing] = useState<SupportInboxSummary | null>(null);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revealedSecret, setRevealedSecret] = useState<{ inboxName: string; secret: string } | null>(
    null,
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [fromName, setFromName] = useState("");
  const [fromEmail, setFromEmail] = useState("");
  const [replyToEmail, setReplyToEmail] = useState("");
  const [resendApiKey, setResendApiKey] = useState("");
  const [isActive, setIsActive] = useState(true);

  const origin =
    typeof window !== "undefined" ? window.location.origin : "";

  function startCreate() {
    setEditing(null);
    setCreating(true);
    setName("");
    setSlug("");
    setFromName("");
    setFromEmail("");
    setReplyToEmail("");
    setResendApiKey("");
    setIsActive(true);
  }

  function startEdit(inbox: SupportInboxSummary) {
    setCreating(false);
    setEditing(inbox);
    setName(inbox.name);
    setSlug(inbox.slug);
    setFromName(inbox.from_name ?? "");
    setFromEmail(inbox.from_email ?? "");
    setReplyToEmail(inbox.reply_to_email ?? "");
    setResendApiKey("");
    setIsActive(inbox.is_active);
  }

  function cancelForm() {
    setCreating(false);
    setEditing(null);
  }

  async function copyText(key: string, text: string) {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      toast.success("Copiado para a área de transferência.");
      setTimeout(() => setCopiedKey(null), 2000);
    } else {
      toast.error("Não foi possível copiar.");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      toast.error("Informe o nome da caixa de entrada.");
      return;
    }

    setSaving(true);
    try {
      if (creating) {
        const res = await fetch("/api/v1/support/inboxes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: name.trim(),
            slug: slug.trim() || undefined,
            from_name: fromName.trim() || null,
            from_email: fromEmail.trim() || null,
            reply_to_email: replyToEmail.trim() || null,
            resend_api_key: resendApiKey.trim() || null,
            generate_webhook_secret: true,
            is_active: isActive,
          }),
        });
        const json = (await res.json()) as {
          data?: { inbox: SupportInboxSummary; webhook_secret: string | null };
          error?: { message?: string };
        };
        if (!res.ok || json.error) {
          toast.error(json.error?.message || "Erro ao criar caixa de entrada.");
          return;
        }
        toast.success("Caixa de entrada criada.");
        if (json.data?.webhook_secret) {
          setRevealedSecret({
            inboxName: json.data.inbox.name,
            secret: json.data.webhook_secret,
          });
        }
        cancelForm();
        onChanged();
      } else if (editing) {
        const payload: Record<string, unknown> = {
          name: name.trim(),
          from_name: fromName.trim() || null,
          from_email: fromEmail.trim() || null,
          reply_to_email: replyToEmail.trim() || null,
          is_active: isActive,
        };
        if (resendApiKey.trim()) {
          payload.resend_api_key = resendApiKey.trim();
        }
        const res = await fetch(`/api/v1/support/inboxes/${editing.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const json = (await res.json()) as {
          error?: { message?: string };
        };
        if (!res.ok || json.error) {
          toast.error(json.error?.message || "Erro ao atualizar caixa de entrada.");
          return;
        }
        toast.success("Caixa de entrada atualizada.");
        cancelForm();
        onChanged();
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleRotateSecret(inbox: SupportInboxSummary) {
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/support/inboxes/${inbox.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rotate_webhook_secret: true }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        data?: { webhook_secret: string | null };
        error?: { message?: string };
      };
      if (!res.ok || json.error) {
        toast.error(json.error?.message || "Erro ao rotacionar segredo.");
        return;
      }
      if (json.data?.webhook_secret) {
        setRevealedSecret({
          inboxName: inbox.name,
          secret: json.data.webhook_secret,
        });
      }
      toast.success("Novo webhook secret gerado.");
      onChanged();
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Caixas de entrada de suporte</DialogTitle>
          <DialogDescription>
            Configure endpoints de intake (in-app e Cloudflare Email Worker) e credenciais de envio
            via Resend.
          </DialogDescription>
        </DialogHeader>

        {revealedSecret && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
            <div className="mb-1 flex items-center gap-2 font-medium">
              <Warning className="h-4 w-4 shrink-0" />
              <span>Webhook Secret de &ldquo;{revealedSecret.inboxName}&rdquo; (exibido apenas uma vez)</span>
            </div>
            <p className="mb-2 text-xs opacity-90">
              {t("Guarde este segredo agora para assinar o header")}{" "}
              <code className="rounded-md bg-black/10 px-1 py-0.5">{HEADER_ASSINATURA_DE_ENTRADA}</code>{" "}
              {t("(HMAC-SHA256). Ele não será mostrado novamente.")}
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 overflow-x-auto rounded-md bg-background px-2 py-1 font-mono text-xs border">
                {revealedSecret.secret}
              </code>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => copyText("revealed-secret", revealedSecret.secret)}
              >
                {copiedKey === "revealed-secret" ? (
                  <Check className="h-4 w-4" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </Button>
            </div>
          </div>
        )}

        {creating || editing ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="inbox-name">Nome da caixa</Label>
                <Input
                  id="inbox-name"
                  placeholder="Ex.: Suporte Magik Studio"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inbox-slug">Slug {editing && "(somente leitura)"}</Label>
                <Input
                  id="inbox-slug"
                  placeholder="magik-studio"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  disabled={Boolean(editing)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="inbox-from-name">Nome remetente (From Name)</Label>
                <Input
                  id="inbox-from-name"
                  placeholder="Magik Studio Support"
                  value={fromName}
                  onChange={(e) => setFromName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inbox-from-email">E-mail remetente (From Email)</Label>
                <Input
                  id="inbox-from-email"
                  type="email"
                  placeholder="support@magikvideo.app"
                  value={fromEmail}
                  onChange={(e) => setFromEmail(e.target.value)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="inbox-reply-to">Reply-To (opcional)</Label>
                <Input
                  id="inbox-reply-to"
                  type="email"
                  placeholder="support@magikvideo.app"
                  value={replyToEmail}
                  onChange={(e) => setReplyToEmail(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="inbox-resend-key">
                  Resend API Key {editing?.has_resend_api_key ? t("(deixe vazio para manter)") : ""}
                </Label>
                <Input
                  id="inbox-resend-key"
                  type="password"
                  placeholder="re_..."
                  value={resendApiKey}
                  onChange={(e) => setResendApiKey(e.target.value)}
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 rounded-md border-input"
              />
              <span>Caixa de entrada ativa (aceitando novos tickets)</span>
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={cancelForm} disabled={saving}>
                Cancelar
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? t("Salvando...") : creating ? t("Criar caixa de entrada") : t("Salvar alterações")}
              </Button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm text-muted-foreground">
                {inboxes.length} {inboxes.length === 1 ? "caixa configurada" : "caixas configuradas"}
              </p>
              {canManage && (
                <Button size="sm" onClick={startCreate}>
                  <Plus className="mr-1.5 h-4 w-4" />
                  Nova caixa
                </Button>
              )}
            </div>

            {inboxes.length === 0 ? (
              <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                {t("Nenhuma caixa de entrada configurada ainda. Crie a primeira para obter a URL de intake.")}
              </div>
            ) : (
              <div className="space-y-3">
                {inboxes.map((inbox) => {
                  const intakeUrl = `${origin}/api/v1/support/in/${inbox.intake_token}`;
                  return (
                    <div key={inbox.id} className="rounded-lg border p-3.5 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-medium">{inbox.name}</span>
                            <Badge variant={inbox.is_active ? "default" : "secondary"}>
                              {inbox.is_active ? "Ativa" : "Inativa"}
                            </Badge>
                            {inbox.has_webhook_secret && (
                              <Badge variant="outline" className="text-xs">
                                HMAC ativo
                              </Badge>
                            )}
                            {inbox.has_resend_api_key ? (
                              <Badge variant="outline" className="text-xs text-emerald-700 border-emerald-300">
                                Resend OK
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-xs text-amber-700 border-amber-300">
                                {t("Sem Resend")}
                              </Badge>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            Slug: <code>{inbox.slug}</code>
                            {inbox.from_email ? ` · Remetente: ${inbox.from_email}` : t(" · Remetente não configurado")}
                          </p>
                        </div>
                        {canManage && (
                          <div className="flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleRotateSecret(inbox)}
                              disabled={saving}
                              title="Gerar / rotacionar Webhook Secret"
                            >
                              <Key className="mr-1 h-3.5 w-3.5" />
                              Rotacionar
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => startEdit(inbox)}
                              disabled={saving}
                            >
                              <PencilSimple className="mr-1 h-3.5 w-3.5" />
                              Editar
                            </Button>
                          </div>
                        )}
                      </div>

                      <div className="space-y-1">
                        <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                          URL de Intake (POST)
                        </span>
                        <div className="flex items-center gap-2">
                          <code className="flex-1 truncate rounded-md bg-muted px-2 py-1 font-mono text-xs">
                            {intakeUrl}
                          </code>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => copyText(`url-${inbox.id}`, intakeUrl)}
                          >
                            {copiedKey === `url-${inbox.id}` ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
