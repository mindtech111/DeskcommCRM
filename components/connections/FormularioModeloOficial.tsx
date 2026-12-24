"use client";
/**
 * Criar e editar um modelo do número oficial, já dentro das regras da Meta.
 *
 * O que ela recusaria aparece aqui, antes do envio, pela mesma lista que a rota
 * confere (`problemasDoModelo`). Na edição o formulário abre com TODAS as partes:
 * salvar substitui o modelo inteiro na Meta, e o que faltasse aqui sumiria lá.
 */
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { TemplateView } from "@/hooks/channels/useTemplates";
import { useT } from "@/hooks/i18n/useT";
import { LIMITE_CABECALHO, LIMITE_TEXTO_DO_BOTAO, problemasDoModelo } from "@/lib/channels/regras-do-modelo";
import {
  contarVariaveis,
  IDIOMAS_DA_DEFINICAO,
  lerConteudo,
  LIMITE_BOTOES,
  LIMITE_CORPO,
  LIMITE_RODAPE,
  montarComponents,
  nomeTecnicoDoModelo,
  paraFormulario,
  type BotaoDaDefinicao,
} from "@/lib/channels/template-conteudo";

import { PreviaDaDefinicao } from "./PreviaDaDefinicao";

const CAMPO = "h-9 rounded-md border border-input bg-background px-2 text-sm";

export interface ModeloPronto {
  name: string;
  language: string;
  category: string;
  components: unknown[];
  /** Link da imagem para os envios. `null` = modelo sem imagem. */
  imagemUrl: string | null;
}

export function FormularioModeloOficial({
  modelo,
  salvando,
  onSalvar,
}: {
  /** O modelo em edição. Ausente = modelo novo. */
  modelo?: TemplateView;
  salvando: boolean;
  onSalvar: (pronto: ModeloPronto) => void;
}) {
  const t = useT();
  const inicial = paraFormulario(lerConteudo(modelo?.components ?? []));
  const [nome, setNome] = useState(modelo?.name ?? "");
  const [idioma, setIdioma] = useState(modelo?.language ?? "pt_BR");
  const [categoria, setCategoria] = useState(modelo?.category ?? "");
  const [cabecalho, setCabecalho] = useState(inicial.cabecalho);
  const [exemploCabecalho, setExemploCabecalho] = useState("");
  const [corpo, setCorpo] = useState(inicial.corpo);
  const [exemplos, setExemplos] = useState<string[]>(inicial.exemplos);
  const [rodape, setRodape] = useState(inicial.rodape);
  const [botoes, setBotoes] = useState<BotaoDaDefinicao[]>(inicial.botoes);
  const tinhaImagem = lerConteudo(modelo?.components ?? []).header?.formato === "IMAGE";
  const [comImagem, setComImagem] = useState(tinhaImagem);
  // O identificador é o que a Meta revisa; o link é o que vai em cada envio.
  const [imagem, setImagem] = useState<{ handle: string; url: string } | null>(null);
  const [subindo, setSubindo] = useState(false);

  const nomeTecnico = nomeTecnicoDoModelo(nome);
  const nVariaveis = contarVariaveis(corpo);
  const semImagem = comImagem && !imagem;
  const components = montarComponents({
    body: corpo.trim(),
    footer: rodape,
    exemplos,
    cabecalho: { texto: cabecalho, midiaUrl: imagem?.handle ?? null, exemplo: exemploCabecalho },
    botoes,
    semCompletar: true,
  });
  const problemas = corpo.trim() === "" ? [] : problemasDoModelo(components, t);

  function mudarBotao(i: number, mudanca: Partial<BotaoDaDefinicao>) {
    setBotoes((atual) => atual.map((b, j) => (j === i ? { ...b, ...mudanca } : b)));
  }

  async function subirImagem(arquivo: File) {
    setSubindo(true);
    try {
      const fd = new FormData();
      fd.append("file", arquivo);
      const r = await fetch("/api/v1/channels/templates/media", { method: "POST", body: fd });
      const j = (await r.json().catch(() => ({}))) as {
        data?: { handle?: string; url?: string };
        error?: { message?: string };
      };
      if (!r.ok || !j.data?.handle || !j.data.url) {
        toast.error(j.error?.message ?? t("Não consegui subir a imagem."));
        return;
      }
      setImagem({ handle: j.data.handle, url: j.data.url });
      setComImagem(true);
      setCabecalho("");
    } catch {
      toast.error(t("Não consegui subir a imagem."));
    } finally {
      setSubindo(false);
    }
  }

  return (
    <Card className="grid gap-4 p-4 lg:grid-cols-[1fr_18rem]" data-testid="form-modelo-oficial">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <Input
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            placeholder="nome_do_modelo"
            aria-label={t("Nome do modelo")}
            disabled={!!modelo}
          />
          <select
            value={idioma}
            onChange={(e) => setIdioma(e.target.value)}
            aria-label={t("Idioma")}
            disabled={!!modelo}
            className={CAMPO}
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
            disabled={!!modelo}
            className={CAMPO}
          >
            <option value="">{t("Escolha a categoria")}</option>
            <option value="MARKETING">{t("Marketing — promoção, novidade, reengajamento")}</option>
            <option value="UTILITY">{t("Utilidade — aviso de pedido, agendamento, cobrança")}</option>
            {modelo?.category === "AUTHENTICATION" ? (
              <option value="AUTHENTICATION">{t("Autenticação — código de verificação")}</option>
            ) : null}
          </select>
        </div>
        {!modelo && nomeTecnico !== "" && nomeTecnico !== nome ? (
          <p className="text-xs text-muted-foreground" role="status">
            {t("Nome na Meta:")} <span className="font-mono">{nomeTecnico}</span>
          </p>
        ) : null}
        {!modelo ? (
          <p className="text-xs text-muted-foreground">
            {t(
              "Convite, oferta e novidade são marketing. Utilidade é só para algo que a pessoa já pediu ou agendou. A Meta pode mudar a categoria, e enviar marketing como utilidade leva a bloqueio.",
            )}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <input
            value={cabecalho}
            onChange={(e) => setCabecalho(e.target.value)}
            maxLength={LIMITE_CABECALHO}
            placeholder={t("Cabeçalho de texto (opcional)")}
            aria-label={t("Cabeçalho de texto")}
            disabled={comImagem}
            className={`${CAMPO} flex-1 disabled:opacity-50`}
          />
          <label className="flex h-9 cursor-pointer items-center rounded-md border border-dashed border-input px-3 text-sm text-muted-foreground hover:bg-muted">
            {subindo ? t("Subindo…") : comImagem ? t("Trocar imagem") : t("Subir imagem (JPG/PNG)")}
            <input
              type="file"
              accept="image/jpeg,image/png"
              className="hidden"
              aria-label={t("Imagem do cabeçalho")}
              disabled={subindo}
              onChange={(e) => {
                const arquivo = e.target.files?.[0];
                e.target.value = "";
                if (arquivo) void subirImagem(arquivo);
              }}
            />
          </label>
          {comImagem ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setComImagem(false);
                setImagem(null);
              }}
            >
              {t("Tirar imagem")}
            </Button>
          ) : null}
        </div>
        {tinhaImagem && semImagem ? (
          <p className="text-xs text-warning-fg">
            {t("Envie a imagem de novo: a Meta pede o arquivo em toda edição.")}
          </p>
        ) : null}
        {!comImagem && contarVariaveis(cabecalho) > 0 ? (
          <input
            value={exemploCabecalho}
            onChange={(e) => setExemploCabecalho(e.target.value)}
            placeholder={t("Exemplo para a variável do cabeçalho")}
            aria-label={t("Exemplo para a variável do cabeçalho")}
            className={CAMPO}
          />
        ) : null}

        <div className="flex flex-col gap-1">
          <textarea
            value={corpo}
            onChange={(e) => setCorpo(e.target.value)}
            placeholder={t("Texto da mensagem. Use {{1}}, {{2}} para os valores que mudam.")}
            aria-label={t("Corpo do modelo")}
            rows={6}
            className="rounded-md border border-input bg-background px-2 py-1 text-sm"
          />
          <span className="self-end text-xs text-muted-foreground">
            {corpo.length}/{LIMITE_CORPO}
          </span>
        </div>

        {nVariaveis > 0 && nVariaveis <= 20 ? (
          <div className="flex flex-col gap-2 rounded-md border border-border p-3">
            <p className="text-xs text-muted-foreground">
              {t("A Meta avalia o modelo com um exemplo de cada variável. Use um valor realista, sem dado de cliente.")}
            </p>
            {Array.from({ length: nVariaveis }, (_, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="w-12 shrink-0 font-mono text-xs text-muted-foreground">{`{{${i + 1}}}`}</span>
                <input
                  value={exemplos[i] ?? ""}
                  onChange={(e) =>
                    setExemplos((atual) =>
                      Array.from({ length: Math.max(nVariaveis, atual.length) }, (_, j) =>
                        j === i ? e.target.value : (atual[j] ?? ""),
                      ),
                    )
                  }
                  aria-label={`${t("Exemplo do valor")} ${i + 1}`}
                  className={`${CAMPO} flex-1`}
                />
              </div>
            ))}
          </div>
        ) : null}

        <input
          value={rodape}
          onChange={(e) => setRodape(e.target.value)}
          maxLength={LIMITE_RODAPE}
          placeholder={t("Rodapé (opcional) — texto pequeno no fim da mensagem")}
          aria-label={t("Rodapé")}
          className={CAMPO}
        />

        <div className="flex flex-col gap-2">
          {botoes.map((b, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <select
                value={b.tipo}
                onChange={(e) => mudarBotao(i, { tipo: e.target.value as BotaoDaDefinicao["tipo"] })}
                aria-label={`${t("Tipo do botão")} ${i + 1}`}
                className={CAMPO}
              >
                <option value="quick_reply">{t("Resposta rápida")}</option>
                <option value="url">{t("Abrir link")}</option>
                <option value="phone_number">{t("Ligar para um número")}</option>
              </select>
              <input
                value={b.texto}
                onChange={(e) => mudarBotao(i, { texto: e.target.value })}
                maxLength={LIMITE_TEXTO_DO_BOTAO}
                placeholder={t("Texto do botão")}
                aria-label={`${t("Texto do botão")} ${i + 1}`}
                className={`${CAMPO} flex-1`}
              />
              {b.tipo === "url" ? (
                <input
                  value={b.url ?? ""}
                  onChange={(e) => mudarBotao(i, { url: e.target.value })}
                  placeholder="https://"
                  aria-label={`${t("URL do botão")} ${i + 1}`}
                  className={`${CAMPO} flex-1`}
                />
              ) : null}
              {b.tipo === "phone_number" ? (
                <input
                  value={b.telefone ?? ""}
                  onChange={(e) => mudarBotao(i, { telefone: e.target.value })}
                  placeholder="+5511999999999"
                  aria-label={`${t("Telefone do botão")} ${i + 1}`}
                  className={`${CAMPO} flex-1`}
                />
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={`${t("Remover botão")} ${i + 1}`}
                onClick={() => setBotoes((atual) => atual.filter((_, j) => j !== i))}
              >
                {t("Remover")}
              </Button>
            </div>
          ))}
          {botoes.length < LIMITE_BOTOES ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => setBotoes((atual) => [...atual, { tipo: "quick_reply", texto: "" }])}
            >
              {t("Adicionar botão")} ({botoes.length}/{LIMITE_BOTOES})
            </Button>
          ) : null}
        </div>

        {modelo ? (
          <p className="text-xs text-muted-foreground">
            {t(
              "Ao salvar, o modelo volta para análise e sai das campanhas até ser aprovado de novo. Modelo aprovado aceita uma edição a cada 24 horas e dez em 30 dias.",
            )}
          </p>
        ) : null}
        {problemas.length > 0 || semImagem ? (
          <ul className="space-y-1 text-sm text-warning-fg" role="status" data-testid="problemas-do-modelo">
            {[...problemas, ...(semImagem ? [t("Envie a imagem do cabeçalho.")] : [])].map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        ) : null}
        <Button
          type="button"
          onClick={() =>
            onSalvar({
              name: modelo?.name ?? nomeTecnico,
              language: idioma,
              category: categoria,
              components,
              imagemUrl: comImagem ? (imagem?.url ?? null) : null,
            })
          }
          disabled={
            salvando ||
            subindo ||
            semImagem ||
            corpo.trim() === "" ||
            problemas.length > 0 ||
            categoria === "" ||
            (!modelo && nomeTecnico === "")
          }
        >
          {modelo ? t("Salvar edição") : t("Enviar para revisão")}
        </Button>
      </div>
      <PreviaDaDefinicao
        cabecalho={cabecalho}
        midiaUrl={comImagem ? (imagem?.url ?? "") : ""}
        corpo={corpo}
        rodape={rodape}
        botoes={botoes}
      />
    </Card>
  );
}
