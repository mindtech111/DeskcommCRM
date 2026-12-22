import { describe, expect, it } from "vitest";

import { entregaImplicita, statusUpdate } from "./status-update";
import type { MessageStatusEvent } from "./webhook";

const AGORA = "2026-09-21T12:00:00.000Z";

function evento(over: Partial<MessageStatusEvent>): MessageStatusEvent {
  return {
    kind: "message_status",
    wabaId: "waba-1",
    externalId: "wamid.HBg",
    status: "sent",
    recipient: "5571992894634",
    errorCode: null,
    errorTitle: null,
    ...over,
  };
}

describe("statusUpdate", () => {
  it("guarda o motivo quando a Meta reprova a entrega", () => {
    const u = statusUpdate(
      evento({ status: "failed", errorCode: 131026, errorTitle: "Message Undeliverable" }),
      AGORA,
    );
    expect(u.status).toBe("failed");
    expect(u.error_code).toBe("131026");
    expect(u.error_message).toBe("Message Undeliverable");
  });

  it("carimba entrega e leitura em vez de achatar tudo em sent", () => {
    expect(statusUpdate(evento({ status: "delivered" }), AGORA)).toMatchObject({
      status: "sent",
      delivered_at: AGORA,
    });
    expect(statusUpdate(evento({ status: "read" }), AGORA)).toMatchObject({
      read_at: AGORA,
    });
  });

  it("a leitura não mexe na hora da entrega; só preenche a que falta, à parte", () => {
    const lida = evento({ status: "read", occurredAt: "2026-09-21T11:59:00.000Z" });
    expect(statusUpdate(lida, AGORA)).toMatchObject({ read_at: "2026-09-21T11:59:00.000Z" });
    expect(statusUpdate(lida, AGORA)).not.toHaveProperty("delivered_at");
    expect(entregaImplicita(lida, AGORA)).toMatchObject({ delivered_at: "2026-09-21T11:59:00.000Z" });
    expect(entregaImplicita(evento({ status: "delivered" }), AGORA)).toBeNull();
  });

  it("não inventa carimbo nem erro no sent cru", () => {
    const u = statusUpdate(evento({ status: "sent" }), AGORA);
    expect(u).toEqual({ status: "sent", updated_at: AGORA });
  });
});
