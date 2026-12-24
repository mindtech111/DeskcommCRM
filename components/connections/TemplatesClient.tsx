"use client";
import { useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  useGerirTemplateOficial,
  useSaveTemplateValues,
  useSyncTemplates,
  useTemplates,
  type TemplatePreview,
  type TemplateSlotView,
  type TemplateView,
} from "@/hooks/channels/useTemplates";
import {
  IDIOMAS_DA_DEFINICAO,
  lerConteudo,
  montarComponents,
  nomeTecnicoDoModelo,
} from "@/lib/channels/template-conteudo";
import { useT } from "@/hooks/i18n/useT";

/** Só APPROVED pode ser disparado — o resto é informação, não opção. */
function statusTone(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "APPROVED") return "default";
  if (status === "REJECTED" || status === "DISABLED") return "destructive";
  if (status === "PENDING") return "secondary";
  return "outline";
}

/**
 * O preview é a peça central desta tela. A Meta **não devolve** valores de exemplo
 * (`example` vem null nos templates reais), então o único jeito de o operador saber
 * o que preencher é ver o texto ao redor do parâmetro.
 *
 * O texto aparece INTEIRO e uma vez só, com todos os `{{n}}` marcados. A versão
 * anterior repetia o corpo a cada slot — cada linha destacava o seu e deixava o
 * vizinho cru, o que é tecnicamente correto e ilegível.
 */
function Preview({ preview }: { preview: TemplatePreview }) {
  const t = useT();
  const partes = preview.text.split(/(\{\{\w+\}\})/g);
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs tracking-wide text-muted-foreground uppercase">
        {t(preview.onde)}
      </span>
      <p className="text-sm leading-relaxed whitespace-pre-wrap">
        {partes.map((parte, i) =>
          /^\{\{\w+\}\}$/.test(parte) ? (
            <span
              key={i}
              className="rounded-md bg-primary/10 px-1.5 py-0.5 font-mono text-xs font-medium text-primary ring-1 ring-primary/20"
            >
              {parte.slice(2, -2)}
            </span>
          ) : (
            <span key={i} className="text-muted-foreground">
              {parte}
            </span>
          ),
        )}
      </p>
    </div>
  );
}

function ehMidia(s: TemplateSlotView): boolean {
  return s.expects === "image" || s.expects === "video" || s.expects === "document";
}

/**
 * O link da mídia do cabeçalho, salvo NO MODELO e não no disparo.
 *
 * A plataforma exige o link em todo envio de modelo com cabeçalho de mídia — o
 * arquivo enviado na aprovação é só amostra. Até aqui a única porta para salvar
 * era o painel da janela fechada, que só grava DEPOIS de um envio: para deixar o
 * modelo pronto, o operador tinha de disparar para um cliente. Aqui ele salva
 * sem enviar nada, na mesma tela em que sincroniza. Campo vazio esquece o link.
 */
function LinkDaMidia({ tpl, slot }: { tpl: TemplateView; slot: TemplateSlotView }) {
  const t = useT();
  const salvar = useSaveTemplateValues();
  const salvo = tpl.savedValues[slot.valueKey] ?? "";
  const [valor, setValor] = useState(salvo);
  const limpo = valor.trim();
  // A plataforma só baixa `https://` com host; a rota recusa o resto com um
  // código (`link_invalido`) que chegaria cru ao aviso. Dizer antes, no campo.
  const linkInvalido = limpo !== "" && !/^https:\/\/[^\s/]+/i.test(limpo);
  const id = `link:${tpl.name}:${tpl.language}:${slot.valueKey}`;

  async function gravar() {
    await salvar.mutateAsync({
      name: tpl.name,
      language: tpl.language,
      values: { [slot.valueKey]: limpo },
    });
    toast.success(limpo ? t("Link salvo no modelo.") : t("Link removido do modelo."));
  }

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs tracking-wide text-muted-foreground uppercase">
        {t(slot.onde)} · {slot.expects}
      </label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="url"
          inputMode="url"
          placeholder="https://"
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          disabled={salvar.isPending}
          data-testid="template-link-midia"
        />
        <Button
          variant="outline"
          onClick={gravar}
          disabled={limpo === salvo || linkInvalido || salvar.isPending}
          data-testid="btn-salvar-link"
        >
          {salvar.isPending
            ? t("Salvando…")
            : !limpo && salvo
              ? t("Remover link")
              : t("Salvar link")}
        </Button>
      </div>
      {linkInvalido ? (
        <span className="text-xs text-destructive" role="status">
          {t("Use um link público que comece com https://")}
        </span>
      ) : (
        <span className="text-xs text-muted-foreground">
          {salvo
            ? t("Link salvo: o painel do modelo na conversa já vem preenchido com ele.")
            : t(
                "Link público (https) do arquivo. Salvo aqui, o painel do modelo na conversa já vem preenchido.",
              )}
        </span>
      )}
    </div>
  );
}

export function TemplatesClient() {
  const t = useT();
  const { data, isPending } = useTemplates();
  const sync = useSyncTemplates();
  const gerir = useGerirTemplateOficial();
  const [criando, setCriando] = useState(false);
  const [editando, setEditando] = useState<{ name: string; language: string } | null>(null);
  const [nome, setNome] = useState("");
  const [idioma, setIdioma] = useState("pt_BR");
  const [categoria, setCategoria] = useState("UTILITY");
  const [corpo, setCorpo] = useState("");

  const waba = data?.data.waba ?? null;
  const templates = data?.data.templates ?? null;

  function limparFormulario() {
    setCriando(false);
    setEditando(null);
    setNome("");
    setIdioma("pt_BR");
    setCategoria("UTILITY");
    setCorpo("");
  }

  const nomeTecnico = nomeTecnicoDoModelo(nome);

  async function salvarModelo() {
    const components = montarComponents({
      body: corpo,
      exemplos: [],
    });
    if (editando) {
      await gerir.mutateAsync({
        acao: "editar",
        name: editando.name,
        language: editando.language,
        components,
      });
      toast.success(t("Modelo atualizado e enviado para revisão."));
    } else {
      await gerir.mutateAsync({
        acao: "criar",
        name: nomeTecnico,
        language: idioma,
        category: categoria,
        components,
      });
      toast.success(t("Modelo criado e enviado para revisão."));
    }
    limparFormulario();
  }

  async function apagarModelo(tpl: TemplateView) {
    if (!window.confirm(t("Apagar este modelo da conta oficial?"))) return;
    try {
      await gerir.mutateAsync({
        acao: "apagar",
        name: tpl.name,
        language: tpl.language,
        confirmado: false,
      });
      toast.success(t("Modelo apagado."));
    } catch (e) {
      const codigo =
        e && typeof e === "object" && "code" in e ? String((e as { code: unknown }).code) : "";
      if (codigo !== "template_in_use") return;
      if (!window.confirm(t("Este modelo está em uso. Apagar assim mesmo?"))) return;
      await gerir.mutateAsync({
        acao: "apagar",
        name: tpl.name,
        language: tpl.language,
        confirmado: true,
      });
      toast.success(t("Modelo apagado."));
    }
  }

  async function sincronizar() {
    const res = await sync.mutateAsync();
    const { inserted, updated, disabled } = res.data;
    toast.success(
      `${t("Sincronizado:")} ${inserted} ${t("novo(s),")} ${updated} ${t("atualizado(s),")} ${disabled} ${t("desativado(s).")}`,
    );
  }

  if (isPending || templates === null) {
    return <p className="text-sm text-muted-foreground">{t("Carregando…")}</p>;
  }

  // Estado vazio que ENSINA — distinguir "canal não conectado" de "conectado sem
  // template" é a diferença entre o operador saber o próximo passo ou não.
  if (!waba) {
    return (
      <Card className="p-6">
        <h2 className="font-medium">{t("Canal oficial não conectado")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t(
            "Os templates vivem na sua conta do WhatsApp Business (Meta) — esta tela é um espelho deles. Conecte o canal oficial em",
          )}{" "}
          <strong>{t("Conexões WhatsApp")}</strong> {t("para começar a sincronizar.")}
        </p>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4" data-testid="templates-root">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground">
          {t("Espelho da conta")} <span className="font-mono text-xs">{waba}</span> ·{" "}
          {templates.length} {t("template(s)")}
        </p>
        <div className="flex gap-2">
          <Button onClick={sincronizar} disabled={sync.isPending} data-testid="btn-sync">
            {sync.isPending ? t("Sincronizando…") : t("Sincronizar com a Meta")}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => (criando ? limparFormulario() : setCriando(true))}
            data-testid="btn-criar-modelo"
          >
            {criando ? t("Cancelar") : t("Criar modelo")}
          </Button>
        </div>
      </div>

      {criando ? (
        <Card className="flex flex-col gap-3 p-4" data-testid="form-modelo-oficial">
          <div className="flex flex-wrap gap-2">
            <Input
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder="nome_do_modelo"
              aria-label={t("Nome do modelo")}
              disabled={!!editando}
            />
            <select
              value={idioma}
              onChange={(e) => setIdioma(e.target.value)}
              aria-label={t("Idioma")}
              disabled={!!editando}
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            >
              {IDIOMAS_DA_DEFINICAO.map((i) => (
                <option key={i.codigo} value={i.codigo}>
                  {t(i.rotulo)} ({i.codigo})
                </option>
              ))}
            </select>
            <select
              value={categoria}
              onChange={(e) => setCategoria(e.target.value)}
              aria-label={t("Categoria")}
              disabled={!!editando}
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="UTILITY">
                {t("Utilidade — aviso de pedido, agendamento, cobrança")}
              </option>
              <option value="MARKETING">
                {t("Marketing — promoção, novidade, reengajamento")}
              </option>
              <option value="AUTHENTICATION">{t("Autenticação — código de verificação")}</option>
            </select>
          </div>
          {!editando && nomeTecnico !== "" && nomeTecnico !== nome ? (
            <p className="text-xs text-muted-foreground" role="status">
              {t("Nome na Meta:")} <span className="font-mono">{nomeTecnico}</span>
            </p>
          ) : null}
          <textarea
            value={corpo}
            onChange={(e) => setCorpo(e.target.value)}
            aria-label={t("Corpo do modelo")}
            rows={4}
            className="rounded-md border border-input bg-background px-2 py-1 text-sm"
          />
          <Button
            type="button"
            onClick={salvarModelo}
            disabled={gerir.isPending || corpo.trim() === "" || (!editando && nomeTecnico === "")}
          >
            {editando ? t("Salvar edição") : t("Enviar para revisão")}
          </Button>
        </Card>
      ) : null}

      {templates.length === 0 ? (
        <Card className="p-6">
          <h2 className="font-medium">{t("Nenhum template ainda")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("Crie o modelo aqui ou no Gerenciador do WhatsApp e clique em")}{" "}
            <strong>{t("Sincronizar com a Meta")}</strong>.{" "}
            {t("Só templates aprovados podem ser enviados fora da janela de 24 horas.")}
          </p>
        </Card>
      ) : (
        <div className="flex flex-col gap-3">
          {templates.map((tpl) => (
            <Card key={`${tpl.name}:${tpl.language}`} className="p-4" data-testid="template-card">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{tpl.name}</span>
                <Badge variant="outline" className="font-mono text-xs">
                  {tpl.language}
                </Badge>
                <Badge variant={statusTone(tpl.status)}>{tpl.status}</Badge>
                {tpl.category ? (
                  <Badge variant="outline" className="text-xs">
                    {tpl.category}
                  </Badge>
                ) : null}
                <span className="ml-auto text-xs text-muted-foreground">
                  {tpl.slots.length === 0
                    ? t("sem parâmetros")
                    : `${tpl.slots.length} ${t("parâmetro(s)")}`}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setEditando({ name: tpl.name, language: tpl.language });
                    setNome(tpl.name);
                    setIdioma(tpl.language);
                    setCategoria(tpl.category ?? "UTILITY");
                    setCorpo(lerConteudo(tpl.components ?? []).body ?? "");
                    setCriando(true);
                  }}
                >
                  {t("Editar")}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => apagarModelo(tpl)}>
                  {t("Apagar")}
                </Button>
              </div>

              {tpl.rejectedReason ? (
                <p className="mt-2 text-sm text-destructive">
                  {t("Recusado:")} {tpl.rejectedReason}
                </p>
              ) : null}

              {tpl.previews.length > 0 || tpl.slots.length > 0 ? (
                <div className="mt-3 flex flex-col gap-3 border-l-2 border-muted pl-3">
                  {tpl.previews.map((p, i) => (
                    <Preview key={`${p.onde}:${i}`} preview={p} />
                  ))}
                  {/* Slots SEM texto ao redor: header de mídia. É justamente o
                      parâmetro que contar `{{n}}` não enxerga. */}
                  {tpl.slots
                    .filter((s) => s.expects !== "text")
                    .map((s, i) =>
                      ehMidia(s) ? (
                        // `salvo` na chave: o campo nasce do link salvo e não o
                        // acompanha depois. Se o link mudar por outra porta (o
                        // painel da conversa), o refetch remonta o campo em vez
                        // de deixar o valor velho pronto para ser gravado de volta.
                        <LinkDaMidia
                          key={`m:${s.valueKey}:${tpl.savedValues[s.valueKey] ?? ""}`}
                          tpl={tpl}
                          slot={s}
                        />
                      ) : (
                        <div key={`m:${s.onde}:${i}`} className="flex flex-col gap-0.5">
                          <span className="text-xs tracking-wide text-muted-foreground uppercase">
                            {t(s.onde)} · {s.expects}
                          </span>
                          <span className="text-sm text-muted-foreground">
                            {t("arquivo de")} {s.expects} {t("enviado no disparo")}
                          </span>
                        </div>
                      ),
                    )}
                </div>
              ) : null}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
