/**
 * Janela do resumo do CEO, no calendário de São Paulo.
 *
 * O cron dispara às 09:00 UTC (06:00 em America/Sao_Paulo). O dia que importa
 * é o do relógio de parede, não o de UTC: 02:00 UTC de uma segunda ainda é
 * domingo à noite em São Paulo.
 *
 * Segunda cobre sábado e domingo inteiros. Terça a domingo cobrem o dia
 * anterior. O agendador só chama de segunda a sexta; a função continua
 * definida nos outros dias para a prévia.
 *
 * O Brasil não tem horário de verão desde 2019. O offset -03:00 é o de
 * America/Sao_Paulo o ano inteiro; a data civil vem do fuso, não do offset.
 */

const FUSO = "America/Sao_Paulo";
const OFFSET = "-03:00";

const NOMES = [
  "domingo",
  "segunda-feira",
  "terça-feira",
  "quarta-feira",
  "quinta-feira",
  "sexta-feira",
  "sábado",
] as const;

export interface PartesSP {
  ano: number;
  mes: number;
  dia: number;
  /** 0 = domingo … 6 = sábado, no calendário de São Paulo. */
  diaDaSemana: number;
}

export interface JanelaDoResumo {
  /** Inclusivo, com offset de São Paulo. */
  inicio: string;
  /** Exclusivo. */
  fim: string;
  diaInicio: string;
  diaFimExclusivo: string;
  /** Segunda-feira: sábado 00:00 até segunda 00:00. */
  fimDeSemana: boolean;
  dias: number;
  /** Data que o assunto e o cabeçalho mostram. */
  rotulo: string;
}

const SEMANA: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function partesEmSaoPaulo(agora: Date): PartesSP {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: FUSO,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(agora);
  const pegar = (tipo: Intl.DateTimeFormatPartTypes) =>
    partes.find((p) => p.type === tipo)?.value ?? "";
  const diaDaSemana = SEMANA[pegar("weekday")] ?? 0;
  return {
    ano: Number(pegar("year")),
    mes: Number(pegar("month")),
    dia: Number(pegar("day")),
    diaDaSemana,
  };
}

function iso(ano: number, mes: number, dia: number): string {
  return `${String(ano).padStart(4, "0")}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

/** Soma dias civis a uma data AAAA-MM-DD, ao meio-dia UTC para não cruzar o dia. */
export function somarDias(dia: string, delta: number): string {
  const t = new Date(`${dia}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + delta);
  return t.toISOString().slice(0, 10);
}

export function diaDaSemanaDe(dia: string): number {
  return partesEmSaoPaulo(new Date(`${dia}T12:00:00${OFFSET}`)).diaDaSemana;
}

export function formatarDia(dia: string): string {
  const [ano, mes, d] = dia.split("-");
  return `${d}/${mes}/${ano}`;
}

export function nomeDoDia(diaDaSemana: number): string {
  return NOMES[diaDaSemana] ?? "dia";
}

export function diasNoMes(ano: number, mes: number): number {
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate();
}

export function janelaDoResumo(agora: Date): JanelaDoResumo {
  const hoje = partesEmSaoPaulo(agora);
  const diaHoje = iso(hoje.ano, hoje.mes, hoje.dia);
  const ontem = somarDias(diaHoje, -1);
  const fimDeSemana = hoje.diaDaSemana === 1;
  const diaInicio = fimDeSemana ? somarDias(diaHoje, -2) : ontem;
  const rotulo = fimDeSemana
    ? `Fim de semana, ${formatarDia(diaInicio)} e ${formatarDia(ontem)}`
    : `${nomeDoDia(diaDaSemanaDe(diaInicio))}, ${formatarDia(diaInicio)}`;
  return {
    inicio: `${diaInicio}T00:00:00${OFFSET}`,
    fim: `${diaHoje}T00:00:00${OFFSET}`,
    diaInicio,
    diaFimExclusivo: diaHoje,
    fimDeSemana,
    dias: fimDeSemana ? 2 : 1,
    rotulo,
  };
}

export function avisoDeJanela(janela: JanelaDoResumo): string | null {
  return janela.fimDeSemana ? "Este resumo cobre sábado e domingo." : null;
}
