import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  htmlContatosFeitos,
  leContatosFeitos,
  textoContatosFeitos,
  type ContatosFeitos,
} from "./contatos-feitos";

const DADOS: ContatosFeitos = {
  total: { mensagens: 6, contatos: 4 },
  por_usuario: [{ usuario_id: "u1", nome: "Ana", mensagens: 4, contatos: 3 }],
  por_numero: [
    { sessao_id: "s1", nome: "Recepção", numero: "+5511999990000", mensagens: 6, contatos: 4 },
  ],
};

describe("bloco de contatos feitos", () => {
  it("separa CRM e celular e não tem onde pôr nome de contato", () => {
    const html = htmlContatosFeitos(DADOS, (n) => String(n));
    expect(html).toContain("Contatos feitos ontem");
    expect(html).toContain("Total da equipe:");
    expect(html).toContain("6 mensagens, 4 contatos");
    expect(html).toContain("Enviadas pelo CRM");
    expect(html).toContain("Por número (CRM e celular)");
    expect(html).not.toContain("Enviadas pelo celular da clínica");
    expect(html).toContain("Ana");
    expect(html).toContain("Recepção (+5511999990000)");
    expect(html).toContain("4");
    expect(html).toContain("3 contatos");
    expect(html).not.toContain("contato_id");
    expect(textoContatosFeitos(DADOS).join("\n")).toContain("Ana: 4 mensagens, 3 contatos");
  });

  it("lista vazia diz que não houve mensagem, nos dois lados", () => {
    const html = htmlContatosFeitos(
      { total: { mensagens: 0, contatos: 0 }, por_usuario: [], por_numero: [] },
      String,
    );
    expect(html).toContain("Total da equipe:");
    expect(html).toContain("0 mensagens, 0 contatos");
    expect(html).toContain("Nenhuma mensagem pelo CRM.");
    expect(html).toContain("Nenhuma mensagem por número.");
  });

  it("erro da função não vira bloco", () => {
    expect(leContatosFeitos({ erro: "sem_permissao" })).toBeNull();
    expect(leContatosFeitos({ por_usuario: [], por_numero: [] })).toBeNull();
    expect(
      leContatosFeitos({ total: { mensagens: 1, contatos: 1 }, por_usuario: [], por_numero: [] })
        ?.total,
    ).toEqual({ mensagens: 1, contatos: 1 });
  });

  it("a função SQL conta user e external_device e esconde o contato", () => {
    const sql = readFileSync(
      "supabase/migrations/20261209170000_0700_contatos_feitos_ontem.sql",
      "utf8",
    );
    const baseline = readFileSync("supabase/baseline.sql", "utf8");
    expect(baseline.endsWith(sql) || baseline.includes(sql)).toBe(true);
    expect(sql).toContain("m.sent_via = 'user' and m.sent_by_user_id is not null");
    expect(sql).toContain("m.sent_via = 'external_device'");
    expect(sql).toContain("count(distinct b.contact_id)");
    expect(sql).toContain("coalesce(m.metadata ->> 'source', '') <> 'campaign'");
    expect(sql).toContain("where b.sent_via = 'user'");
    expect(sql).not.toMatch(/contacts\.name|contacts\.phone/);
    expect(sql).toContain(
      "revoke all on function public.fn_contatos_feitos(uuid, timestamptz, timestamptz) from public, anon, authenticated",
    );
    expect(sql).toContain(
      "grant execute on function public.fn_contatos_feitos(uuid, timestamptz, timestamptz) to service_role",
    );
  });
});
