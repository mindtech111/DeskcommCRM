/**
 * O que a campanha faz com cada recusa da Meta, contra um banco em memória.
 * O caso que originou o arquivo: cartão recusado queimava a lista inteira, um
 * contato por minuto.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { classificarFalhaDeDisparo, codigoDaFalha, custoEstimadoDaCampanha, deveParar } from "./disparo-oficial";
import { aplicarFalhaOficialNaCampanha, aplicarRecusaQueChegouAntes } from "./falha-oficial";
import { registrarExcecaoDoEnvio, registrarFalhaDoEnvio } from "./rodada";

type Linha = Record<string, unknown>;

function banco(tabelas: Record<string, Linha[]>) {
  const from = (tabela: string) => {
    const filtros: Array<(l: Linha) => boolean> = [];
    let patch: Linha | null = null;
    const resolver = () => {
      const linhas = (tabelas[tabela] ?? []).filter((l) => filtros.every((f) => f(l)));
      if (patch) for (const l of linhas) Object.assign(l, patch);
      return { data: linhas, error: null };
    };
    const q = {
      select: () => q,
      update: (p: Linha) => ((patch = p), q),
      eq: (c: string, v: unknown) => (filtros.push((l) => l[c] === v), q),
      in: (c: string, v: unknown[]) => (filtros.push((l) => v.includes(l[c])), q),
      not: () => q,
      order: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: resolver().data[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve(resolver()).then(ok),
    };
    return q;
  };
  return { from } as never;
}

const AGORA = new Date("2026-12-24T15:00:00.000Z");
const contexto = { campanhaId: "c1", organizationId: "o1", contactId: "p1", tentativa: 1 };
let campanha: Linha;
let alvo: Linha;
let contato: Linha;
let db: never;

beforeEach(() => {
  campanha = { id: "c1", organization_id: "o1", status: "running" };
  alvo = {
    id: "r1",
    organization_id: "o1",
    campaign_id: "c1",
    contact_id: "p1",
    message_id: "m1",
    status: "sending",
    sent_at: null,
  };
  contato = { id: "p1", organization_id: "o1", consent: { marketing: { granted_at: "x" }, outro: 1 } };
  db = banco({ campaigns: [campanha], campaign_recipients: [alvo], contacts: [contato] });
});

const falhar = (mensagem: string, tentativa = 1) =>
  registrarFalhaDoEnvio(
    db,
    "r1",
    AGORA,
    { error_code: "meta_error", error_message: mensagem, message_id: "m1" },
    { ...contexto, tentativa },
  );

describe("recusa na hora do envio", () => {
  it.each(["meta_131042: Payment", "meta_190: Expired", "meta_368: Blocked", "meta_132015: Paused", "template_not_approved: x"])(
    "%s pausa a campanha e devolve o contato à fila",
    async (mensagem) => {
      await falhar(mensagem);
      expect(campanha.status).toBe("paused");
      expect(campanha.failure_detail).toBeTruthy();
      expect(alvo).toMatchObject({ status: "pending", sent_at: null, message_id: null });
    },
  );

  it("131049 espera mais de 24 horas, e na terceira vez deixa a pessoa de fora", async () => {
    await falhar("meta_131049: cap");
    expect(campanha.status).toBe("running");
    expect(alvo.status).toBe("pending");
    expect(Date.parse(alvo.next_attempt_at as string) - AGORA.getTime()).toBeGreaterThanOrEqual(86_400_000);
    alvo.status = "sending";
    await falhar("meta_131049: cap", 3);
    expect(alvo.status).toBe("skipped");
  });

  it("instabilidade da Meta repete e só depois falha", async () => {
    await falhar("meta_131016: Service unavailable");
    expect(alvo.status).toBe("pending");
    alvo.status = "sending";
    await falhar("meta_131016: Service unavailable", 3);
    expect(alvo.status).toBe("failed");
  });

  it("131050 registra a recusa no contato sem apagar o resto do consentimento", async () => {
    await falhar("meta_131050: stopped");
    expect(alvo.status).toBe("failed");
    expect(contato.consent).toMatchObject({
      outro: 1,
      marketing: { granted_at: "x", declined_at: AGORA.toISOString() },
    });
  });

  it("número sem WhatsApp falha só aquele contato", async () => {
    await falhar("meta_131026: undeliverable");
    expect([campanha.status, alvo.status]).toEqual(["running", "failed"]);
  });

  it("a exceção do envio segue a mesma regra", async () => {
    await registrarExcecaoDoEnvio(db, "r1", new Error("template_missing: x"), contexto);
    expect([campanha.status, alvo.status]).toEqual(["paused", "pending"]);
  });
});

describe("recusa que chega depois, pelo aviso da Meta", () => {
  const avisar = (codigo: string) =>
    aplicarFalhaOficialNaCampanha(db, {
      organizationId: "o1",
      messageId: "m1",
      errorCode: codigo,
      errorMessage: "x",
    });

  it("cartão recusado pausa e devolve quem o gatilho marcou como falha", async () => {
    Object.assign(alvo, { status: "failed", sent_at: AGORA.toISOString() });
    await avisar("131042");
    expect(campanha.status).toBe("paused");
    expect(alvo).toMatchObject({ status: "pending", sent_at: null });
  });

  it("com a campanha já concluída, fica registrada a falha", async () => {
    campanha.status = "completed";
    alvo.status = "failed";
    await avisar("131042");
    expect([campanha.status, alvo.status]).toEqual(["completed", "failed"]);
    expect(alvo.last_error_detail).toMatch(/pagamento/);
  });

  it("131049 volta para a fila com mais de 24 horas, e na terceira vez fica de fora", async () => {
    Object.assign(alvo, { status: "failed", sent_at: AGORA.toISOString(), attempt_count: 1 });
    await avisar("131049");
    expect(alvo).toMatchObject({ status: "pending", sent_at: null, message_id: null });
    expect(Date.parse(alvo.next_attempt_at as string) - Date.now()).toBeGreaterThan(86_000_000);
    Object.assign(alvo, { status: "failed", message_id: "m1", attempt_count: 3 });
    await avisar("131049");
    expect(alvo.status).toBe("skipped");
    expect(alvo.last_error_detail).toMatch(/fora desta campanha/);
  });

  it("instabilidade volta para a fila; com a campanha encerrada, não", async () => {
    Object.assign(alvo, { status: "failed", attempt_count: 1 });
    await avisar("131000");
    expect(alvo.status).toBe("pending");
    Object.assign(alvo, { status: "failed", message_id: "m1" });
    campanha.status = "completed";
    await avisar("131000");
    expect(alvo.status).toBe("failed");
  });

  it("a quinta falha igual por aviso pausa a campanha", async () => {
    const outras = Array.from({ length: 4 }, (_, i) => ({ ...alvo, id: `x${i}`, message_id: `n${i}`, status: "failed", last_error_code: "139999" }));
    alvo.status = "failed";
    db = banco({ campaigns: [campanha], campaign_recipients: [alvo, ...outras], contacts: [contato] });
    await avisar("139999");
    expect(campanha.status).toBe("paused");
  });

  it("a recusa que chegou antes de a rodada registrar o envio não se perde", async () => {
    Object.assign(alvo, { status: "sent", sent_at: AGORA.toISOString() });
    const mensagem = { id: "m1", organization_id: "o1", status: "failed", error_code: "131042", error_message: "x" };
    db = banco({ campaigns: [campanha], campaign_recipients: [alvo], contacts: [contato], messages: [mensagem] });
    expect(await aplicarRecusaQueChegouAntes(db, "o1", "m1")).toBe(true);
    expect([campanha.status, alvo.status, alvo.attempt_count]).toEqual(["paused", "pending", 0]);
    mensagem.status = "sent";
    expect(await aplicarRecusaQueChegouAntes(db, "o1", "m1")).toBe(false);
  });

  it("mensagem entregue não é mexida por aviso atrasado", async () => {
    Object.assign(alvo, { status: "read", attempt_count: 1 });
    await avisar("131049");
    expect(alvo.status).toBe("read");
  });

  it("o segundo aviso, com a campanha já pausada, também devolve o contato", async () => {
    campanha.status = "paused";
    alvo.status = "failed";
    await avisar("132015");
    expect(alvo.status).toBe("pending");
  });
});

describe("códigos, custo e sequência", () => {
  it("lê os códigos curtos só com o prefixo do canal", () => {
    expect(codigoDaFalha("meta_190: x")).toBe("190");
    expect(codigoDaFalha("meta_4: x")).toBe("4");
    expect(codigoDaFalha("faltam 190 itens")).toBeNull();
    expect(classificarFalhaDeDisparo("meta_error", "meta_200: Permissions").classe).toBe("exige_pausa");
  });

  it("utilidade custa o preço de utilidade; sem categoria, o de marketing", () => {
    expect(custoEstimadoDaCampanha(1000, "UTILITY")).toBe(35);
    expect(custoEstimadoDaCampanha(1000)).toBe(321.7);
  });

  it("cinco falhas iguais param; lista velha e falhas variadas, não", () => {
    const cinco = (codigo: string) => Array.from({ length: 5 }, () => ({ status: "failed", codigo }));
    expect(deveParar(cinco("100"))).toBe(true);
    expect(deveParar(cinco("131026"))).toBe(false);
    expect(deveParar(cinco("100").slice(1))).toBe(false);
    expect(deveParar([{ status: "sent", codigo: null }, ...cinco("100")])).toBe(false);
  });
});
