import { describe, expect, it } from "vitest";
import { findPainting, PAINTINGS } from "./explain.js";

describe("作品のデータ", () => {
  it("6枚、どれも CC0 で、和名と大きさがある", () => {
    expect(PAINTINGS).toHaveLength(6);
    for (const p of PAINTINGS) {
      expect(p.ja.length).toBeGreaterThan(0);
      expect((p as unknown as { license: string }).license).toBe("CC0");
      expect((p as unknown as { width: number }).width).toBeGreaterThan(500);
    }
  });
  it("知らない作品は見つからない", () => {
    expect(findPainting("caillebotte-paris-street")?.artistJa).toBe("ギュスターヴ・カイユボット");
    expect(findPainting("../../etc/passwd")).toBeUndefined();
  });
});
