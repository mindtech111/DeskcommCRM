/**
 * Lead de formulário na conversão offline.
 *
 * O que este arquivo trava:
 *  - utm_source da Meta + fbclid no contato carimbado pelo formulário é Meta;
 *  - gclid (ou wbraid) no click_identifiers é Google;
 *  - contato sem isso continua sem_atribuicao;
 *  - WhatsApp (ctwa) e a página antiga com gclid solto no metadata não mudam de plataforma;
 *  - a CAPI leva fbc, fbp e o e-mail em hash quando existem, e o fio sem eles fica igual;
 *  - o event_id da deduplicação continua sendo o do lead, não o do formulário.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { lerAtribuicao } from "@/lib/conversoes/leitura-da-atribuicao";
import { INTERNOS, transporteMeta } from "@/lib/plataformas-de-anuncio/meta/conversions";
import type { ConversaoOffline } from "@/lib/plataformas-de-anuncio/types";
import { atribuicaoDeFormulario } from "@/lib/webhooks/atribuicao-do-formulario";

const ORG = "11111111-1111-1111-1111-111111111111";
const CONTATO = "33333333-3333-3333-3333-333333333333";
const LEAD = "22222222-2222-2222-2222-222222222222";
const AGORA = 1_700_000_000_000;

function adminCom(contato: Record<string, unknown>) {
  return {
    from() {
      const construtor = {
        select: () => construtor,
        eq: () => construtor,
        maybeSingle: async () => ({ data: contato, error: null }),
      };
      return construtor;
    },
  };
}

function metadataDoFormulario(
  source_metadata: Record<string, string>,
  custom_fields: Record<string, string>,
) {
  return atribuicaoDeFormulario({ source_metadata, custom_fields }, AGORA);
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("elegibilidade do lead de formulário", () => {
  it("utm_source=facebook e fbclid é a Meta, com fbc, fbp e e-mail", async () => {
    const source_metadata = metadataDoFormulario(
      { utm_source: "facebook", utm_campaign: "maio" },
      { fbclid: "IwAR1abc", fbp: "fb.1.1596403881668.1116446470" },
    );
    const r = await lerAtribuicao(
      adminCom({
        phone_number: "+55 (11) 98888-7777",
        email: " Ana@Example.com ",
        source_metadata,
      }) as never,
      ORG,
      CONTATO,
    );
    expect(r).toEqual({
      temAtribuicao: true,
      atribuicao: {
        plataforma: "meta_ads",
        cliqueDeOrigem: "",
        telefone: "5511988887777",
        email: "ana@example.com",
        fbc: `fb.1.${AGORA}.IwAR1abc`,
        fbp: "fb.1.1596403881668.1116446470",
      },
    });
  });

  it("gclid é o Google", async () => {
    const source_metadata = metadataDoFormulario({}, { gclid: "Cj0KCQjw" });
    const r = await lerAtribuicao(
      adminCom({ phone_number: "+5511988887777", email: null, source_metadata }) as never,
      ORG,
      CONTATO,
    );
    expect(r).toEqual({
      temAtribuicao: true,
      atribuicao: {
        plataforma: "google_ads",
        cliqueDeOrigem: "Cj0KCQjw",
        telefone: "5511988887777",
        identificadoresGoogle: { gclid: "Cj0KCQjw" },
      },
    });
  });

  it("wbraid sem gclid também é o Google", async () => {
    const source_metadata = metadataDoFormulario({ utm_source: "google" }, { wbraid: "wbraid-1" });
    const r = await lerAtribuicao(
      adminCom({ phone_number: null, email: null, source_metadata }) as never,
      ORG,
      CONTATO,
    );
    expect(r).toEqual({
      temAtribuicao: true,
      atribuicao: {
        plataforma: "google_ads",
        cliqueDeOrigem: "wbraid-1",
        telefone: null,
        identificadoresGoogle: { wbraid: "wbraid-1" },
      },
    });
  });

  it("formulário sem atribuição de anúncio continua sem_atribuicao", async () => {
    const r = await lerAtribuicao(
      adminCom({
        phone_number: "+5511988887777",
        email: "ana@example.com",
        source_metadata: {
          capture_source: "landing",
          webhook_source_id: "fonte-1",
          utm_source: "organico",
        },
      }) as never,
      ORG,
      CONTATO,
    );
    expect(r).toEqual({ temAtribuicao: false, motivo: "sem_atribuicao" });
  });

  it("site com utm que não é anúncio da Meta e sem clique do Google continua sem_atribuicao", async () => {
    const source_metadata = metadataDoFormulario({ utm_source: "newsletter" }, {});
    const r = await lerAtribuicao(
      adminCom({ phone_number: "+5511988887777", email: null, source_metadata }) as never,
      ORG,
      CONTATO,
    );
    expect(r).toEqual({ temAtribuicao: false, motivo: "sem_atribuicao" });
  });
});

describe("WhatsApp e a página antiga não mudam de plataforma", () => {
  it("clique-para-WhatsApp continua Meta pelo ctwa, sem fbc inventado", async () => {
    const r = await lerAtribuicao(
      adminCom({
        phone_number: "+5511988887777",
        email: null,
        source_metadata: {
          ad_platform: "meta_ads",
          ad_source_id: "ctwa-123",
          ad_raw: { source_id: "ctwa-123" },
        },
      }) as never,
      ORG,
      CONTATO,
    );
    expect(r).toEqual({
      temAtribuicao: true,
      atribuicao: {
        plataforma: "meta_ads",
        cliqueDeOrigem: "ctwa-123",
        telefone: "5511988887777",
      },
    });
  });

  it("Google já carimbado no WhatsApp continua Google", async () => {
    const r = await lerAtribuicao(
      adminCom({
        phone_number: null,
        email: null,
        source_metadata: {
          ad_platform: "google_ads",
          ad_source_id: "gclid-777",
          ad_raw: { click_identifiers: { gclid: "gclid-777" } },
        },
      }) as never,
      ORG,
      CONTATO,
    );
    expect(r).toEqual({
      temAtribuicao: true,
      atribuicao: {
        plataforma: "google_ads",
        cliqueDeOrigem: "gclid-777",
        telefone: null,
        identificadoresGoogle: { gclid: "gclid-777" },
      },
    });
  });

  it("página do WhatsApp com gclid solto e utm da Meta continua Meta — o gclid solto não vira Google", async () => {
    const r = await lerAtribuicao(
      adminCom({
        phone_number: "+5511988887777",
        email: null,
        source_metadata: {
          ad_platform: "site",
          ad_source_id: null,
          origem: "site",
          utm_source: "instagram",
          gclid: "Cj0KCQjw",
        },
      }) as never,
      ORG,
      CONTATO,
    );
    expect(r).toEqual({
      temAtribuicao: true,
      atribuicao: {
        plataforma: "meta_ads",
        cliqueDeOrigem: "",
        telefone: "5511988887777",
      },
    });
  });
});

describe("user_data da CAPI", () => {
  const credencial = { datasetId: "123", accessToken: "tok", testEventCode: null };
  const base = (extra: Partial<ConversaoOffline> = {}): ConversaoOffline => ({
    organizationId: ORG,
    leadId: LEAD,
    evento: "Purchase",
    eventoId: `${LEAD}:Purchase`,
    ocorridoEm: new Date(),
    cliqueDeOrigem: "",
    telefone: "5511988887777",
    valorCentavos: 1000,
    moeda: "BRL",
    ...extra,
  });

  function corpo(spy: ReturnType<typeof vi.spyOn>): {
    event_id: string;
    action_source: string;
    user_data: Record<string, unknown>;
  } {
    const init = spy.mock.calls[0]?.[1] as RequestInit;
    return (JSON.parse(String(init.body)) as { data: Array<Record<string, unknown>> }).data[0] as {
      event_id: string;
      action_source: string;
      user_data: Record<string, unknown>;
    };
  }

  it("inclui fbc, fbp e o e-mail em hash, e mantém o telefone e o event_id", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response('{"events_received":1}', { status: 200 }));
    const r = await transporteMeta.enviar(
      credencial,
      base({
        email: "ana@example.com",
        fbc: `fb.1.${AGORA}.IwAR1abc`,
        fbp: "fb.1.1596403881668.1116446470",
      }),
    );
    expect(r.tipo).toBe("ok");
    const ev = corpo(spy);
    expect(ev.event_id).toBe(`${LEAD}:Purchase`);
    expect(ev.action_source).toBe("system_generated");
    expect(ev.user_data.ph).toEqual([INTERNOS.hash("5511988887777")]);
    expect(ev.user_data.em).toEqual([INTERNOS.hash("ana@example.com")]);
    expect(ev.user_data.fbc).toBe(`fb.1.${AGORA}.IwAR1abc`);
    expect(ev.user_data.fbp).toBe("fb.1.1596403881668.1116446470");
    expect(ev.user_data.ctwa_clid).toBeUndefined();
  });

  it("sem fbc, fbp e e-mail o user_data continua só o telefone", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response('{"events_received":1}', { status: 200 }));
    await transporteMeta.enviar(credencial, base());
    expect(corpo(spy).user_data).toEqual({ ph: [INTERNOS.hash("5511988887777")] });
  });

  it("clique-para-WhatsApp sem esses campos continua business_messaging só com ctwa e telefone", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response('{"events_received":1}', { status: 200 }));
    await transporteMeta.enviar(credencial, base({ cliqueDeOrigem: "ctwa-123" }));
    const ev = corpo(spy);
    expect(ev.action_source).toBe("business_messaging");
    expect(ev.user_data).toEqual({
      ctwa_clid: "ctwa-123",
      ph: [INTERNOS.hash("5511988887777")],
    });
  });
});
