/**
 * HTML do resumo do CEO. Tabelas de 600px, Georgia nos títulos e Arial no
 * corpo — o que cliente de e-mail desenha sem baixar fonte. O logo é sempre
 * uma URL absoluta servida pelo próprio CRM.
 */
import { comparar, compararComMedia, type Tom } from "./comparar";
import { avisoDeJanela, type JanelaDoResumo } from "./janela";
import type { ResumoCeo } from "./leitura";
import { fraseDoDia } from "./frase";
import { inteiro, minutos, percentual, reais } from "./moeda";

const H = "Georgia,'Times New Roman',serif";
const B = "Arial,Helvetica,sans-serif";

export interface EmailDoResumo {
  marcaNome: string;
  logoUrl: string;
  janela: JanelaDoResumo;
  dados: ResumoCeo;
  acoes: string[];
  linkCrm: string;
  linkDescadastro: string | null;
  previa: boolean;
}

export function urlDoLogo(base: string, logoUrl: string | null): string {
  const raiz = base.replace(/\/$/, "");
  if (logoUrl && logoUrl.startsWith("/") && !logoUrl.startsWith("//")) return `${raiz}${logoUrl}`;
  if (logoUrl && logoUrl.startsWith(`${raiz}/`)) return logoUrl;
  return `${raiz}/brand/inochi/logo-gold.png`;
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => {
    const mapa: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return mapa[c] ?? c;
  });
}

function cor(tom: Tom): string {
  if (tom === "cima") return "#3F6B4A";
  if (tom === "baixo") return "#9B3B2A";
  return "#6F6458";
}

function kpi(
  rotulo: string,
  valor: string,
  linhas: Array<{ texto: string; tom: Tom }>,
  faixa: string,
): string {
  const notas = linhas
    .map(
      (l) =>
        `<div style="font-family:${B};font-size:12px;line-height:18px;color:#6F6458;">${esc(l.texto).replace(/^[▲▼]/, (s) => `<span style="color:${cor(l.tom)};font-weight:bold;">${s}</span>`)}</div>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#FFFFFF;border:1px solid #DCCBB1;border-top:3px solid ${faixa};">
  <tr><td style="padding:12px 14px;">
    <div style="font-family:${B};font-size:10px;line-height:14px;letter-spacing:1px;color:#6F6458;text-transform:uppercase;">${esc(rotulo)}</div>
    <div style="font-family:${H};font-size:26px;line-height:32px;color:#3A342C;padding:4px 0;">${esc(valor)}</div>
    ${notas}
  </td></tr></table>`;
}

function secao(numero: string, titulo: string, sub: string, corpo: string): string {
  return `<tr><td style="padding:10px 14px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#FFFFFF;border:1px solid #DCCBB1;">
  <tr><td style="padding:20px 22px;">
    <div style="font-family:${H};font-size:15px;line-height:22px;color:#C6A16A;">${esc(numero)}</div>
    <div style="font-family:${H};font-size:18px;line-height:24px;color:#3A342C;">${esc(titulo)}</div>
    <div style="font-family:${B};font-size:12px;line-height:17px;color:#6F6458;padding-top:3px;">${esc(sub)}</div>
    <div style="height:12px;line-height:12px;font-size:1px;">&nbsp;</div>
    ${corpo}
  </td></tr>
</table></td></tr>`;
}

function linha(esq: string, dir: string, forte = false): string {
  const peso = forte ? "font-weight:bold;color:#9B3B2A;" : "color:#3A342C;";
  return `<tr>
    <td style="padding:6px 0;font-family:${B};font-size:14px;line-height:20px;color:#3A342C;border-bottom:1px solid #EFE7DC;">${esc(esq)}</td>
    <td align="right" style="padding:6px 0;font-family:${B};font-size:14px;line-height:20px;${peso}border-bottom:1px solid #EFE7DC;">${esc(dir)}</td>
  </tr>`;
}

function rotuloComparacao(janela: JanelaDoResumo): string {
  return janela.fimDeSemana ? "vs fim de semana anterior" : "vs dia anterior";
}

function pontos(
  atual: number,
  base: number,
  anterior: number,
  baseAnterior: number,
): { texto: string; tom: Tom } {
  if (base <= 0 || baseAnterior <= 0)
    return { texto: "Sem base nos 30 dias anteriores", tom: "igual" };
  const agora = atual / base;
  const antes = anterior / baseAnterior;
  const pp = Math.round((agora - antes) * 100);
  if (pp === 0) return { texto: "Igual aos 30 dias anteriores", tom: "igual" };
  const tom: Tom = pp > 0 ? "cima" : "baixo";
  return { texto: `${pp > 0 ? "▲" : "▼"} ${Math.abs(pp)} p.p. vs 30 dias anteriores`, tom };
}

function blocoWhatsapp(dados: ResumoCeo, janela: JanelaDoResumo): string {
  const w = dados.whatsapp;
  const rotulo = rotuloComparacao(janela);
  const vs = comparar(w.conversas, w.conversas_anterior, rotulo);
  const media = compararComMedia(w.conversas, w.conversas_soma_7d, janela.dias);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${[
    linha("Conversas com mensagem recebida", inteiro(w.conversas)),
    linha("Respondidas / sem resposta", `${inteiro(w.respondidas)} / ${inteiro(w.sem_resposta)}`),
    linha("Mediana do primeiro retorno", minutos(w.mediana_min)),
    linha("Aguardando agora", inteiro(w.aguardando_agora)),
    linha("Aguardando há mais de 24h", inteiro(w.aguardando_24h), w.aguardando_24h > 0),
    linha("Recebidas", inteiro(w.recebidas)),
    linha("Enviadas pelo CRM", inteiro(w.enviadas_crm)),
    linha("Enviadas pelo celular da clínica", inteiro(w.enviadas_celular)),
  ].join("")}</table>
  <div style="font-family:${B};font-size:12px;line-height:18px;color:#6F6458;padding-top:8px;">${esc(vs.texto)} · ${esc(media.texto)}. A mediana evita que um retorno de horas puxe o número.</div>`;
}

function blocoFunil(dados: ResumoCeo): string {
  const linhas = dados.funil
    .map((etapa) => {
      const parado = etapa.ganho ? "" : ` · ${inteiro(etapa.parados_7d)} há +7 dias`;
      const trinta =
        !etapa.ganho && etapa.parados_30d > 0 ? ` (${inteiro(etapa.parados_30d)} há +30)` : "";
      return linha(etapa.nome, `${inteiro(etapa.agora)}${parado}${trinta}`);
    })
    .join("");
  const g = dados.gargalo;
  const nota =
    g && g.parados_7d > 0
      ? `Gargalo: ${g.nome} concentra ${inteiro(g.parados_7d)} leads parados há mais de 7 dias (${inteiro(g.agora)} na etapa).`
      : g
        ? `Maior volume agora: ${g.nome}, com ${inteiro(g.agora)} leads. Nenhum está parado há mais de 7 dias.`
        : "O funil não tem etapa aberta para comparar.";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${linhas || linha("Funil", "sem etapas")}</table>
  <div style="font-family:${B};font-size:12px;line-height:18px;color:#A8791F;padding-top:8px;">${esc(nota)}</div>`;
}

function blocoVendas(dados: ResumoCeo): string {
  const meta = dados.receita.meta_cents;
  const pct = meta != null && meta > 0 ? percentual(dados.receita.mes_cents, meta) : "sem meta";
  const metaTxt = meta != null && meta > 0 ? reais(meta) : "não definida";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${[
    linha(
      "Fechado no mês",
      `${reais(dados.receita.mes_cents)} (${inteiro(dados.receita.vendas_mes)} vendas)`,
    ),
    linha("Meta mensal", metaTxt),
    linha("Percentual da meta", pct),
    linha(
      "Pipeline aberto com valor",
      `${reais(dados.pipeline_aberto.valor_cents)} (${inteiro(dados.pipeline_aberto.com_valor)} oportunidades)`,
    ),
  ].join("")}</table>
  <div style="font-family:${B};font-size:12px;line-height:18px;color:#6F6458;padding-top:8px;">Orçamentos formais não entram: o valor é o das oportunidades abertas.</div>`;
}

function blocoCanais(dados: ResumoCeo): string {
  const linhas = dados.canais.length
    ? dados.canais.map((c) => linha(c.canal, inteiro(c.leads))).join("")
    : linha("Nenhum lead novo no período", "0");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${linhas}</table>
  <div style="font-family:${B};font-size:12px;line-height:18px;color:#6F6458;padding-top:8px;">Custo por lead fica para uma próxima versão. A base importada de planilha não entra nesta conta.</div>`;
}

function blocoAcoes(acoes: string[]): string {
  if (acoes.length === 0) {
    return `<div style="font-family:${B};font-size:14px;line-height:20px;color:#6F6458;">Nenhuma ação automática nesta rodada. Os indicadores não dispararam as regras.</div>`;
  }
  const itens = acoes
    .map(
      (acao, i) =>
        `<tr><td valign="top" width="28" style="width:28px;font-family:${H};font-size:16px;line-height:22px;color:#C6A16A;padding:4px 0;">${i + 1}</td><td style="font-family:${B};font-size:14px;line-height:20px;color:#3A342C;padding:4px 0;">${esc(acao)}</td></tr>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${itens}</table>`;
}

function rotuloSessao(status: string): string {
  switch (status) {
    case "WORKING":
      return "conectado";
    case "STOPPED":
      return "parado";
    case "FAILED":
      return "com falha";
    case "SCAN_QR_CODE":
      return "aguardando leitura do QR";
    case "STARTING":
      return "iniciando";
    default:
      return "fora do ar";
  }
}

function blocoAlertas(dados: ResumoCeo): string {
  const sessoes = dados.alertas.sessoes;
  const conectadas = sessoes.filter((s) => s.status === "WORKING").reduce((s, x) => s + x.n, 0);
  const outras = sessoes.filter((s) => s.status !== "WORKING");
  const textoSessao =
    sessoes.length === 0
      ? "nenhuma sessão de WhatsApp"
      : outras.length === 0
        ? `${inteiro(conectadas)} conectada${conectadas === 1 ? "" : "s"}`
        : outras.map((s) => `${inteiro(s.n)} ${rotuloSessao(s.status)}`).join(", ");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${[
    linha(
      "Tarefas vencidas",
      inteiro(dados.alertas.tarefas_vencidas),
      dados.alertas.tarefas_vencidas > 0,
    ),
    linha(
      "Oportunidades abertas sem responsável",
      inteiro(dados.alertas.sem_responsavel),
      dados.alertas.sem_responsavel > 0,
    ),
    linha("WhatsApp", textoSessao, outras.length > 0),
  ].join("")}</table>`;
}

export function htmlDoResumo(email: EmailDoResumo): string {
  const { dados, janela } = email;
  const frase = fraseDoDia(janela, dados);
  const aviso = avisoDeJanela(janela);
  const rotulo = rotuloComparacao(janela);
  const conv = dados.conversao_30d;
  const taxa = percentual(conv.consultas, conv.leads);
  const venda30 = percentual(conv.vendas, conv.leads);
  const kpis = [
    kpi(
      "Receita fechada",
      reais(dados.receita.periodo_cents),
      [
        comparar(dados.receita.periodo_cents, dados.receita.anterior_cents, rotulo),
        compararComMedia(dados.receita.periodo_cents, dados.receita.soma_7d_cents, janela.dias),
      ],
      dados.receita.periodo_cents > 0 ? "#3F6B4A" : "#A8791F",
    ),
    kpi(
      "Consultas agendadas",
      inteiro(dados.consultas.entraram),
      [
        comparar(dados.consultas.entraram, dados.consultas.anterior, rotulo),
        compararComMedia(dados.consultas.entraram, dados.consultas.soma_7d, janela.dias),
      ],
      "#3F6B4A",
    ),
    kpi(
      "Novos leads",
      inteiro(dados.leads.periodo),
      [
        comparar(dados.leads.periodo, dados.leads.anterior, rotulo),
        compararComMedia(dados.leads.periodo, dados.leads.soma_7d, janela.dias),
      ],
      "#9B3B2A",
    ),
    kpi(
      "Conversão lead → consulta",
      taxa,
      [pontos(conv.consultas, conv.leads, conv.consultas_anterior, conv.leads_anterior)],
      "#A8791F",
    ),
  ];
  const avisoValor =
    dados.receita.vendas_30d_sem_valor > 0
      ? `<div style="font-family:${B};font-size:12px;line-height:18px;color:#A8791F;padding:8px 4px 0;">${esc(`${inteiro(dados.receita.vendas_30d_sem_valor)} das ${inteiro(dados.receita.vendas_30d)} vendas dos últimos 30 dias estão sem valor. A receita soma só o que foi preenchido.`)}</div>`
      : "";
  const consultaNota = dados.consultas.etapa
    ? `${inteiro(dados.consultas.agora)} na etapa ${dados.consultas.etapa} agora. Conversão do mês não cabe no dia: os últimos 30 dias fecharam ${venda30} de lead para venda.`
    : "A etapa Consulta agendada não está neste funil. O número de consultas fica em zero até ela existir.";
  const descadastro = email.linkDescadastro
    ? `<a href="${esc(email.linkDescadastro)}" style="color:#C9BBA7;">Deixar de receber o resumo diário</a>`
    : "O link para deixar de receber sai na mensagem enviada.";
  const previa = email.previa
    ? `<div style="font-family:${B};font-size:11px;line-height:16px;color:#C6A16A;padding-top:8px;">Prévia. Esta mensagem não foi enviada.</div>`
    : "";

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only">
<title>${esc(`Resumo diário · ${janela.rotulo}`)}</title>
</head>
<body style="margin:0;padding:0;background-color:#EFE7DC;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${esc(frase.titulo)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#EFE7DC" style="background-color:#EFE7DC;">
  <tr><td align="center" style="padding:0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:#FBF8F2;">
      <tr><td bgcolor="#2E2923" style="background-color:#2E2923;padding:26px 28px;">
        <img src="${esc(email.logoUrl)}" width="132" alt="${esc(email.marcaNome)}" style="display:block;width:132px;height:auto;border:0;">
        <div style="font-family:${B};font-size:11px;line-height:14px;letter-spacing:2px;color:#C6A16A;text-transform:uppercase;padding-top:18px;">Resumo diário do CRM</div>
        <div style="font-family:${H};font-size:26px;line-height:34px;color:#F3ECE1;padding-top:6px;">${esc(janela.rotulo)}</div>
        <div style="font-family:${B};font-size:12px;line-height:17px;color:#C9BBA7;padding-top:4px;">${esc(email.marcaNome)} · segunda a sexta, 6h (São Paulo)</div>
        ${aviso ? `<div style="font-family:${B};font-size:12px;line-height:17px;color:#C6A16A;padding-top:6px;">${esc(aviso)}</div>` : ""}
        ${previa}
      </td></tr>
      <tr><td style="padding:14px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#FFFFFF;border:1px solid #DCCBB1;">
          <tr><td style="padding:20px 22px;">
            <div style="font-family:${B};font-size:11px;line-height:14px;letter-spacing:2px;color:#856839;text-transform:uppercase;">O dia em uma frase</div>
            <div style="font-family:${H};font-size:22px;line-height:30px;color:#3A342C;padding-top:8px;">${esc(frase.titulo)}</div>
            <div style="font-family:${B};font-size:13px;line-height:20px;color:#6F6458;padding-top:8px;">${esc(frase.apoio)}</div>
          </td></tr>
        </table>
      </td></tr>
      <tr><td style="padding:0 14px 8px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          <tr>
            <td width="49%" valign="top" style="width:49%;">${kpis[0] ?? ""}</td>
            <td width="2%" style="width:2%;font-size:1px;">&nbsp;</td>
            <td width="49%" valign="top" style="width:49%;">${kpis[1] ?? ""}</td>
          </tr>
          <tr><td colspan="3" style="height:8px;line-height:8px;font-size:1px;">&nbsp;</td></tr>
          <tr>
            <td width="49%" valign="top">${kpis[2] ?? ""}</td>
            <td></td>
            <td width="49%" valign="top">${kpis[3] ?? ""}</td>
          </tr>
        </table>
        ${avisoValor}
        <div style="font-family:${B};font-size:12px;line-height:18px;color:#6F6458;padding-top:8px;">${esc(consultaNota)} A conversão do card é dos últimos 30 dias, não do dia: o volume de um dia não segura percentual.</div>
      </td></tr>
      ${secao("01", "Atendimento no WhatsApp", "Conversas que receberam mensagem e a mediana do primeiro retorno", blocoWhatsapp(dados, janela))}
      ${secao("02", "Funil", "Leads em cada etapa agora, e quantos estão parados há mais de 7 dias", blocoFunil(dados))}
      ${secao("03", "Vendas no mês", "Mês até agora, contra a meta, e o pipeline aberto que tem valor", blocoVendas(dados))}
      ${secao("04", "Origem dos leads", "Canais do período. Sem custo por lead.", blocoCanais(dados))}
      ${secao("05", "O que fazer agora", "Três sugestões, no máximo, por regra fixa. Sem modelo de IA.", blocoAcoes(email.acoes))}
      ${secao("06", "Alertas", "Tarefa vencida, oportunidade sem dono e sessão de WhatsApp", blocoAlertas(dados))}
      <tr><td style="padding:8px 22px 28px;">
        <a href="${esc(email.linkCrm)}" style="background-color:#856839;color:#FFFFFF;font-family:${B};font-size:14px;font-weight:bold;line-height:18px;padding:12px 22px;text-decoration:none;display:inline-block;">Ver no CRM</a>
        <div style="font-family:${B};font-size:11px;line-height:16px;color:#6F6458;padding-top:16px;">Você recebe este resumo de segunda a sexta, às 6h (horário de São Paulo). ${descadastro}</div>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

export function textoDoResumo(email: EmailDoResumo): string {
  const { dados, janela } = email;
  const frase = fraseDoDia(janela, dados);
  const linhas = [
    `Resumo diário · ${janela.rotulo}`,
    email.marcaNome,
    avisoDeJanela(janela) ?? "",
    frase.titulo,
    frase.apoio,
    `Receita: ${reais(dados.receita.periodo_cents)}`,
    `Consultas agendadas no período: ${inteiro(dados.consultas.entraram)} (${inteiro(dados.consultas.agora)} na etapa agora)`,
    `Leads novos: ${inteiro(dados.leads.periodo)}`,
    `Conversão 30 dias, lead para consulta: ${percentual(dados.conversao_30d.consultas, dados.conversao_30d.leads)}`,
    `WhatsApp: ${inteiro(dados.whatsapp.conversas)} conversas, mediana ${minutos(dados.whatsapp.mediana_min)}, ${inteiro(dados.whatsapp.sem_resposta)} sem resposta`,
    `Enviadas pelo CRM: ${inteiro(dados.whatsapp.enviadas_crm)}. Pelo celular da clínica: ${inteiro(dados.whatsapp.enviadas_celular)}`,
    `Aguardando agora: ${inteiro(dados.whatsapp.aguardando_agora)}. Há mais de 24h: ${inteiro(dados.whatsapp.aguardando_24h)}`,
    `Mês: ${reais(dados.receita.mes_cents)} de ${dados.receita.meta_cents != null ? reais(dados.receita.meta_cents) : "meta não definida"}`,
    `Pipeline aberto com valor: ${reais(dados.pipeline_aberto.valor_cents)}`,
    ...email.acoes.map((acao, i) => `${i + 1}. ${acao}`),
    `Tarefas vencidas: ${inteiro(dados.alertas.tarefas_vencidas)}`,
    `Sem responsável: ${inteiro(dados.alertas.sem_responsavel)}`,
    email.linkCrm,
    email.linkDescadastro ?? "",
  ];
  return linhas.filter((l) => l.length > 0).join("\n");
}
