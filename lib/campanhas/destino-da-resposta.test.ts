import { describe, expect, it } from "vitest";

import { decidirCardDaResposta } from "./destino-da-resposta";

const JORNADA = "funil-jornada";
const BASE_VB = "funil-base-vb";

describe("card da resposta da campanha", () => {
  it("card aberto noutro funil: MOVE o mesmo card, sem criar outro", () => {
    const d = decidirCardDaResposta(
      [{ id: "card-base", pipeline_id: BASE_VB, updated_at: "2026-12-01T00:00:00.000Z" }],
      JORNADA,
    );
    expect(d).toEqual({ acao: "mover", leadId: "card-base" });
  });

  it("sem card aberto: nasce um no funil alvo", () => {
    expect(decidirCardDaResposta([], JORNADA)).toEqual({ acao: "criar" });
  });

  it("já está no funil alvo: fica, sem duplicar", () => {
    const d = decidirCardDaResposta(
      [
        { id: "card-jornada", pipeline_id: JORNADA },
        { id: "card-base", pipeline_id: BASE_VB },
      ],
      JORNADA,
    );
    expect(d).toEqual({ acao: "manter", leadId: "card-jornada" });
  });
});
