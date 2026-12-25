"use client";
/**
 * Escolha do modelo aprovado e dos valores, quando o número exige definição.
 *
 * Os slots vêm da rota, derivados da definição — a tela não conta `{{n}}`.
 * Cada valor pode usar as variáveis da campanha (`{{nome}}`, `{{primeiro_nome}}`,
 * `{{telefone}}`); o envio interpola por destinatário.
 *
 * A prévia sai de `renderTemplatePreview`, o mesmo núcleo que monta o texto do
 * envio: escolher o modelo pelo nome, sem ver o que ele diz, é escolher no escuro.
 */
import { PreviaDaDefinicao } from "@/components/connections/PreviaDaDefinicao";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useTemplates, type TemplateView } from "@/hooks/channels/useTemplates";
import { rotaDeTemplates, type FonteDeTemplates } from "@/lib/channels/templates-fonte";
import { useT } from "@/hooks/i18n/useT";
import { DESCRICAO_DA_VARIAVEL, renderizar, VARIAVEIS_DA_CAMPANHA } from "@/lib/campanhas/renderizador";
import { renderTemplatePreview } from "@/lib/channels/meta/render-template";

export function ModeloOficialDaCampanha(props: {
  fonte: FonteDeTemplates | null | undefined;
  nome: string;
  idioma: string;
  valores: Record<string, string>;
  onNome: (nome: string, idioma: string, corpo: string, salvos: Record<string, string>) => void;
  onValor: (chave: string, valor: string) => void;
}) {
  const t = useT();
  const rota = props.fonte ? rotaDeTemplates(props.fonte) : null;
  const lista = useTemplates(rota);
  const aprovados = (lista.data?.data.templates ?? []).filter((m) => m.status === "APPROVED");
  const escolhido: TemplateView | undefined = aprovados.find(
    (m) => m.name === props.nome && m.language === props.idioma,
  );

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="modelo-oficial">{t("Modelo aprovado")}</Label>
        <select
          id="modelo-oficial"
          className="h-9 w-full rounded-md border border-border bg-surface px-2 text-sm"
          value={props.nome && props.idioma ? `${props.nome}::${props.idioma}` : ""}
          onChange={(e) => {
            const [nome, idioma] = e.target.value.split("::");
            const modelo = aprovados.find((m) => m.name === nome && m.language === idioma);
            const corpo = modelo?.previews?.find((p) => p.onde === "corpo")?.text ?? modelo?.name ?? "";
            props.onNome(nome ?? "", idioma ?? "pt_BR", corpo, modelo?.savedValues ?? {});
          }}
        >
          <option value="">{t("Escolha um modelo")}</option>
          {aprovados.map((m) => (
            <option key={`${m.name}::${m.language}`} value={`${m.name}::${m.language}`}>
              {m.name} ({m.language}){m.category === "MARKETING" ? ` · ${t("Marketing")}` : m.category === "UTILITY" ? ` · ${t("Utilidade")}` : ""}
            </option>
          ))}
        </select>
        {lista.isLoading && (
          <p className="text-sm text-muted-foreground">{t("Carregando modelos…")}</p>
        )}
        {!lista.isLoading && props.nome && aprovados.length > 0 && !escolhido && (
          <p className="text-sm text-warning-fg">
            {t("O modelo desta campanha não está mais aprovado neste número. Escolha outro.")}
          </p>
        )}
        {!lista.isLoading && aprovados.length === 0 && (
          <p className="text-sm text-warning-fg">
            {t("Nenhum modelo aprovado neste número. Crie e sincronize em Conexões.")}
          </p>
        )}
      </div>

      {escolhido && (escolhido.slots?.length ?? 0) > 0 && (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            {t("Preencha cada variável do modelo. Você pode usar os dados do contato.")}
          </p>
          {escolhido.slots.map((slot) => (
            <div key={slot.valueKey} className="space-y-1">
              <Label htmlFor={`slot-${slot.valueKey}`}>
                {slot.onde} · {`{{${slot.key}}}`}
              </Label>
              <Input
                id={`slot-${slot.valueKey}`}
                value={props.valores[slot.valueKey] ?? ""}
                onChange={(e) => props.onValor(slot.valueKey, e.target.value)}
              />
            </div>
          ))}
          <ul className="space-y-1 text-sm text-muted-foreground">
            {VARIAVEIS_DA_CAMPANHA.filter((v) => v !== "saudacao").map((v) => (
              <li key={v}>
                <span className="rounded-md bg-surface-elevated px-1 font-mono text-xs">{`{{${v}}}`}</span>{" "}
                — {t(DESCRICAO_DA_VARIAVEL[v])}
              </li>
            ))}
          </ul>
        </div>
      )}

      {escolhido && <PreviaDoModelo modelo={escolhido} valores={props.valores} />}
    </div>
  );
}

/** Quem aparece na prévia no lugar de `{{nome}}` e `{{telefone}}`. */
const PESSOA_DE_EXEMPLO = { nome: "Maria Silva", telefone: "+55 11 99999-0000" };

const TIPO_DO_BOTAO = { URL: "url", PHONE_NUMBER: "phone_number" } as const;

function PreviaDoModelo({ modelo, valores }: { modelo: TemplateView; valores: Record<string, string> }) {
  const t = useT();
  // Campo vazio vira um aviso no lugar dele: deixar o `{{1}}` cru parece texto do
  // modelo, e é justamente o buraco que impede o envio.
  const preenchidos = Object.fromEntries(
    (modelo.slots ?? []).map((s) => {
      const valor = (valores[s.valueKey] ?? "").trim();
      return [
        s.valueKey,
        valor === "" ? `[${t("preencher")} ${s.key}]` : renderizar(valor, PESSOA_DE_EXEMPLO).texto,
      ];
    }),
  );
  const previa = renderTemplatePreview(modelo.components ?? [], preenchidos, {
    name: modelo.name,
    language: modelo.language,
    parameterFormat: modelo.parameterFormat,
  });
  const imagem = previa.midia?.formato === "image" ? (previa.midia.link ?? "") : "";
  const imagemPronta = /^https?:\/\//.test(imagem);
  const semImagem =
    previa.midia && !imagemPronta
      ? previa.midia.formato === "image"
        ? `[${t("Imagem: falta o link")}]`
        : previa.midia.formato === "video"
          ? `[${t("Vídeo")}]`
          : `[${t("Documento")}]`
      : "";

  return (
    <div className="space-y-1" data-testid="previa-da-campanha">
      <PreviaDaDefinicao
        cabecalho={previa.cabecalho ?? semImagem}
        midiaUrl={imagemPronta ? imagem : ""}
        corpo={previa.corpo}
        rodape={previa.rodape ?? ""}
        botoes={previa.botoes.map((b) => ({
          tipo: TIPO_DO_BOTAO[b.tipo.toUpperCase() as keyof typeof TIPO_DO_BOTAO] ?? "quick_reply",
          texto: b.texto,
        }))}
      />
      <p className="text-sm text-muted-foreground">
        {t("Exemplo com o nome Maria Silva. Cada pessoa recebe com os dados dela.")}
        {previa.cards.length > 0 ? ` ${t("Os itens do carrossel não aparecem aqui.")}` : ""}
      </p>
    </div>
  );
}
