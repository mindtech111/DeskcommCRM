import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * `bg-accent` é a cor da MARCA de cada instalação. Num tema de marca escura, um
 * `hover:bg-accent` sem `hover:text-accent-foreground` deixa texto escuro sobre
 * fundo escuro: na janela "Marcar como perdido" o motivo sumia sob o mouse.
 * Realce neutro é `hover:bg-muted`.
 */
describe("hover com a cor da marca", () => {
  it("sempre troca também a cor do texto", () => {
    const arquivos = execFileSync("git", ["ls-files", "app", "components"], { encoding: "utf8" })
      .split("\n")
      .filter((f) => f.endsWith(".tsx") && !f.includes(".test."));
    expect(arquivos.length).toBeGreaterThan(100);

    const semTexto = arquivos.flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .flatMap((linha, i) =>
          /hover:bg-accent(?![\w/-])/.test(linha) && !/hover:text-/.test(linha) ? [`${f}:${i + 1}`] : [],
        ),
    );
    expect(semTexto).toEqual([]);
  });
});
