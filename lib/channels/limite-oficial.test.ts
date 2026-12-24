import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./qualidade-dos-numeros", () => ({ qualidadeDosNumerosOficiais: vi.fn() }));

import { esquecerNiveis, folgaDaContaOficial, limiteDaConta } from "./limite-oficial";
import { qualidadeDosNumerosOficiais } from "./qualidade-dos-numeros";

const AGORA = new Date("2026-12-24T15:00:00.000Z");
const db = {} as never;

describe("limite da conta em 24 horas corridas", () => {
  const consulta = (pessoas: number) => ({
    query: vi.fn(async () => ({ rows: [{ pessoas, primeira: "2026-12-23T18:00:00.000Z" }] as never[] })),
  });
  const pedir = (pool: ReturnType<typeof consulta>, provider = "meta_cloud") =>
    folgaDaContaOficial(db, pool, { organizationId: "o1", channelSessionId: "s1", provider, agora: AGORA });
  beforeEach(() => esquecerNiveis());

  it("lê o nível da Meta", () => {
    expect([limiteDaConta("TIER_250"), limiteDaConta("TIER_2K"), limiteDaConta("TIER_UNLIMITED")]).toEqual([250, 2000, null]);
    expect(limiteDaConta("OUTRO")).toBeUndefined();
  });

  it("no limite, espera a primeira pessoa sair da conta", async () => {
    vi.mocked(qualidadeDosNumerosOficiais).mockResolvedValue([{ channel_session_id: "s1", limite: "TIER_250" }] as never);
    expect((await pedir(consulta(249))).liberaEm).toBeNull();
    expect((await pedir(consulta(250))).liberaEm!.toISOString()).toBe("2026-12-24T18:01:00.000Z");
  });

  it("nível ilegível usa o de conta nova, e outro canal não tem a regra", async () => {
    vi.mocked(qualidadeDosNumerosOficiais).mockRejectedValue(new Error("fora"));
    expect((await pedir(consulta(250))).limite).toBe(250);
    const outro = consulta(9999);
    expect((await pedir(outro, "waha")).liberaEm).toBeNull();
    expect(outro.query).not.toHaveBeenCalled();
  });
});
