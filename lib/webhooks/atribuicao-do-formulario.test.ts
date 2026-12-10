import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  atribuicaoDeFormulario,
  estamparAtribuicaoDoFormulario,
} from "@/lib/webhooks/atribuicao-do-formulario";

const AGORA = 1_700_000_000_000;

describe("atribuicaoDeFormulario", () => {
  it("formulário com utm da Meta e fbclid vira site, sem clique no ad_source_id", () => {
    const meta = atribuicaoDeFormulario(
      {
        source_metadata: { utm_source: "facebook", utm_campaign: "maio" },
        custom_fields: { fbclid: "IwAR1abc", fbp: "fb.1.1596403881668.1116446470" },
      },
      AGORA,
    );
    expect(meta).toMatchObject({
      ad_platform: "site",
      ad_source_id: null,
      origem: "site",
      utm_source: "facebook",
      utm_campaign: "maio",
      fbclid: "IwAR1abc",
      fbp: "fb.1.1596403881668.1116446470",
      fbc: `fb.1.${AGORA}.IwAR1abc`,
    });
    expect(meta).not.toHaveProperty("ad_raw");
  });

  it("gclid vai para onde o Google lê, e wbraid/gbraid ficam no conjunto", () => {
    const soGclid = atribuicaoDeFormulario(
      { source_metadata: {}, custom_fields: { gclid: "Cj0KCQjw" } },
      AGORA,
    );
    expect(soGclid).toMatchObject({
      ad_platform: "site",
      ad_source_id: "Cj0KCQjw",
      gclid: "Cj0KCQjw",
      ad_raw: { click_identifiers: { gclid: "Cj0KCQjw" } },
    });

    const braid = atribuicaoDeFormulario(
      { source_metadata: { utm_source: "google" }, custom_fields: { wbraid: "wbraid-1" } },
      AGORA,
    );
    expect(braid).toMatchObject({
      ad_source_id: "wbraid-1",
      ad_raw: { click_identifiers: { wbraid: "wbraid-1" } },
    });
  });

  it("utm da Meta no mesmo envio que o gclid não promove o clique a ad_source_id", () => {
    const meta = atribuicaoDeFormulario(
      {
        source_metadata: { utm_source: "instagram" },
        custom_fields: { gclid: "Cj0KCQjw", fbclid: "IwAR1abc", fbc: "fb.1.1.IwAR1abc" },
      },
      AGORA,
    );
    expect(meta?.ad_source_id).toBeNull();
    expect(meta).not.toHaveProperty("ad_raw");
    expect(meta).toMatchObject({
      gclid: "Cj0KCQjw",
      fbc: "fb.1.1.IwAR1abc",
      utm_source: "instagram",
    });
  });

  it("sem origem não carimba ad_platform — um anúncio posterior ainda pode ser o primeiro toque", () => {
    expect(
      atribuicaoDeFormulario({
        source_metadata: {},
        custom_fields: { empresa: "ACME", nome: "Ana" },
      }),
    ).toBeNull();
  });

  it("lt_utm_source supre utm_source ausente e o valor sujo não entra", () => {
    const meta = atribuicaoDeFormulario(
      {
        source_metadata: {},
        custom_fields: { lt_utm_source: "facebook", gclid: "{gclid}", fbp: "não é cookie" },
      },
      AGORA,
    );
    expect(meta).toMatchObject({ utm_source: "facebook", lt_utm_source: "facebook" });
    expect(meta).not.toHaveProperty("gclid");
    expect(meta).not.toHaveProperty("fbp");
  });

  it("utm explícita vence o custom_field homônimo", () => {
    const meta = atribuicaoDeFormulario({
      source_metadata: { utm_source: "facebook" },
      custom_fields: { utm_source: "google" },
    });
    expect(meta?.utm_source).toBe("facebook");
  });
});

describe("estamparAtribuicaoDoFormulario", () => {
  it("chama a função que não reescreve source, com organização e contato", async () => {
    const rpc = vi.fn(async () => ({ error: null }));
    await estamparAtribuicaoDoFormulario({ rpc } as never, "org-1", "contato-1", {
      source_metadata: { utm_source: "facebook" },
      custom_fields: { fbclid: "IwAR1abc" },
    });
    expect(rpc).toHaveBeenCalledTimes(1);
    const [nome, params] = rpc.mock.calls[0] as unknown as [
      string,
      { p_org: string; p_contact: string; p_metadata: Record<string, unknown> },
    ];
    expect(nome).toBe("fn_estampar_origem_de_formulario");
    expect(params.p_org).toBe("org-1");
    expect(params.p_contact).toBe("contato-1");
    expect(params.p_metadata.ad_platform).toBe("site");
  });

  it("envio sem origem não chama o banco", async () => {
    const rpc = vi.fn();
    await estamparAtribuicaoDoFormulario({ rpc } as never, "org-1", "contato-1", {
      source_metadata: {},
      custom_fields: { empresa: "ACME" },
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("falha da gravação não derruba o chamador", async () => {
    const rpc = vi.fn(async () => {
      throw new Error("rede");
    });
    await expect(
      estamparAtribuicaoDoFormulario({ rpc } as never, "org-1", "contato-1", {
        source_metadata: { utm_source: "facebook" },
        custom_fields: {},
      }),
    ).resolves.toBeUndefined();
  });
});

describe("a função no schema", () => {
  const migration = readFileSync(
    join(
      process.cwd(),
      "supabase/migrations/20261210120000_0703_origem_de_formulario_na_conversao.sql",
    ),
    "utf8",
  );
  const baseline = readFileSync(join(process.cwd(), "supabase/baseline.sql"), "utf8");
  const inicio = baseline.lastIndexOf(
    "create or replace function public.fn_estampar_origem_de_formulario",
  );
  const ultimo = baseline.slice(inicio, baseline.indexOf("notify pgrst, 'reload schema';", inicio));

  it("não reescreve source, filtra a organização e só grava no primeiro toque", () => {
    for (const sql of [migration, ultimo]) {
      expect(sql).toContain("organization_id = p_org");
      expect(sql).toContain("source_metadata->>'ad_platform' is null");
      expect(sql).not.toMatch(/set\s+source\s*=/i);
      expect(sql).toContain(
        "revoke execute on function public.fn_estampar_origem_de_formulario(uuid, uuid, jsonb) from public, anon, authenticated",
      );
    }
    const varredura = baseline.indexOf("-- ---- VARREDURA anon:");
    expect(
      baseline.lastIndexOf("create or replace function public.fn_estampar_origem_de_formulario"),
    ).toBeLessThan(varredura);
  });
});
