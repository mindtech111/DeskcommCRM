import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

describe("agenda do resumo do CEO", () => {
  const sh = readFileSync("docker/scheduler/entrypoint.sh", "utf8");

  it("entra segunda a sexta às 9h UTC e não mexe no resumo comercial", () => {
    expect(sh).toContain("0 11 * * *|120|api/v1/cron/resumo-diario-comercial");
    expect(sh).toContain("0 9 * * 1-5|120|api/v1/cron/resumo-ceo");
  });
});
