import { describe, expect, it } from "vitest";

import { inicioDaJanela, janelaPosVendaDias } from "@/lib/leads/janela-pos-venda";
import { pipelineConfigPatchSchema } from "@/lib/schemas/settings";

describe("janela pós-venda — leitura", () => {
  it("ausente, zero, lixo e acima do teto ficam desligados", () => {
    expect(janelaPosVendaDias(undefined)).toBe(0);
    expect(janelaPosVendaDias({})).toBe(0);
    expect(janelaPosVendaDias({ janela_pos_venda_dias: 0 })).toBe(0);
    expect(janelaPosVendaDias({ janela_pos_venda_dias: -1 })).toBe(0);
    expect(janelaPosVendaDias({ janela_pos_venda_dias: 1.5 })).toBe(0);
    expect(janelaPosVendaDias({ janela_pos_venda_dias: "14" })).toBe(14);
    expect(janelaPosVendaDias({ janela_pos_venda_dias: "14 dias" })).toBe(0);
    expect(janelaPosVendaDias({ janela_pos_venda_dias: true })).toBe(0);
    expect(janelaPosVendaDias({ janela_pos_venda_dias: 3651 })).toBe(0);
  });

  it("14 liga, e o teto do schema é o mesmo número que a leitura aceita", () => {
    expect(janelaPosVendaDias({ janela_pos_venda_dias: 14 })).toBe(14);
    expect(pipelineConfigPatchSchema.safeParse({ janela_pos_venda_dias: 3650 }).success).toBe(true);
    expect(pipelineConfigPatchSchema.safeParse({ janela_pos_venda_dias: 3651 }).success).toBe(
      false,
    );
    expect(pipelineConfigPatchSchema.safeParse({ janela_pos_venda_dias: 0 }).success).toBe(true);
  });

  it("o início da janela é N dias de 24 h atrás, estrito", () => {
    const agora = Date.parse("2026-12-07T18:00:00.000Z");
    expect(inicioDaJanela(14, agora)).toBe("2026-11-23T18:00:00.000Z");
  });
});
