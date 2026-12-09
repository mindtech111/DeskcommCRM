import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { customFieldSchema } from "@/lib/schemas/settings";

import {
  CHAVE_TIPO_DE_COMPRA,
  agregarCompras,
  dataDaCompra,
  definicaoTipoDeCompra,
  diasDeCalendario,
  garantirTipoDeCompra,
  rotuloDoTipo,
  type NegocioParaCompra,
} from "./compras";

const FUNIL = "11111111-1111-4111-8111-111111111111";

function negocio(
  parcial: Partial<NegocioParaCompra> & Pick<NegocioParaCompra, "id">,
): NegocioParaCompra {
  return {
    title: "Negócio",
    status: "won",
    value_cents: 0,
    currency: "BRL",
    closed_at: null,
    pipeline_id: FUNIL,
    pipeline_name: "Clínica",
    custom_fields: {},
    ...parcial,
  };
}

describe("agregarCompras", () => {
  it("soma R$ 395 em 13/11 e R$ 19.800 em 25/11: total 20.195, duas compras, 12 dias", () => {
    const resumo = agregarCompras([
      negocio({
        id: "b",
        title: "Programa 6 meses",
        value_cents: 1_980_000,
        closed_at: "2026-11-25T12:00:00.000Z",
        custom_fields: { tipo_de_compra: "pacote" },
      }),
      negocio({
        id: "a",
        title: "Consulta",
        value_cents: 39_500,
        closed_at: "2026-11-13T12:00:00.000Z",
        custom_fields: { tipo_de_compra: "consulta" },
      }),
    ]);

    expect(resumo.quantidade).toBe(2);
    expect(resumo.totais).toEqual([{ currency: "BRL", value_cents: 2_019_500 }]);
    expect(resumo.media_dias).toBe(12);
    expect(dataDaCompra(resumo.primeira_em)).toBe("13/11/2026");
    expect(dataDaCompra(resumo.ultima_em)).toBe("25/11/2026");
    expect(resumo.compras.map((c) => c.title)).toEqual(["Consulta", "Programa 6 meses"]);
    expect(resumo.compras[0]?.dias_desde_anterior).toBeNull();
    expect(resumo.compras[1]?.dias_desde_anterior).toBe(12);
    expect(resumo.compras.map((c) => c.tipo)).toEqual(["Consulta", "Pacote/Acompanhamento"]);
    expect(resumo.compras.every((c) => c.possivel_duplicata)).toBe(false);
    expect(resumo.compras[1]?.href).toBe(`/app/pipelines/${FUNIL}?lead=b`);
  });

  it("contato sem ganho: lista vazia e nenhum total", () => {
    const resumo = agregarCompras([]);
    expect(resumo).toMatchObject({
      totais: [],
      quantidade: 0,
      primeira_em: null,
      ultima_em: null,
      media_dias: null,
      compras: [],
    });
  });

  it("aberto e perdido não entram na lista, no total nem no aviso de duplicata", () => {
    const resumo = agregarCompras([
      negocio({
        id: "ganho",
        title: "Pago",
        value_cents: 39_500,
        closed_at: "2026-11-13T00:00:00.000Z",
      }),
      negocio({
        id: "aberto",
        title: "Em conversa",
        status: "open",
        value_cents: 39_500,
        closed_at: "2026-11-20T00:00:00.000Z",
      }),
      negocio({
        id: "perdido",
        title: "Desistiu",
        status: "lost",
        value_cents: 1_980_000,
        closed_at: "2026-11-25T00:00:00.000Z",
      }),
    ]);

    expect(resumo.quantidade).toBe(1);
    expect(resumo.totais).toEqual([{ currency: "BRL", value_cents: 39_500 }]);
    expect(resumo.compras.map((c) => c.id)).toEqual(["ganho"]);
    expect(resumo.compras[0]?.possivel_duplicata).toBe(false);
    expect(resumo.media_dias).toBeNull();
  });

  it("marca possível duplicata quando o mesmo valor se repete em até 60 dias", () => {
    const resumo = agregarCompras([
      negocio({ id: "a", value_cents: 39_500, closed_at: "2026-11-01T00:00:00.000Z" }),
      negocio({ id: "b", value_cents: 39_500, closed_at: "2026-11-20T00:00:00.000Z" }),
      negocio({ id: "c", value_cents: 1_980_000, closed_at: "2026-11-20T00:00:00.000Z" }),
    ]);

    const porId = new Map(resumo.compras.map((c) => [c.id, c.possivel_duplicata]));
    expect(porId.get("a")).toBe(true);
    expect(porId.get("b")).toBe(true);
    expect(porId.get("c")).toBe(false);
  });

  it("61 dias ou moeda diferente não é duplicata; o mesmo dia é", () => {
    const longe = agregarCompras([
      negocio({ id: "a", value_cents: 39_500, closed_at: "2026-11-01T00:00:00.000Z" }),
      negocio({ id: "b", value_cents: 39_500, closed_at: "2027-01-01T00:00:00.000Z" }),
    ]);
    expect(diasDeCalendario("2026-11-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z")).toBe(61);
    expect(longe.compras.every((c) => !c.possivel_duplicata)).toBe(true);

    const outraMoeda = agregarCompras([
      negocio({
        id: "a",
        value_cents: 39_500,
        currency: "BRL",
        closed_at: "2026-11-01T00:00:00.000Z",
      }),
      negocio({
        id: "b",
        value_cents: 39_500,
        currency: "USD",
        closed_at: "2026-11-02T00:00:00.000Z",
      }),
    ]);
    expect(outraMoeda.compras.every((c) => !c.possivel_duplicata)).toBe(true);
    expect(outraMoeda.totais).toEqual([
      { currency: "BRL", value_cents: 39_500 },
      { currency: "USD", value_cents: 39_500 },
    ]);

    const mesmoDia = agregarCompras([
      negocio({ id: "a", value_cents: 10_000, closed_at: "2026-11-13T08:00:00.000Z" }),
      negocio({ id: "b", value_cents: 10_000, closed_at: "2026-11-13T18:00:00.000Z" }),
    ]);
    expect(mesmoDia.compras.every((c) => c.possivel_duplicata)).toBe(true);
    expect(mesmoDia.compras[1]?.dias_desde_anterior).toBe(0);
    expect(mesmoDia.media_dias).toBe(0);
  });

  it("valor ou data ausentes não viram zero falso nem duplicata", () => {
    const resumo = agregarCompras([
      negocio({ id: "a", value_cents: null, closed_at: "2026-11-01T00:00:00.000Z" }),
      negocio({ id: "b", value_cents: null, closed_at: "2026-11-02T00:00:00.000Z" }),
      negocio({ id: "c", value_cents: 39_500, closed_at: null }),
    ]);
    expect(resumo.quantidade).toBe(3);
    // Os dois sem valor não entram na soma; o que tem valor entra mesmo sem data.
    expect(resumo.totais).toEqual([{ currency: "BRL", value_cents: 39_500 }]);
    expect(resumo.compras.every((c) => !c.possivel_duplicata)).toBe(true);
    expect(resumo.compras.map((c) => c.id)).toEqual(["a", "b", "c"]);
    expect(resumo.media_dias).toBe(1);
    expect(resumo.compras[2]?.dias_desde_anterior).toBeNull();
  });

  it("a média é dos intervalos consecutivos, com uma casa", () => {
    const resumo = agregarCompras([
      negocio({ id: "a", value_cents: 100, closed_at: "2026-01-01T00:00:00.000Z" }),
      negocio({ id: "b", value_cents: 200, closed_at: "2026-01-11T00:00:00.000Z" }),
      negocio({ id: "c", value_cents: 300, closed_at: "2026-01-26T00:00:00.000Z" }),
    ]);
    expect(resumo.compras.map((c) => c.dias_desde_anterior)).toEqual([null, 10, 15]);
    expect(resumo.media_dias).toBe(12.5);
  });
});

describe("tipo de compra", () => {
  it("a definição pronta passa no schema do campo do funil e não duplica", () => {
    const definicao = definicaoTipoDeCompra();
    expect(customFieldSchema.safeParse(definicao).success).toBe(true);
    expect(definicao.key).toBe(CHAVE_TIPO_DE_COMPRA);
    expect(definicao.options?.map((o) => o.label)).toEqual([
      "Consulta",
      "Exame",
      "Pacote/Acompanhamento",
      "Soroterapia/Injetável",
      "Outro",
    ]);

    const comCampo = garantirTipoDeCompra([]);
    expect(garantirTipoDeCompra(comCampo)).toEqual(comCampo);
    expect(
      garantirTipoDeCompra(
        Array.from({ length: 50 }, (_, i) => ({
          key: `campo_${i}`,
          label: `Campo ${i}`,
          type: "text" as const,
        })),
      ),
    ).toHaveLength(50);
  });

  it("lê o valor canônico e também um select criado à mão com o mesmo rótulo", () => {
    expect(rotuloDoTipo({ tipo_de_compra: "consulta" }, null)).toBe("Consulta");
    expect(rotuloDoTipo({ tipo_de_compra: "  " }, null)).toBeNull();
    expect(
      rotuloDoTipo(
        { servico: "exame" },
        {
          fields: [
            {
              key: "servico",
              label: "Tipo de compra",
              type: "select",
              options: [{ value: "exame", label: "Exame" }],
            },
          ],
        },
      ),
    ).toBe("Exame");
    expect(rotuloDoTipo({ tipo_de_compra: "vip" }, null)).toBe("vip");
  });
});

describe("a conta de compras não entra nas métricas", () => {
  const alvos = [
    "app/api/v1/metrics/dashboard/route.ts",
    "app/api/v1/metrics/painel/comercial/route.ts",
    "app/api/v1/metrics/painel/route.ts",
    "app/api/v1/cron/resumo-ceo/route.ts",
    "lib/metrics/painel-comercial.ts",
    "lib/resumo-ceo/leitura.ts",
    "app/app/painel/_components/VisaoComercial.tsx",
  ];

  it("painel comercial, dashboard e resumo do CEO não importam esta agregação", () => {
    const raiz = join(__dirname, "..", "..");
    for (const alvo of alvos) {
      const fonte = readFileSync(join(raiz, alvo), "utf8");
      expect(fonte, alvo).not.toContain("agregarCompras");
      expect(fonte, alvo).not.toContain("lib/contacts/compras");
    }
  });

  it("a rota lê pela sessão, filtra ganho e não usa service role", () => {
    const fonte = readFileSync(
      join(__dirname, "..", "..", "app/api/v1/contacts/[id]/compras/route.ts"),
      "utf8",
    );
    expect(fonte).toContain("createClient");
    expect(fonte).not.toContain("createAdminClient");
    expect(fonte).toContain('.eq("status", "won")');
    expect(fonte).toContain("requireRole");
  });
});
