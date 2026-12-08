import { describe, expect, it } from "vitest";

import { avisoDeJanela, janelaDoResumo } from "./janela";

describe("janela do resumo do CEO", () => {
  it("segunda às 6h em São Paulo cobre sábado e domingo", () => {
    const janela = janelaDoResumo(new Date("2026-12-07T09:00:00Z"));
    expect(janela.fimDeSemana).toBe(true);
    expect(janela.dias).toBe(2);
    expect(janela.diaInicio).toBe("2026-12-05");
    expect(janela.diaFimExclusivo).toBe("2026-12-07");
    expect(janela.inicio).toBe("2026-12-05T00:00:00-03:00");
    expect(janela.fim).toBe("2026-12-07T00:00:00-03:00");
    expect(avisoDeJanela(janela)).toBe("Este resumo cobre sábado e domingo.");
    expect(janela.rotulo).toContain("05/12/2026");
    expect(janela.rotulo).toContain("06/12/2026");
  });

  it("terça cobre só a segunda", () => {
    const janela = janelaDoResumo(new Date("2026-12-08T09:00:00Z"));
    expect(janela.fimDeSemana).toBe(false);
    expect(janela.dias).toBe(1);
    expect(janela.diaInicio).toBe("2026-12-07");
    expect(janela.diaFimExclusivo).toBe("2026-12-08");
    expect(janela.rotulo.startsWith("segunda-feira")).toBe(true);
    expect(avisoDeJanela(janela)).toBeNull();
  });

  it("usa o calendário de São Paulo, não o de UTC", () => {
    // 02:00 UTC de 7/12 ainda é domingo 23:00 em São Paulo. Quem olhasse o
    // weekday em UTC chamaria isto de segunda e resumiria o fim de semana.
    const janela = janelaDoResumo(new Date("2026-12-07T02:00:00Z"));
    expect(janela.fimDeSemana).toBe(false);
    expect(janela.diaInicio).toBe("2026-12-05");
    expect(janela.diaFimExclusivo).toBe("2026-12-06");
  });
});
