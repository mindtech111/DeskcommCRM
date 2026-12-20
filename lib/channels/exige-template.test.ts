import { describe, expect, it } from "vitest";

import { CHANNEL_PROVIDER_META, CHANNEL_PROVIDER_WAHA } from "./capabilities";
import { canalExigeTemplate } from "./exige-template";

describe("canalExigeTemplate", () => {
  it("o canal por QR não exige modelo", () => {
    expect(canalExigeTemplate(CHANNEL_PROVIDER_WAHA)).toBe(false);
  });

  it("o canal oficial exige modelo aprovado", () => {
    expect(canalExigeTemplate(CHANNEL_PROVIDER_META)).toBe(true);
  });

  it("provider desconhecido falha fechado: não exige, e também não inventa envio", () => {
    expect(canalExigeTemplate("desconhecido")).toBe(false);
  });
});
