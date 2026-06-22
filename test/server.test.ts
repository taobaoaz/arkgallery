import { describe, it, expect } from "vitest";
import { TOOLS } from "../src/mcp/server.js";

describe("server tool registry", () => {
  it("registers all 5 tools (4 metadata + 1 icon)", () => {
    expect(TOOLS).toHaveLength(5);
  });

  it("all tool names start with appstore_ and have descriptions", () => {
    for (const t of TOOLS) {
      expect(t.name.startsWith("appstore_")).toBe(true);
      expect(t.description.length).toBeGreaterThan(10);
    }
  });

  it("includes the 4 metadata tools and the icon proxy", () => {
    const names = TOOLS.map((t) => t.name);
    expect(names).toContain("appstore_search");
    expect(names).toContain("appstore_categories");
    expect(names).toContain("appstore_list_by_category");
    expect(names).toContain("appstore_detail");
    expect(names).toContain("appstore_icon");
  });

  it("does not include appstore_check (removed in this rewrite)", () => {
    expect(TOOLS.some((t) => t.name === "appstore_check")).toBe(false);
  });
});
