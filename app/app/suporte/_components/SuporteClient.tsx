"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useT } from "@/hooks/i18n/useT";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { copyToClipboard } from "@/lib/clipboard";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  ArrowsClockwise,
  CheckCircle,
  Copy,
  EnvelopeSimple,
  Gear,
  Lifebuoy,
  Lock,
  MagnifyingGlass,
  Note,
  PaperPlaneTilt,
  Plus,
  Tag,
  UserCircle,
  Warning,
  X,
} from "@/lib/ui/icons";
import {
  PRIORITY_LABELS_PT,
  SOURCE_LABELS_PT,
  STATUS_LABELS_PT,
  SUPPORT_TICKET_PRIORITIES,
  SUPPORT_TICKET_STATUSES,
  type SupportInboxSummary,
  type SupportStatusCounts,
  type SupportTicket,
  type SupportTicketMessage,
  type SupportTicketPriority,
  type SupportTicketStatus,
} from "@/lib/support/types";
import { cn } from "@/lib/utils";

import { InboxesDialog } from "./InboxesDialog";
import { NovoTicketDialog } from "./NovoTicketDialog";

interface SuporteClientProps {
  podeResponder: boolean;
  podeGerenciarInboxes: boolean;
}

type StatusTab = "open" | "waiting_customer" | "pending" | "resolved" | "all";

const STATUS_TABS: { id: StatusTab; label: string }[] = [
  { id: "open", label: "Abertos" },
  { id: "waiting_customer", label: "Aguardando cliente" },
  { id: "pending", label: "Pendentes" },
  { id: "resolved", label: "Resolvidos" },
  { id: "all", label: "Todos" },
];

function priorityBadgeClass(priority: SupportTicketPriority): string {
  switch (priority) {
    case "urgent":
      return "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300";
    case "high":
      return "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300";
    case "low":
      return "border-slate-300 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300";
    default:
      return "border-border bg-muted/50 text-muted-foreground";
  }
}

function formatDateTime(iso: string, tagDoIdioma: string): string {
  try {
    return new Intl.DateTimeFormat(tagDoIdioma, {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function SuporteClient({ podeResponder, podeGerenciarInboxes }: SuporteClientProps) {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const [inboxes, setInboxes] = useState<SupportInboxSummary[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [counts, setCounts] = useState<SupportStatusCounts>({
    open: 0,
    pending: 0,
    waiting_customer: 0,
    resolved: 0,
    closed: 0,
    all: 0,
  });

  const [statusTab, setStatusTab] = useState<StatusTab>("open");
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [inboxFilter, setInboxFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null);
  const [selectedInbox, setSelectedInbox] = useState<SupportInboxSummary | null>(null);
  const [messages, setMessages] = useState<SupportTicketMessage[]>([]);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [composerMode, setComposerMode] = useState<"outbound" | "internal_note">("outbound");
  const [composerBody, setComposerBody] = useState("");
  const [setWaitingCustomer, setSetWaitingCustomer] = useState(true);
  const [sendingReply, setSendingReply] = useState(false);

  const [tagInput, setTagInput] = useState("");
  const [inboxesDialogOpen, setInboxesDialogOpen] = useState(false);
  const [novoTicketOpen, setNovoTicketOpen] = useState(false);

  const loadInboxes = useCallback(async () => {
    const res = await fetch("/api/v1/support/inboxes");
    if (!res.ok) return;
    const json = (await res.json()) as { data?: { inboxes: SupportInboxSummary[] } };
    setInboxes(json.data?.inboxes ?? []);
  }, []);

  const loadTickets = useCallback(async () => {
    setLoadingList(true);
    try {
      const params = new URLSearchParams();
      if (statusTab !== "all") params.set("status", statusTab);
      if (priorityFilter !== "all") params.set("priority", priorityFilter);
      if (inboxFilter !== "all") params.set("inbox_id", inboxFilter);
      if (searchQuery.trim()) params.set("q", searchQuery.trim());

      const res = await fetch(`/api/v1/support/tickets?${params.toString()}`);
      if (!res.ok) {
        toast.error("Não foi possível carregar os tickets.");
        return;
      }
      const json = (await res.json()) as {
        data?: { tickets: SupportTicket[]; counts: SupportStatusCounts };
      };
      const list = json.data?.tickets ?? [];
      setTickets(list);
      if (json.data?.counts) setCounts(json.data.counts);
      setSelectedTicketId((prev) => {
        if (prev && list.some((t) => t.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } finally {
      setLoadingList(false);
    }
  }, [statusTab, priorityFilter, inboxFilter, searchQuery]);

  const loadTicketDetail = useCallback(async (ticketId: string) => {
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/v1/support/tickets/${ticketId}`);
      if (!res.ok) return;
      const json = (await res.json()) as {
        data?: {
          ticket: SupportTicket;
          messages: SupportTicketMessage[];
          inbox: SupportInboxSummary | null;
        };
      };
      if (json.data) {
        setSelectedTicket(json.data.ticket);
        setMessages(json.data.messages);
        setSelectedInbox(json.data.inbox);
      }
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/support/inboxes")
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { data?: { inboxes: SupportInboxSummary[] } } | null) => {
        if (active && json?.data?.inboxes) setInboxes(json.data.inboxes);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    if (statusTab !== "all") params.set("status", statusTab);
    if (priorityFilter !== "all") params.set("priority", priorityFilter);
    if (inboxFilter !== "all") params.set("inbox_id", inboxFilter);
    if (searchQuery.trim()) params.set("q", searchQuery.trim());

    fetch(`/api/v1/support/tickets?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { data?: { tickets: SupportTicket[]; counts: SupportStatusCounts } } | null) => {
        if (!active) return;
        const list = json?.data?.tickets ?? [];
        setTickets(list);
        if (json?.data?.counts) setCounts(json.data.counts);
        setSelectedTicketId((prev) => {
          if (prev && list.some((item) => item.id === prev)) return prev;
          return list[0]?.id ?? null;
        });
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingList(false);
      });
    return () => {
      active = false;
    };
  }, [statusTab, priorityFilter, inboxFilter, searchQuery]);

  useEffect(() => {
    if (!selectedTicketId) return;
    let active = true;
    fetch(`/api/v1/support/tickets/${selectedTicketId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          json: {
            data?: {
              ticket: SupportTicket;
              messages: SupportTicketMessage[];
              inbox: SupportInboxSummary | null;
            };
          } | null,
        ) => {
          if (!active || !json?.data) return;
          setSelectedTicket(json.data.ticket);
          setMessages(json.data.messages);
          setSelectedInbox(json.data.inbox);
        },
      )
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingDetail(false);
      });
    return () => {
      active = false;
    };
  }, [selectedTicketId]);

  async function handlePatchTicket(patch: Record<string, unknown>) {
    if (!selectedTicket) return;
    const res = await fetch(`/api/v1/support/tickets/${selectedTicket.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const json = (await res.json()) as {
      ok?: boolean;
      data?: { ticket: SupportTicket };
      error?: { message?: string };
    };
    if (!res.ok || !json.data?.ticket) {
      toast.error(json.error?.message || "Falha ao atualizar ticket.");
      return;
    }
    setSelectedTicket(json.data.ticket);
    void loadTickets();
    toast.success("Ticket atualizado.");
  }

  async function handleAddTag(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTicket || !tagInput.trim()) return;
    const nextTag = tagInput.trim().toLowerCase();
    if (selectedTicket.tags.includes(nextTag)) {
      setTagInput("");
      return;
    }
    setTagInput("");
    await handlePatchTicket({ tags: [...selectedTicket.tags, nextTag] });
  }

  async function handleRemoveTag(tag: string) {
    if (!selectedTicket) return;
    await handlePatchTicket({ tags: selectedTicket.tags.filter((t) => t !== tag) });
  }

  async function handleSendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTicket || !composerBody.trim()) return;

    setSendingReply(true);
    try {
      const res = await fetch(`/api/v1/support/tickets/${selectedTicket.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          direction: composerMode,
          body_text: composerBody.trim(),
          set_waiting_customer: composerMode === "outbound" ? setWaitingCustomer : false,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        data?: { message: SupportTicketMessage; ticket: SupportTicket };
        error?: { message?: string };
      };
      if (!res.ok || !json.data?.message) {
        toast.error(json.error?.message || "Falha ao enviar resposta.");
        return;
      }

      setMessages((prev) => [...prev, json.data!.message]);
      if (json.data.ticket) setSelectedTicket(json.data.ticket);
      setComposerBody("");
      toast.success(
        composerMode === "outbound" ? "Resposta enviada por e-mail." : "Nota interna salva.",
      );
      void loadTickets();
    } finally {
      setSendingReply(false);
    }
  }

  const diagnosticsInfo = useMemo(() => {
    if (!selectedTicket?.metadata) return null;
    const m = selectedTicket.metadata;
    const appVersion = typeof m.appVersion === "string" ? m.appVersion : null;
    const os = typeof m.os === "string" ? m.os : null;
    const arch = typeof m.arch === "string" ? m.arch : null;
    const diagnostics = m.diagnostics !== undefined && m.diagnostics !== null ? m.diagnostics : null;
    if (!appVersion && !os && !arch && !diagnostics) return null;
    return { appVersion, os, arch, diagnostics };
  }, [selectedTicket]);

  const emailReplyReady = Boolean(selectedInbox?.from_email && selectedInbox?.has_resend_api_key);

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-background px-5 py-3">
        <div className="flex items-center gap-2.5">
          <Lifebuoy className="h-5 w-5 text-primary" />
          <div>
            <h1 className="text-lg font-semibold leading-tight">Suporte</h1>
            <p className="text-xs text-muted-foreground">
              Central de tickets in-app e respostas por e-mail
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void loadInboxes();
              void loadTickets();
            }}
          >
            <ArrowsClockwise className="mr-1.5 h-4 w-4" />
            Atualizar
          </Button>
          <Button size="sm" variant="outline" onClick={() => setInboxesDialogOpen(true)}>
            <Gear className="mr-1.5 h-4 w-4" />
            Configurar caixas de entrada
          </Button>
          {podeResponder && (
            <Button size="sm" onClick={() => setNovoTicketOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" />
              Novo ticket
            </Button>
          )}
        </div>
      </div>

      {/* Status tabs & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b bg-muted/20 px-5 py-2">
        <div className="flex flex-wrap items-center gap-1">
          {STATUS_TABS.map((tab) => {
            const count = counts[tab.id];
            const active = statusTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusTab(tab.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <span>{tab.label}</span>
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.2 text-[11px]",
                    active ? "bg-primary-foreground/20 text-primary-foreground" : "bg-muted",
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <MagnifyingGlass className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar #ticket, assunto ou e-mail..."
              className="h-8 w-56 pl-8 text-xs"
            />
          </div>

          <select
            aria-label="Filtrar por prioridade"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value="all">{t("Todas prioridades")}</option>
            {SUPPORT_TICKET_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABELS_PT[p]}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por caixa de entrada"
            value={inboxFilter}
            onChange={(e) => setInboxFilter(e.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value="all">{t("Todas caixas")}</option>
            {inboxes.map((inbox) => (
              <option key={inbox.id} value={inbox.id}>
                {inbox.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main Split View */}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[320px_1fr_290px]">
        {/* Left: Ticket List */}
        <div className="overflow-y-auto border-r bg-background">
          {loadingList ? (
            <div className="p-6 text-center text-xs text-muted-foreground">
              Carregando tickets...
            </div>
          ) : tickets.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">
              {t("Nenhum ticket encontrado neste filtro.")}
            </div>
          ) : (
            <ul className="divide-y">
              {tickets.map((ticket) => {
                const selected = ticket.id === selectedTicketId;
                return (
                  <li key={ticket.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedTicketId(ticket.id)}
                      className={cn(
                        "w-full px-4 py-3 text-left transition-colors hover:bg-muted/50",
                        selected && "bg-primary/5 border-l-2 border-l-primary",
                      )}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <span className="font-mono font-medium text-foreground">
                          #{ticket.ticket_number}
                        </span>
                        <span>{formatDateTime(ticket.last_message_at, tagDoIdioma)}</span>
                      </div>
                      <p className="mt-1 line-clamp-1 text-sm font-medium">{ticket.subject}</p>
                      <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                        {ticket.requester_name
                          ? `${ticket.requester_name} · ${ticket.requester_email}`
                          : ticket.requester_email}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <Badge variant="outline" className="text-[10px]">
                          {STATUS_LABELS_PT[ticket.status]}
                        </Badge>
                        <Badge
                          variant="outline"
                          className={cn("text-[10px]", priorityBadgeClass(ticket.priority))}
                        >
                          {PRIORITY_LABELS_PT[ticket.priority]}
                        </Badge>
                        <Badge variant="secondary" className="text-[10px]">
                          {SOURCE_LABELS_PT[ticket.source]}
                        </Badge>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Center: Thread + Composer */}
        <div className="flex min-h-0 flex-col bg-muted/10">
          {!selectedTicket ? (
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-muted-foreground">
              <Lifebuoy className="mb-3 h-10 w-10 opacity-40" />
              <p className="text-sm font-medium">{t("Selecione um ticket para ver a conversa")}</p>
              <p className="mt-1 text-xs">
                {t("Ou configure uma caixa de entrada para começar a receber tickets in-app e por e-mail.")}
              </p>
            </div>
          ) : (
            <>
              {/* Ticket header */}
              <div className="border-b bg-background px-5 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-muted-foreground">
                    #{selectedTicket.ticket_number}
                  </span>
                  <h2 className="text-base font-semibold">{selectedTicket.subject}</h2>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>{selectedInbox?.name ?? "Caixa de entrada"}</span>
                  <span>·</span>
                  <span>Origem: {SOURCE_LABELS_PT[selectedTicket.source]}</span>
                  <span>·</span>
                  <span>Aberto em {formatDateTime(selectedTicket.created_at, tagDoIdioma)}</span>
                </div>
              </div>

              {/* Chronological message list */}
              <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
                {loadingDetail ? (
                  <p className="text-xs text-muted-foreground">{t("Carregando histórico...")}</p>
                ) : (
                  messages.map((msg) => {
                    const isNote = msg.direction === "internal_note";
                    const isOutbound = msg.direction === "outbound";
                    return (
                      <div
                        key={msg.id}
                        className={cn(
                          "rounded-lg border p-3.5 text-sm shadow-xs",
                          isNote &&
                            "border-amber-300 bg-amber-50/90 dark:border-amber-700 dark:bg-amber-950/35",
                          isOutbound &&
                            "border-primary/25 bg-primary/5 dark:border-primary/30 dark:bg-primary/10",
                          !isNote && !isOutbound && "bg-background",
                        )}
                      >
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 font-medium">
                            {isNote ? (
                              <Lock className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" />
                            ) : isOutbound ? (
                              <EnvelopeSimple className="h-3.5 w-3.5 text-primary" />
                            ) : (
                              <UserCircle className="h-3.5 w-3.5 text-muted-foreground" />
                            )}
                            <span>{msg.sender_name || msg.sender_email || "Cliente"}</span>
                            {msg.sender_email && (
                              <span className="font-normal text-muted-foreground">
                                &lt;{msg.sender_email}&gt;
                              </span>
                            )}
                            {isNote && (
                              <Badge
                                variant="outline"
                                className="border-amber-400 bg-amber-100 text-[10px] text-amber-900 dark:bg-amber-900/50 dark:text-amber-100"
                              >
                                Nota interna
                              </Badge>
                            )}
                            {isOutbound && msg.delivery_status === "sent" && (
                              <Badge
                                variant="outline"
                                className="border-emerald-300 bg-emerald-50 text-[10px] text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                              >
                                <CheckCircle className="mr-1 h-3 w-3" />
                                E-mail enviado
                              </Badge>
                            )}
                          </div>
                          <span className="text-muted-foreground">
                            {formatDateTime(msg.created_at, tagDoIdioma)}
                          </span>
                        </div>
                        <div className="whitespace-pre-wrap break-words leading-relaxed">
                          {msg.body_text}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Reply Composer */}
              {podeResponder && (
                <form onSubmit={handleSendReply} className="border-t bg-background p-4 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setComposerMode("outbound")}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                        composerMode === "outbound"
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <EnvelopeSimple className="h-3.5 w-3.5" />
                      Responder por e-mail
                    </button>
                    <button
                      type="button"
                      onClick={() => setComposerMode("internal_note")}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                        composerMode === "internal_note"
                          ? "bg-amber-500 text-white"
                          : "bg-muted text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <Note className="h-3.5 w-3.5" />
                      Nota interna
                    </button>
                  </div>

                  {composerMode === "outbound" && !emailReplyReady && (
                    <div className="flex items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100">
                      <span className="flex items-center gap-1.5">
                        <Warning className="h-4 w-4 shrink-0" />
                        {t("Configure o e-mail remetente e a API Key do Resend nesta caixa para enviar respostas por e-mail.")}
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => setInboxesDialogOpen(true)}
                      >
                        Configurar
                      </Button>
                    </div>
                  )}

                  <Textarea
                    rows={3}
                    value={composerBody}
                    onChange={(e) => setComposerBody(e.target.value)}
                    placeholder={
                      composerMode === "outbound"
                        ? `Responder para ${selectedTicket.requester_email}...`
                        : "Escreva uma nota interna visível apenas para a equipe..."
                    }
                    className={cn(
                      composerMode === "internal_note" &&
                        "border-amber-300 bg-amber-50/40 dark:border-amber-700 dark:bg-amber-950/20",
                    )}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {composerMode === "outbound" ? (
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={setWaitingCustomer}
                          onChange={(e) => setSetWaitingCustomer(e.target.checked)}
                          className="h-3.5 w-3.5 rounded-md border-input"
                        />
                        <span>{t("Alterar status para Aguardando cliente")}</span>
                      </label>
                    ) : (
                      <span className="text-xs text-amber-700 dark:text-amber-300">
                        {t("Nenhum e-mail será enviado ao cliente.")}
                      </span>
                    )}

                    <Button
                      type="submit"
                      size="sm"
                      disabled={sendingReply || !composerBody.trim()}
                    >
                      <PaperPlaneTilt className="mr-1.5 h-4 w-4" />
                      {sendingReply
                        ? "Enviando..."
                        : composerMode === "outbound"
                          ? "Enviar resposta"
                          : "Salvar nota interna"}
                    </Button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>

        {/* Right Sidebar: Requester, Controls, Diagnostics */}
        <div className="overflow-y-auto border-l bg-background p-4 space-y-5">
          {!selectedTicket ? (
            <p className="text-xs text-muted-foreground">{t("Nenhum ticket selecionado.")}</p>
          ) : (
            <>
              {/* Requester */}
              <div className="space-y-1.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Solicitante
                </h3>
                <p className="text-sm font-medium">
                  {selectedTicket.requester_name || t("Sem nome informado")}
                </p>
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className="truncate">{selectedTicket.requester_email}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      await copyToClipboard(selectedTicket.requester_email);
                      toast.success("E-mail copiado.");
                    }}
                    className="rounded-md p-0.5 hover:bg-muted"
                    title="Copiar e-mail"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Ticket Properties */}
              <div className="space-y-3 border-t pt-4">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Propriedades
                </h3>

                <div className="space-y-1">
                  <label className="block text-xs text-muted-foreground" htmlFor="ticket-status">
                    Status
                  </label>
                  <select
                    id="ticket-status"
                    value={selectedTicket.status}
                    disabled={!podeResponder}
                    onChange={(e) =>
                      void handlePatchTicket({ status: e.target.value as SupportTicketStatus })
                    }
                    className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                  >
                    {SUPPORT_TICKET_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABELS_PT[s]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs text-muted-foreground" htmlFor="ticket-priority">
                    Prioridade
                  </label>
                  <select
                    id="ticket-priority"
                    value={selectedTicket.priority}
                    disabled={!podeResponder}
                    onChange={(e) =>
                      void handlePatchTicket({ priority: e.target.value as SupportTicketPriority })
                    }
                    className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                  >
                    {SUPPORT_TICKET_PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {PRIORITY_LABELS_PT[p]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-xs text-muted-foreground" htmlFor="ticket-category">
                    Categoria
                  </label>
                  <Input
                    id="ticket-category"
                    key={selectedTicket.id + selectedTicket.category}
                    defaultValue={selectedTicket.category}
                    disabled={!podeResponder}
                    onBlur={(e) => {
                      const val = e.target.value.trim();
                      if (val && val !== selectedTicket.category) {
                        void handlePatchTicket({ category: val });
                      }
                    }}
                    className="h-8 text-xs"
                  />
                </div>

                {/* Tags */}
                <div className="space-y-1.5">
                  <span className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Tag className="h-3.5 w-3.5" />
                    Tags
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {selectedTicket.tags.map((tag) => (
                      <Badge key={tag} variant="secondary" className="gap-1 text-[11px]">
                        {tag}
                        {podeResponder && (
                          <button
                            type="button"
                            onClick={() => void handleRemoveTag(tag)}
                            className="hover:text-destructive"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </Badge>
                    ))}
                  </div>
                  {podeResponder && (
                    <form onSubmit={handleAddTag} className="flex gap-1">
                      <Input
                        value={tagInput}
                        onChange={(e) => setTagInput(e.target.value)}
                        placeholder="Adicionar tag..."
                        className="h-7 text-xs"
                      />
                      <Button type="submit" size="sm" variant="outline" className="h-7 px-2 text-xs">
                        +
                      </Button>
                    </form>
                  )}
                </div>
              </div>

              {/* App Diagnostics Card */}
              {diagnosticsInfo && (
                <div className="space-y-2.5 border-t pt-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {t("Diagnóstico do App")}
                    </h3>
                    {diagnosticsInfo.diagnostics !== null && (
                      <button
                        type="button"
                        onClick={async () => {
                          await copyToClipboard(
                            JSON.stringify(diagnosticsInfo.diagnostics, null, 2),
                          );
                          toast.success("Diagnóstico copiado.");
                        }}
                        className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
                      >
                        <Copy className="h-3 w-3" />
                        Copiar JSON
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {diagnosticsInfo.appVersion && (
                      <Badge variant="outline" className="font-mono text-[11px]">
                        v{diagnosticsInfo.appVersion}
                      </Badge>
                    )}
                    {diagnosticsInfo.os && (
                      <Badge variant="outline" className="font-mono text-[11px]">
                        {diagnosticsInfo.os}
                      </Badge>
                    )}
                    {diagnosticsInfo.arch && (
                      <Badge variant="outline" className="font-mono text-[11px]">
                        {diagnosticsInfo.arch}
                      </Badge>
                    )}
                  </div>

                  {diagnosticsInfo.diagnostics !== null && (
                    <pre className="max-h-60 overflow-auto rounded-md border bg-muted/40 p-2.5 font-mono text-[11px] leading-relaxed">
                      {typeof diagnosticsInfo.diagnostics === "string"
                        ? diagnosticsInfo.diagnostics
                        : JSON.stringify(diagnosticsInfo.diagnostics, null, 2)}
                    </pre>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <InboxesDialog
        open={inboxesDialogOpen}
        onOpenChange={setInboxesDialogOpen}
        inboxes={inboxes}
        canManage={podeGerenciarInboxes}
        onChanged={() => {
          void loadInboxes();
          if (selectedTicketId) void loadTicketDetail(selectedTicketId);
        }}
      />

      <NovoTicketDialog
        open={novoTicketOpen}
        onOpenChange={setNovoTicketOpen}
        inboxes={inboxes}
        onCreated={(ticket) => {
          void loadTickets();
          setSelectedTicketId(ticket.id);
        }}
      />
    </div>
  );
}
