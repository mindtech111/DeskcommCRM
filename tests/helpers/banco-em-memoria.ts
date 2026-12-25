/**
 * PostgREST em memória: aplica os filtros às linhas e grava nelas. Só o que as
 * campanhas usam. Coluna `a->>b` lê de dentro do JSON, e `a.b`, da tabela
 * embutida.
 */
export type Linha = Record<string, unknown>;

const ler = (l: Linha, coluna: string): unknown => {
  const [base, chave] = coluna.split(/->>|\./);
  if (chave === undefined) return l[coluna] ?? null;
  return (l[base!] as Linha | undefined)?.[chave] ?? null;
};

export function bancoEmMemoria(tabelas: Record<string, Linha[]>) {
  const from = (tabela: string) => {
    const filtros: Array<(l: Linha) => boolean> = [];
    let acao: "ler" | "gravar" | "apagar" = "ler";
    let patch: Linha = {};
    let inseridas: Linha[] | null = null;
    let ordem: { coluna: string; asc: boolean } | null = null;
    let limite = Infinity;
    const resolver = () => {
      if (inseridas) return { data: inseridas, error: null, count: inseridas.length };
      const todas = (tabelas[tabela] ??= []);
      let linhas = todas.filter((l) => filtros.every((f) => f(l)));
      if (ordem) {
        const { coluna, asc } = ordem;
        linhas = [...linhas].sort(
          (a, b) => String(ler(a, coluna)).localeCompare(String(ler(b, coluna))) * (asc ? 1 : -1),
        );
      }
      const count = linhas.length;
      linhas = linhas.slice(0, limite);
      if (acao === "gravar") for (const l of linhas) Object.assign(l, patch);
      if (acao === "apagar") tabelas[tabela] = todas.filter((l) => !linhas.includes(l));
      return { data: linhas, error: null, count };
    };
    const onde = (f: (l: Linha) => boolean) => (filtros.push(f), q);
    const um = async () => {
      const r = resolver();
      return { data: r.data[0] ?? null, error: null };
    };
    const q = {
      select: () => q,
      update: (p: Linha) => ((acao = "gravar"), (patch = p), q),
      delete: () => ((acao = "apagar"), q),
      insert: (nova: Linha | Linha[]) => {
        const lista = (Array.isArray(nova) ? nova : [nova]).map((l, i) => ({
          id: `${tabela}-novo-${(tabelas[tabela]?.length ?? 0) + i}`,
          ...l,
        }));
        (tabelas[tabela] ??= []).push(...lista);
        inseridas = lista;
        return q;
      },
      eq: (c: string, v: unknown) => onde((l) => ler(l, c) === v),
      in: (c: string, v: unknown[]) => onde((l) => v.includes(ler(l, c))),
      is: (c: string, v: unknown) => onde((l) => ler(l, c) === v),
      lte: (c: string, v: string) => onde((l) => ler(l, c) !== null && String(ler(l, c)) <= v),
      gt: (c: string, v: string) => onde((l) => ler(l, c) !== null && String(ler(l, c)) > v),
      gte: (c: string, v: string) => onde((l) => ler(l, c) !== null && String(ler(l, c)) >= v),
      not: (c: string, op: string, v: unknown) =>
        onde((l) => (op === "is" ? ler(l, c) !== v : true)),
      // Só a forma `x.is.null,x.lte.<valor>`: a fila de quem já pode ser tentado.
      or: (expr: string) => {
        const [, c, v] = expr.match(/^(\w+)\.is\.null,\1\.lte\.(.+)$/)!;
        return onde((l) => ler(l, c!) === null || String(ler(l, c!)) <= v!);
      },
      order: (coluna: string, o?: { ascending?: boolean }) => (
        (ordem = { coluna, asc: o?.ascending !== false }), q
      ),
      limit: (n: number) => ((limite = n), q),
      maybeSingle: um,
      single: um,
      then: (ok: (v: unknown) => unknown, erro?: (e: unknown) => unknown) =>
        Promise.resolve().then(resolver).then(ok, erro),
    };
    return q;
  };
  return { from } as never;
}
