import { describe, expect, it } from "vitest";

import {
  buildInAppFallbackSubject,
  buildReplySubject,
  extractEmailAddress,
  extractTicketNumberFromSubject,
  formatReplyHtml,
  htmlToPlainTextFallback,
  normalizeMessageId,
  parseReferencesHeader,
} from "./threading";

describe("support threading helpers", () => {
  it("extracts email and display name from RFC 5322 From headers", () => {
    expect(extractEmailAddress("Jane Doe <Jane@Example.COM>")).toEqual({
      email: "jane@example.com",
      name: "Jane Doe",
    });
    expect(extractEmailAddress("  USER@DOMAIN.APP ")).toEqual({
      email: "user@domain.app",
      name: null,
    });
  });

  it("normalizes Message-IDs and parses References headers", () => {
    expect(normalizeMessageId("abc@mail.test")).toBe("<abc@mail.test>");
    expect(normalizeMessageId(" <abc@mail.test> ")).toBe("<abc@mail.test>");
    expect(normalizeMessageId("")).toBeNull();
    expect(parseReferencesHeader("<a@x.com> <b@x.com>, <a@x.com>")).toEqual([
      "<a@x.com>",
      "<b@x.com>",
    ]);
  });

  it("extracts [Ticket #<num>] case-insensitively from subjects", () => {
    expect(extractTicketNumberFromSubject("Re: [Ticket #1042] Crash on export")).toBe(1042);
    expect(extractTicketNumberFromSubject("fwd: [ticket   #1001] help")).toBe(1001);
    expect(extractTicketNumberFromSubject("[Ticket #999] below range")).toBeNull();
    expect(extractTicketNumberFromSubject("No ticket number here")).toBeNull();
  });

  it("builds reply subject with Re: and [Ticket #<num>] without duplicating", () => {
    expect(buildReplySubject("Export crash", 1001)).toBe("Re: [Ticket #1001] Export crash");
    expect(buildReplySubject("Re: [Ticket #1001] Export crash", 1001)).toBe(
      "Re: [Ticket #1001] Export crash",
    );
    expect(buildReplySubject("[Ticket #1001] Export crash", 1001)).toBe(
      "Re: [Ticket #1001] Export crash",
    );
  });

  it("builds fallback subject for in-app reports", () => {
    expect(buildInAppFallbackSubject("bug", "App freezes when opening project")).toBe(
      "[bug] App freezes when opening project",
    );
    expect(buildInAppFallbackSubject(undefined, "Need help with billing")).toBe(
      "[support] Need help with billing",
    );
  });

  it("formats HTML reply safely and strips HTML fallback cleanly", () => {
    expect(formatReplyHtml("Hello <script>alert(1)</script>\n\nSecond line")).toContain(
      "&lt;script&gt;alert(1)&lt;/script&gt;",
    );
    expect(htmlToPlainTextFallback("<p>Line 1</p><p>Line 2</p>")).toBe("Line 1\nLine 2");
  });
});
