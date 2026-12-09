import { describe, expect, it, vi } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import { audit } from "@/lib/audit";
import {
  escolherEtapaDoCiclo,
  encerrarCiclo,
  ETAPA_PADRAO_DO_CICLO,
  jaEncerrado,
  nomeDaEtapaDoCiclo,
  planosETarefasDaCadencia,
  tarefasACancelar,
  type EtapaDoCiclo,
} from "@/lib/leads/encerrar-ciclo";

vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "aaaaaaaa-0000-4000-8000-00000000000a";
const LEAD = "bbbbbbbb-0000-4000-8000-00000000000b";
const OUTRO = "cccccccc-0000-4000-8000-00000000000c";
const PIPELINE = "dddddddd-0000-4000-8000-00000000000d";
const ETAPA_ATUAL = "eeeeeeee-0000-4000-8000-00000000000e";
const ETAPA_DESTINO = "ffffffff-0000-4000-8000-00000000000f";
const PLANO = "cadencia-sdr-consulta";
const TAREFA_1 = "11111111-0000-4000-8000-000000000001";
const TAREFA_2 = "11111111-0000-4000-8000-000000000002";
const TAREFA_FEITA = "11111111-0000-4000-8000-000000000003";
const TAREFA_MANUAL = "11111111-0000-4000-8000-000000000004";
const ATUALIZADO = "2026-12-09T12:00:00.000Z";

function etapa(parcial: Partial<EtapaDoCiclo> & Pick<EtapaDoCiclo, "id" | "name">): EtapaDoCiclo {
  return {
    pipeline_id: PIPELINE,
    is_won: false,
    is_lost: false,
    is_archived: false,
    ...parcial,
  };
}

describe("nome e escolha da etapa", () => {
  it("sem configuração o nome é Follow-up de eventos", () => {
    expect(nomeDaEtapaDoCiclo(null)).toBe(ETAPA_PADRAO_DO_CICLO);
    expect(nomeDaEtapaDoCiclo({})).toBe(ETAPA_PADRAO_DO_CICLO);
    expect(nomeDaEtapaDoCiclo({ encerrar_ciclo: { etapa: "  " } })).toBe(ETAPA_PADRAO_DO_CICLO);
  });

  it("a organização pode escolher outro nome", () => {
    expect(nomeDaEtapaDoCiclo({ encerrar_ciclo: { etapa: " Pós-consulta " } })).toBe(
      "Pós-consulta",
    );
  });

  it("acha a etapa do funil sem diferenciar maiúsculas", () => {
    const achada = escolherEtapaDoCiclo(
      [etapa({ id: ETAPA_DESTINO, name: "follow-up de eventos" })],
      ETAPA_PADRAO_DO_CICLO,
      PIPELINE,
    );
    expect(achada).toEqual({ ok: true, etapa: expect.objectContaining({ id: ETAPA_DESTINO }) });
  });

  it("sem a etapa, com duas, ou de ganho, recusa antes de escrever", () => {
    expect(escolherEtapaDoCiclo([], ETAPA_PADRAO_DO_CICLO, PIPELINE)).toEqual({
      ok: false,
      codigo: "etapa_ausente",
    });
    expect(
      escolherEtapaDoCiclo(
        [
          etapa({ id: ETAPA_DESTINO, name: ETAPA_PADRAO_DO_CICLO }),
          etapa({ id: OUTRO, name: ETAPA_PADRAO_DO_CICLO }),
        ],
        ETAPA_PADRAO_DO_CICLO,
        PIPELINE,
      ).ok,
    ).toBe(false);
    expect(
      escolherEtapaDoCiclo(
        [etapa({ id: ETAPA_DESTINO, name: ETAPA_PADRAO_DO_CICLO, is_won: true })],
        ETAPA_PADRAO_DO_CICLO,
        PIPELINE,
      ),
    ).toEqual({ ok: false, codigo: "etapa_terminal" });
  });
});

describe("o que a cadência cancela", () => {
  const marcas = [
    {
      type: "task_plan_applied",
      payload: { plano_id: PLANO, tarefa_ids: [TAREFA_1, TAREFA_2, TAREFA_FEITA] },
    },
  ];

  it("pendente e em andamento do plano saem; feita e manual ficam", () => {
    const { planoIds, tarefaIds } = planosETarefasDaCadencia(marcas);
    expect(planoIds).toEqual([PLANO]);
    expect(
      tarefasACancelar(
        [
          { id: TAREFA_1, status: "pending" },
          { id: TAREFA_2, status: "in_progress" },
          { id: TAREFA_FEITA, status: "done" },
          { id: TAREFA_MANUAL, status: "pending" },
          { id: "ja", status: "cancelled" },
        ],
        new Set(tarefaIds),
      ),
    ).toEqual([TAREFA_1, TAREFA_2]);
  });

  it("já na etapa, sem tarefa aberta e com a marca, não faz de novo", () => {
    expect(jaEncerrado([{ type: "cycle_closed" }], true, [])).toBe(true);
    expect(jaEncerrado([{ type: "cycle_closed" }], false, [])).toBe(false);
    expect(jaEncerrado([{ type: "cycle_closed" }], true, [TAREFA_1])).toBe(false);
    expect(jaEncerrado([], true, [])).toBe(false);
  });
});

type Linha = Record<string, unknown>;

class Cadeia {
  private filtros: Array<{ op: "eq" | "in"; coluna: string; valor: unknown }> = [];
  private patch: Linha | null = null;
  private inserido: Linha | null = null;
  private limite: number | null = null;
  private ordem: { coluna: string; asc: boolean } | null = null;

  constructor(
    private readonly db: Db,
    private readonly tabela: string,
  ) {}

  select(): this {
    return this;
  }
  eq(coluna: string, valor: unknown): this {
    this.filtros.push({ op: "eq", coluna, valor });
    return this;
  }
  in(coluna: string, valor: unknown): this {
    this.filtros.push({ op: "in", coluna, valor });
    return this;
  }
  order(coluna: string, opts?: { ascending?: boolean }): this {
    this.ordem = { coluna, asc: opts?.ascending !== false };
    return this;
  }
  limit(n: number): this {
    this.limite = n;
    return this;
  }
  update(dados: Linha): this {
    this.patch = dados;
    return this;
  }
  insert(dados: Linha): this {
    this.inserido = dados;
    return this;
  }
  private linhas(): Linha[] {
    let linhas = this.db.tabelas[this.tabela] ?? [];
    for (const filtro of this.filtros) {
      linhas = linhas.filter((linha) =>
        filtro.op === "eq"
          ? linha[filtro.coluna] === filtro.valor
          : Array.isArray(filtro.valor) && filtro.valor.includes(linha[filtro.coluna]),
      );
    }
    if (this.ordem) {
      const { coluna, asc } = this.ordem;
      linhas = [...linhas].sort((a, b) => {
        const delta = Number(a[coluna] ?? 0) - Number(b[coluna] ?? 0);
        return asc ? delta : -delta;
      });
    }
    return this.limite === null ? linhas : linhas.slice(0, this.limite);
  }
  private aplicar(): Linha[] {
    if (this.inserido) {
      const linha = { ...this.inserido, id: this.db.proximoId() };
      (this.db.tabelas[this.tabela] ??= []).push(linha);
      this.db.escritas.push({ tabela: this.tabela, dados: linha });
      return [linha];
    }
    if (!this.patch) return this.linhas();
    const alvos = this.linhas();
    for (const linha of alvos) Object.assign(linha, this.patch);
    this.db.escritas.push({ tabela: this.tabela, dados: { ...this.patch, n: alvos.length } });
    return alvos;
  }
  async maybeSingle(): Promise<{ data: Linha | null; error: null }> {
    return { data: this.aplicar()[0] ?? null, error: null };
  }
  then<T>(
    onfulfilled?: ((v: { data: Linha[]; error: null }) => T | PromiseLike<T>) | null,
  ): PromiseLike<T> {
    return Promise.resolve({ data: this.aplicar(), error: null }).then(
      onfulfilled ?? ((v) => v as T),
    );
  }
}

class Db {
  readonly escritas: Array<{ tabela: string; dados: Linha }> = [];
  readonly eventos: string[] = [];
  private seq = 0;
  constructor(readonly tabelas: Record<string, Linha[]>) {}
  proximoId(): string {
    this.seq += 1;
    return `00000000-0000-4000-8000-0000000000${this.seq}`;
  }
  from(tabela: string): Cadeia {
    return new Cadeia(this, tabela);
  }
  async rpc(nome: string): Promise<{ error: null }> {
    this.eventos.push(nome);
    return { error: null };
  }
}

function banco(
  opcoes: {
    status?: string;
    etapaAtual?: string;
    atividades?: Linha[];
    tarefas?: Linha[];
    campos?: boolean;
  } = {},
) {
  return new Db({
    organizations: [{ id: ORG, settings: { encerrar_ciclo: { etapa: "Follow-up de eventos" } } }],
    crm_leads: [
      {
        id: LEAD,
        organization_id: ORG,
        pipeline_id: PIPELINE,
        stage_id: opcoes.etapaAtual ?? ETAPA_ATUAL,
        status: opcoes.status ?? "open",
        contact_id: null,
        updated_at: ATUALIZADO,
        title: "Consulta da Ana",
        custom_fields: {},
        position_in_stage: 1000,
      },
    ],
    crm_stages: [
      {
        id: ETAPA_ATUAL,
        name: "Consulta",
        pipeline_id: PIPELINE,
        is_won: false,
        is_lost: false,
        is_archived: false,
        organization_id: ORG,
      },
      {
        id: ETAPA_DESTINO,
        name: "Follow-up de eventos",
        pipeline_id: PIPELINE,
        is_won: false,
        is_lost: false,
        is_archived: false,
        organization_id: ORG,
      },
    ],
    crm_pipelines: [
      {
        id: PIPELINE,
        settings: opcoes.campos
          ? {
              fields: [
                {
                  key: "concorrente",
                  label: "Concorrente",
                  type: "text",
                  obrigatorio_em: { etapas: [ETAPA_DESTINO] },
                },
              ],
            }
          : {},
      },
    ],
    crm_lead_activities: opcoes.atividades ?? [
      {
        organization_id: ORG,
        lead_id: LEAD,
        type: "task_plan_applied",
        payload: { plano_id: PLANO, tarefa_ids: [TAREFA_1, TAREFA_2, TAREFA_FEITA] },
      },
    ],
    crm_tasks: opcoes.tarefas ?? [
      {
        id: TAREFA_1,
        organization_id: ORG,
        lead_id: LEAD,
        status: "pending",
        title: "1º follow-up",
      },
      {
        id: TAREFA_2,
        organization_id: ORG,
        lead_id: LEAD,
        status: "in_progress",
        title: "2º follow-up",
      },
      {
        id: TAREFA_FEITA,
        organization_id: ORG,
        lead_id: LEAD,
        status: "done",
        title: "3º follow-up",
      },
      {
        id: TAREFA_MANUAL,
        organization_id: ORG,
        lead_id: LEAD,
        status: "pending",
        title: "Ligar eu mesma",
      },
    ],
  });
}

function pedido() {
  return {
    organizationId: ORG,
    leadId: LEAD,
    expectedUpdatedAt: ATUALIZADO,
    actorUserId: "99999999-0000-4000-8000-000000000009",
    idioma: "pt-BR" as const,
    requestId: "req-1",
  };
}

describe("encerrarCiclo", () => {
  it("cancela só a cadência aberta, move e registra o ciclo", async () => {
    const db = banco();
    const resultado = await encerrarCiclo(db as unknown as SupabaseClient, pedido());

    expect(resultado.ok).toBe(true);
    if (!resultado.ok) return;
    expect(resultado.ja_encerrado).toBe(false);
    expect(resultado.tarefas_canceladas).toBe(2);
    expect(resultado.etapa).toBe("Follow-up de eventos");
    expect(resultado.lead.stage_id).toBe(ETAPA_DESTINO);

    const tarefas = db.tabelas.crm_tasks ?? [];
    expect(tarefas.find((t) => t.id === TAREFA_1)?.status).toBe("cancelled");
    expect(tarefas.find((t) => t.id === TAREFA_2)?.status).toBe("cancelled");
    expect(tarefas.find((t) => t.id === TAREFA_FEITA)?.status).toBe("done");
    expect(tarefas.find((t) => t.id === TAREFA_MANUAL)?.status).toBe("pending");
    expect(db.escritas.some((e) => e.tabela === "crm_tasks" && e.dados.status === "deleted")).toBe(
      false,
    );

    const ciclo = (db.tabelas.crm_lead_activities ?? []).find((a) => a.type === "cycle_closed");
    expect(ciclo?.payload).toMatchObject({
      plano_ids: [PLANO],
      tarefas_canceladas: 2,
      to_stage_id: ETAPA_DESTINO,
    });
    expect((db.tabelas.crm_lead_activities ?? []).some((a) => a.type === "stage_changed")).toBe(
      true,
    );
    expect(db.eventos).toEqual(["emit_event"]);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "lead.cycle_closed", organizationId: ORG }),
    );
  });

  it("sem a etapa não move e não cancela", async () => {
    const db = banco();
    db.tabelas.crm_stages = (db.tabelas.crm_stages ?? []).filter((e) => e.id !== ETAPA_DESTINO);
    const resultado = await encerrarCiclo(db as unknown as SupabaseClient, pedido());
    expect(resultado).toMatchObject({ ok: false, codigo: "validation_failed" });
    expect((db.tabelas.crm_tasks ?? []).every((t) => t.status !== "cancelled")).toBe(true);
    expect(db.tabelas.crm_leads?.[0]?.stage_id).toBe(ETAPA_ATUAL);
  });

  it("negócio já ganho não encerra ciclo", async () => {
    const db = banco({ status: "won" });
    const resultado = await encerrarCiclo(db as unknown as SupabaseClient, pedido());
    expect(resultado).toMatchObject({ ok: false, status: 422 });
  });

  it("campo obrigatório da etapa destino barra antes de cancelar", async () => {
    const db = banco({ campos: true });
    const resultado = await encerrarCiclo(db as unknown as SupabaseClient, pedido());
    expect(resultado).toMatchObject({ ok: false, codigo: "required_fields_missing" });
    expect((db.tabelas.crm_tasks ?? []).find((t) => t.id === TAREFA_1)?.status).toBe("pending");
  });

  it("segunda vez, já na etapa e sem tarefa aberta, não grava outra linha", async () => {
    const db = banco({
      etapaAtual: ETAPA_DESTINO,
      atividades: [
        {
          organization_id: ORG,
          lead_id: LEAD,
          type: "task_plan_applied",
          payload: { plano_id: PLANO, tarefa_ids: [TAREFA_1] },
        },
        {
          organization_id: ORG,
          lead_id: LEAD,
          type: "cycle_closed",
          payload: { plano_ids: [PLANO] },
        },
      ],
      tarefas: [{ id: TAREFA_1, organization_id: ORG, lead_id: LEAD, status: "cancelled" }],
    });
    const resultado = await encerrarCiclo(db as unknown as SupabaseClient, pedido());
    expect(resultado).toMatchObject({ ok: true, ja_encerrado: true, tarefas_canceladas: 0 });
    expect(db.escritas).toHaveLength(0);
  });

  it("updated_at velho não escreve", async () => {
    const db = banco();
    const resultado = await encerrarCiclo(db as unknown as SupabaseClient, {
      ...pedido(),
      expectedUpdatedAt: "2020-01-01T00:00:00.000Z",
    });
    expect(resultado).toMatchObject({ ok: false, codigo: "lead_stage_changed_concurrent" });
    expect((db.tabelas.crm_tasks ?? []).find((t) => t.id === TAREFA_1)?.status).toBe("pending");
  });
});
