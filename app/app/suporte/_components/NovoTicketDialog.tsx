"use client";

import { useState } from "react";
import { useT } from "@/hooks/i18n/useT";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  PRIORITY_LABELS_PT,
  SUPPORT_TICKET_PRIORITIES,
  type SupportInboxSummary,
  type SupportTicket,
  type SupportTicketPriority,
} from "@/lib/support/types";

interface NovoTicketDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  inboxes: SupportInboxSummary[];
  onCreated: (ticket: SupportTicket) => void;
}

export function NovoTicketDialog({
  open,
  onOpenChange,
  inboxes,
  onCreated,
}: NovoTicketDialogProps) {
  const t = useT();
  const [inboxId, setInboxId] = useState(inboxes[0]?.id ?? "");
  const [requesterEmail, setRequesterEmail] = useState("");
  const [requesterName, setRequesterName] = useState("");
  const [subject, setSubject] = useState("");
  const [priority, setPriority] = useState<SupportTicketPriority>("normal");
  const [category, setCategory] = useState("other");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const selectedInboxId = inboxId || inboxes[0]?.id || "";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedInboxId) {
      toast.error("Crie uma caixa de entrada antes de abrir um ticket.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/support/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inbox_id: selectedInboxId,
          requester_email: requesterEmail.trim(),
          requester_name: requesterName.trim() || null,
          subject: subject.trim(),
          priority,
          category: category.trim() || "other",
          message: message.trim(),
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        data?: { ticket: SupportTicket };
        error?: { message?: string };
      };
      if (!res.ok || !json.data?.ticket) {
        toast.error(json.error?.message || "Falha ao criar ticket.");
        return;
      }

      toast.success(`Ticket #${json.data.ticket.ticket_number} criado.`);
      setRequesterEmail("");
      setRequesterName("");
      setSubject("");
      setMessage("");
      setPriority("normal");
      setCategory("other");
      onOpenChange(false);
      onCreated(json.data.ticket);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Novo ticket de suporte</DialogTitle>
          <DialogDescription>
            {t("Abra um ticket manualmente para acompanhar e responder por e-mail.")}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="space-y-1.5">
            <Label htmlFor="new-ticket-inbox">Caixa de entrada</Label>
            <select
              id="new-ticket-inbox"
              value={selectedInboxId}
              onChange={(e) => setInboxId(e.target.value)}
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
              required
            >
              {inboxes.map((inbox) => (
                <option key={inbox.id} value={inbox.id}>
                  {inbox.name} {inbox.from_email ? `(${inbox.from_email})` : ""}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="new-ticket-email">E-mail do solicitante</Label>
              <Input
                id="new-ticket-email"
                type="email"
                placeholder="cliente@exemplo.com"
                value={requesterEmail}
                onChange={(e) => setRequesterEmail(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-ticket-name">Nome (opcional)</Label>
              <Input
                id="new-ticket-name"
                placeholder="Nome do cliente"
                value={requesterName}
                onChange={(e) => setRequesterName(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-ticket-subject">Assunto</Label>
            <Input
              id="new-ticket-subject"
              placeholder={t("Resumo do problema ou solicitação")}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="new-ticket-priority">Prioridade</Label>
              <select
                id="new-ticket-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as SupportTicketPriority)}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
              >
                {SUPPORT_TICKET_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABELS_PT[p]}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-ticket-category">Categoria</Label>
              <Input
                id="new-ticket-category"
                placeholder="bug, billing, question..."
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-ticket-message">Mensagem</Label>
            <Textarea
              id="new-ticket-message"
              rows={4}
              placeholder="Descreva o relato do cliente..."
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              required
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={submitting || inboxes.length === 0}>
              {submitting ? "Criando..." : "Criar ticket"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
