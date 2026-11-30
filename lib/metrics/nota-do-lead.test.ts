import { describe, expect, it } from "vitest";

import { notaDoLead } from "./nota-do-lead";

const agora = new Date("2026-11-30T12:00:00Z");
const base = { ultima_entrada: null, ultima_saida: null, probabilidade: null, interesse: null, dias_sem_contato: null, etapa: null };

describe("notaDoLead", () => {
  it("quente: respondeu ontem, etapa avançada e interesse conhecido", () => {
    const r = notaDoLead(
      { ...base, ultima_entrada: "2026-11-29T10:00:00Z", ultima_saida: "2026-11-29T11:00:00Z", probabilidade: 55, interesse: "Nutrologia", etapa: "Compareceu", dias_sem_contato: 1 },
      agora,
    );
    expect(r.nota).toBe("quente");
    expect(r.motivos).toContain("respondeu há 1 dia");
    expect(r.motivos).toContain("interesse em Nutrologia");
  });

  it("frio: nunca respondeu e está parado há semanas", () => {
    const r = notaDoLead({ ...base, probabilidade: 10, etapa: "Novo lead", dias_sem_contato: 20 }, agora);
    expect(r.nota).toBe("frio");
    expect(r.motivos).toContain("nunca respondeu");
    expect(r.motivos).toContain("20 dias sem atividade");
  });

  it("cliente esperando resposta soma ponto e aparece no motivo", () => {
    const r = notaDoLead({ ...base, ultima_entrada: "2026-11-25T10:00:00Z", ultima_saida: "2026-11-24T10:00:00Z", probabilidade: 40 }, agora);
    expect(r.motivos).toContain("aguardando nossa resposta");
    expect(r.nota).toBe("morno");
  });
});
