/** Celular brasileiro digitado sem o 55 não é gravado sem perguntar. */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EditContactDialog } from "@/components/contacts/EditContactDialog";
import { NewContactDialog } from "@/components/contacts/NewContactDialog";
import { sugestaoComDdiBR } from "@/lib/channels/phone-variants";
import type { Contact } from "@/lib/types/contacts";

const org = vi.hoisted(() => ({ country: "BR" as string }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useActiveOrg: () => ({ currency: "BRL", country: org.country }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

const rede = vi.fn();
const corpos = () => rede.mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)));
const abrir = (ui: ReactNode) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
  return userEvent.setup();
};
const campo = () => screen.getByLabelText(/Telefone/i);
const botao = (nome: RegExp) => screen.getByRole("button", { name: nome });

beforeEach(() => {
  org.country = "BR";
  rede.mockReset().mockImplementation(async () => new Response(JSON.stringify({ data: {} }), { status: 200, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", rede);
});
afterEach(() => vi.unstubAllGlobals());

describe("sugestaoComDdiBR", () => {
  it.each([
    ["+43999990000", "+5543999990000"],
    ["43 99999-0000", "+5543999990000"],
    ["+5543999990000", null],
    ["+12025551234", null],
    ["+351912345678", null],
    ["", null],
  ])("%s → %s", (digitado, esperado) => expect(sugestaoComDdiBR(digitado)).toBe(esperado));
});

describe("cadastro", () => {
  it("não salva enquanto a pessoa não escolhe, e grava com o 55", async () => {
    const user = abrir(<NewContactDialog open onOpenChange={vi.fn()} />);
    await user.type(campo(), "+43999990000");
    await user.click(botao(/Criar contato/));
    expect(rede).not.toHaveBeenCalled();
    await user.click(botao(/Usar \+5543999990000/));
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(botao(/Criar contato/));
    await waitFor(() => expect(corpos()[0]).toMatchObject({ phone_number: "+5543999990000" }));
  });

  it("aceita o número de outro país quando a pessoa diz que é", async () => {
    const user = abrir(<NewContactDialog open onOpenChange={vi.fn()} />);
    await user.type(campo(), "+51987654321");
    await user.click(botao(/outro país/));
    await user.click(botao(/Criar contato/));
    await waitFor(() => expect(corpos()[0]).toMatchObject({ phone_number: "+51987654321" }));
  });

  it("não pergunta em organização de outro país", async () => {
    org.country = "PT";
    const user = abrir(<NewContactDialog open onOpenChange={vi.fn()} />);
    await user.type(campo(), "+34912345678");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("edição", () => {
  const contato = { id: "ct-1", name: "Ana", email: null, birthdate: null, tags: [], custom_fields: {}, phone_number: "+43999990000" } as unknown as Contact;

  it("número já gravado avisa sem impedir de salvar o resto", async () => {
    const user = abrir(<EditContactDialog contact={contato} open onOpenChange={vi.fn()} />);
    expect(screen.getByRole("alert")).toBeTruthy();
    await user.click(botao(/^Salvar$/));
    await waitFor(() => expect(rede).toHaveBeenCalled());
  });

  it("número novo sem o 55 não salva sem escolha", async () => {
    const user = abrir(<EditContactDialog contact={{ ...contato, phone_number: "+5511999998888" }} open onOpenChange={vi.fn()} />);
    await user.clear(campo());
    await user.type(campo(), "+43999990000");
    await user.click(botao(/^Salvar$/));
    expect(rede).not.toHaveBeenCalled();
  });
});
