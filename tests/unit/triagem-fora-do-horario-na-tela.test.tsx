import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import {
  TriggerEditor,
  type AfterHoursValue,
  type TriggerValue,
} from "@/app/app/ai/agents/[id]/_components/TriggerEditor";

const valor = (after_hours?: AfterHoursValue): TriggerValue => ({
  events: ["message"],
  filters: {
    ignore_groups: true,
    ignore_self: true,
    keyword_regex: null,
    business_hours: {
      timezone: "America/Sao_Paulo",
      start: "08:00",
      end: "18:00",
      weekdays: [1],
      notice: "Voltamos amanhã.",
      after_hours,
    },
  },
  concurrency: "one_per_conversation",
});

it("vem desligada e, ao ligar, preserva o resto do horário", () => {
  const onChange = vi.fn();
  render(<TriggerEditor value={valor()} onChange={onChange} />);
  const chave = screen.getByLabelText("Acolher com IA fora do horário");
  expect(chave).not.toBeChecked();
  fireEvent.click(chave);
  expect(onChange.mock.calls[0]![0].filters.business_hours).toMatchObject({
    start: "08:00",
    notice: "Voltamos amanhã.",
    after_hours: { enabled: true, introduction: "", max_replies: 4 },
  });
});

it("avisa quando a apresentação não diz que é virtual", () => {
  const { rerender } = render(
    <TriggerEditor value={valor({ enabled: true, introduction: "Oi, é a Fernanda" })} onChange={vi.fn()} />,
  );
  expect(screen.getByRole("alert")).toBeInTheDocument();
  rerender(
    <TriggerEditor
      value={valor({ enabled: true, introduction: "Sou a assistente virtual" })}
      onChange={vi.fn()}
    />,
  );
  expect(screen.queryByRole("alert")).toBeNull();
});
