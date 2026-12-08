import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { htmlDoResumo, textoDoResumo, urlDoLogo } from "./html";
import { janelaDoResumo } from "./janela";
import { resumoVazio } from "./fixture";

describe("HTML do resumo", () => {
  const janela = janelaDoResumo(new Date("2026-12-07T09:00:00Z"));
  const dados = resumoVazio();
  dados.leads = { periodo: 2, anterior: 1, soma_7d: 31 };
  dados.whatsapp.enviadas_crm = 22;
  dados.whatsapp.enviadas_celular = 66;
  dados.whatsapp.mediana_min = 2.6;
  dados.funil = [{ nome: "Em contato", ganho: false, agora: 4, parados_7d: 3, parados_30d: 1 }];
  dados.gargalo = { nome: "Em contato", agora: 4, parados_7d: 3 };
  dados.canais = [{ canal: "Meta Ads", leads: 1 }];

  const html = htmlDoResumo({
    marcaNome: "Clínica Exemplo",
    logoUrl: "https://crm.exemplo.com/brand/inochi/logo-gold.png",
    janela,
    dados,
    acoes: ["Reconectar o WhatsApp: 1 sessão fora do ar."],
    linkCrm: "https://crm.exemplo.com/app/dashboard",
    linkDescadastro: "https://crm.exemplo.com/resumo-ceo/descadastro?t=abc.def",
    previa: true,
  });

  it("usa fonte de e-mail, o logo absoluto e as seções pedidas", () => {
    expect(html).toContain("Georgia");
    expect(html).toContain("Arial");
    expect(html).not.toContain("Cinzel");
    expect(html).not.toContain("Inter");
    expect(html).toContain('src="https://crm.exemplo.com/brand/inochi/logo-gold.png"');
    expect(html).toContain("Ver no CRM");
    expect(html).toContain("Deixar de receber o resumo diário");
    expect(html).toContain("Enviadas pelo celular da clínica");
    expect(html).toContain("Enviadas pelo CRM");
    expect(html).toContain("Este resumo cobre sábado e domingo.");
    expect(html).toContain("Em contato");
    expect(html).toContain("Meta Ads");
    expect(html).not.toMatch(/Agenda dos médicos/i);
  });

  it("não carrega nome, telefone nem texto de mensagem", () => {
    expect(html).not.toContain("+5511");
    expect(html).not.toContain("Paciente");
    expect(
      textoDoResumo({
        marcaNome: "Clínica Exemplo",
        logoUrl: "https://crm.exemplo.com/logo.png",
        janela,
        dados,
        acoes: [],
        linkCrm: "https://crm.exemplo.com/app/dashboard",
        linkDescadastro: null,
        previa: false,
      }),
    ).not.toContain("+5511");
  });

  it("o logo que não é do próprio CRM cai no arquivo estático", () => {
    expect(urlDoLogo("https://crm.exemplo.com", "https://cdn.outro.com/logo.png")).toBe(
      "https://crm.exemplo.com/brand/inochi/logo-gold.png",
    );
    expect(urlDoLogo("https://crm.exemplo.com", "/brand/inochi/logo.svg")).toBe(
      "https://crm.exemplo.com/brand/inochi/logo.svg",
    );
  });
});

describe("a função SQL não seleciona dado pessoal", () => {
  const sql = readFileSync("supabase/migrations/20261208120000_0699_resumo_ceo.sql", "utf8");

  it("não lê contato, telefone, título nem corpo", () => {
    expect(sql).not.toMatch(
      /contacts\.|phone_number|last_message_preview|\.body\b|l\.title|display_name/,
    );
    expect(sql).toContain("importacao_planilha");
    expect(sql).toContain("percentile_cont");
    expect(sql).toContain("external_device");
    expect(sql).toContain("consulta agendada");
  });

  it("só o service_role executa", () => {
    expect(sql).toContain(
      "revoke all on function public.fn_resumo_ceo(uuid, timestamptz, timestamptz) from public, anon, authenticated",
    );
    expect(sql).toContain(
      "grant execute on function public.fn_resumo_ceo(uuid, timestamptz, timestamptz) to service_role",
    );
  });
});
