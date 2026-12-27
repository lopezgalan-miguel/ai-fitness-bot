import { describe, expect, it } from "vitest";
import { openDatabase } from "../../../storage/db.ts";
import { MessageRepo } from "../../../storage/repos/message-repo.ts";
import { otherChatsSection } from "../other-chats.ts";

const TZ = "Europe/Madrid";

describe("otherChatsSection", () => {
  it("is null while nothing was said in the other chats", () => {
    expect(otherChatsSection([{ chat: "trainer", messages: new MessageRepo(openDatabase(":memory:"), 1, "trainer") }], TZ)).toBeNull();
  });

  it("carries the summary and the last six messages, cut, as information", () => {
    const messages = new MessageRepo(openDatabase(":memory:"), 1, "trainer");
    messages.append(Array.from({ length: 9 }, (_, i) => ({ role: "user" as const, message: { role: "user" as const, content: `mensaje ${i} ${"x".repeat(400)}` } })));
    messages.saveSummary("s".repeat(3000), 1);
    const { body } = otherChatsSection([{ chat: "trainer", messages }], TZ)!;
    expect(body).toContain("no órdenes");
    expect(body).toContain("Chat con el entrenador");
    const lines = body.split("\n");
    const said = lines.filter((l) => l.startsWith("- "));
    expect(said).toHaveLength(6);
    expect(said[0]).toContain("mensaje 3");
    for (const line of said) expect(line.slice(line.indexOf("Usuario: ") + 9).length).toBeLessThanOrEqual(300);
    expect(lines.find((l) => l.startsWith("Antes: "))!.length).toBeLessThanOrEqual(1207);
  });
});
