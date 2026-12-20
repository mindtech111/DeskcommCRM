import { describe, expect, it } from "vitest";

import { escolherAtendenteDaResposta } from "./atribuicao-da-resposta";

describe("atribuição da resposta da campanha", () => {
  it("pessoa específica: sempre a mesma, o cursor não anda", () => {
    const escolha = escolherAtendenteDaResposta({
      modo: "specific",
      atendenteId: "fernanda",
      pool: ["outra"],
      cursor: 7,
    });
    expect(escolha).toEqual({ userId: "fernanda", proximoCursor: 7 });
  });

  it("rodízio: percorre o pool na ordem e avança o cursor", () => {
    const pool = ["ana", "bia", "caio"];
    const primeira = escolherAtendenteDaResposta({
      modo: "round_robin",
      atendenteId: null,
      pool,
      cursor: 0,
    });
    const segunda = escolherAtendenteDaResposta({
      modo: "round_robin",
      atendenteId: null,
      pool,
      cursor: primeira!.proximoCursor,
    });
    const quarta = escolherAtendenteDaResposta({
      modo: "round_robin",
      atendenteId: null,
      pool,
      cursor: 3,
    });
    expect(primeira).toEqual({ userId: "ana", proximoCursor: 1 });
    expect(segunda).toEqual({ userId: "bia", proximoCursor: 2 });
    expect(quarta).toEqual({ userId: "ana", proximoCursor: 4 });
  });

  it("sem modo configurado: ninguém é escolhido — vale a regra do número", () => {
    expect(
      escolherAtendenteDaResposta({
        modo: null,
        atendenteId: "fernanda",
        pool: ["ana"],
        cursor: 0,
      }),
    ).toBeNull();
  });
});
