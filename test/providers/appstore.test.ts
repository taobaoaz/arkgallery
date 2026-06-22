// test/providers/appstore.test.ts
import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("../../src/lib/http.js", async () => {
  return {
    httpJson: vi.fn(),
    httpText: vi.fn(),
    httpBinary: vi.fn(),
  };
});

import { httpJson, httpBinary } from "../../src/lib/http.js";
import {
  searchApp,
  listCategories,
  listByCategory,
  getDetail,
  appstoreIcon,
  _resetAppstoreStateForTest,
  _testHooks,
} from "../../src/providers/appstore.js";

const fx = (name: string) => JSON.parse(
  require("node:fs").readFileSync(
    require("node:path").join(__dirname, "..", "fixtures", "appgallery", name),
    "utf-8",
  ),
);

beforeEach(() => {
  vi.mocked(httpJson).mockReset();
  vi.mocked(httpBinary).mockReset();
  _resetAppstoreStateForTest();
  _testHooks.fetchViaBrowser = async () => null;
});

describe("appstore.searchApp", () => {
  it("returns parsed apps online", async () => {
    vi.mocked(httpJson).mockResolvedValue({ ok: true, status: 200, json: fx("search-weixin.json") });
    const r = await searchApp({ query: "微信" });
    expect(r.ok).toBe(true);
    expect(r.source).toBe("online");
    expect(r.apps).toHaveLength(2);
    expect(r.apps[0]).toMatchObject({ name: "微信", pkg: "com.tencent.mm", appId: "C10001" });
  });

  it("exact filter keeps only same-name matches (case-insensitive)", async () => {
    vi.mocked(httpJson).mockResolvedValue({ ok: true, status: 200, json: fx("search-weixin.json") });
    const r = await searchApp({ query: "微信", exact: true });
    expect(r.apps.map((a) => a.name)).toEqual(["微信"]);
  });

  it("limit caps the result count", async () => {
    vi.mocked(httpJson).mockResolvedValue({ ok: true, status: 200, json: fx("search-weixin.json") });
    const r = await searchApp({ query: "微信", limit: 1 });
    expect(r.apps).toHaveLength(1);
  });

  it("HTTP failure + no browser -> partial", async () => {
    vi.mocked(httpJson).mockResolvedValue({ ok: false, status: 0, error: "ENETUNREACH" });
    const r = await searchApp({ query: "微信" });
    expect(r.source).toBe("partial");
    expect(r.apps).toEqual([]);
    expect(r.note).toMatch(/fetch failed/);
  });

  it("blocked by signature -> browser fallback path (online with note)", async () => {
    vi.mocked(httpJson).mockResolvedValue({ ok: true, status: 403, json: { rtnCode: 1002 } });
    _testHooks.fetchViaBrowser = async () => ({ kind: "tab-detail", payload: fx("search-weixin.json") });
    const r = await searchApp({ query: "微信" });
    expect(r.source).toBe("online");
    expect(r.note).toMatch(/browser fallback/);
  });

  it("browser exact-app path -> single app, exact match", async () => {
    vi.mocked(httpJson).mockResolvedValue({ ok: true, status: 403, json: { rtnCode: 1002 } });
    _testHooks.fetchViaBrowser = async () => ({ kind: "exact-app", payload: { appid: "C5683", name: "微信" } });
    const r = await searchApp({ query: "微信", exact: true });
    expect(r.apps).toHaveLength(1);
    expect(r.apps[0].appId).toBe("C5683");
    expect(r.note).toMatch(/exact match/);
  });

  it("cache hit: second call does not call httpJson again", async () => {
    vi.mocked(httpJson).mockResolvedValue({ ok: true, status: 200, json: fx("search-weixin.json") });
    await searchApp({ query: "微信" });
    await searchApp({ query: "微信" });
    expect(vi.mocked(httpJson)).toHaveBeenCalledTimes(1);
  });
});

describe("appstore.listCategories", () => {
  it("returns 15 known categories online", async () => {
    vi.mocked(httpJson).mockResolvedValue({ ok: true, status: 200, json: fx("categories.json") });
    const r = await listCategories();
    expect(r.ok).toBe(true);
    expect(r.source).toBe("online");
    expect(r.categories.length).toBeGreaterThanOrEqual(15);
    expect(r.categories.find((c) => c.id === "app|game")?.name).toBe("游戏");
  });

  it("HTTP failure still returns 15 known categories (offline-tolerant)", async () => {
    vi.mocked(httpJson).mockResolvedValue({ ok: false, status: 0, error: "ENETUNREACH" });
    const r = await listCategories();
    expect(r.ok).toBe(true);
    expect(r.categories.length).toBeGreaterThanOrEqual(15);
  });
});

describe("appstore.listByCategory", () => {
  it("returns apps + pagination online", async () => {
    vi.mocked(httpJson).mockResolvedValue({ ok: true, status: 200, json: fx("list-game-page1.json") });
    const r = await listByCategory({ category: "app|game", page: 1 });
    expect(r.ok).toBe(true);
    expect(r.apps).toHaveLength(1);
    expect(r.apps[0].name).toBe("王者荣耀");
    expect(r.page).toBe(1);
    expect(r.pageSize).toBe(20);
    expect(r.totalPages).toBe(5);
  });

  it("default page=1, pageSize=20", async () => {
    vi.mocked(httpJson).mockResolvedValue({ ok: true, status: 200, json: fx("list-game-page1.json") });
    const r = await listByCategory({ category: "app|game" });
    expect(r.page).toBe(1);
    expect(r.pageSize).toBe(20);
  });
});

describe("appstore.getDetail", () => {
  it("by appId returns the AppInfo", async () => {
    vi.mocked(httpJson).mockResolvedValue({ ok: true, status: 200, json: fx("detail-weixin.json") });
    const r = await getDetail({ appId: "C10001" });
    expect(r.ok).toBe(true);
    expect(r.app?.name).toBe("微信");
    expect(r.app?.category).toBe("社交");
  });

  it("HTTP 404 -> partial, app=null", async () => {
    vi.mocked(httpJson).mockResolvedValue({ ok: false, status: 404, error: "HTTP 404" });
    const r = await getDetail({ appId: "C00000" });
    expect(r.source).toBe("partial");
    expect(r.app).toBeNull();
  });
});

describe("appstore.appstoreIcon", () => {
  it("missing appId/url -> partial, ok=false", async () => {
    const r = await appstoreIcon({});
    expect(r.ok).toBe(false);
    expect(r.source).toBe("partial");
  });

  it("appId not found in detail -> partial, ok=false", async () => {
    vi.mocked(httpJson).mockResolvedValue({ ok: false, status: 404, error: "HTTP 404" });
    const r = await appstoreIcon({ appId: "C00000" });
    expect(r.ok).toBe(false);
    expect(r.source).toBe("partial");
  });

  it("appId resolves, icon CDN fetch OK -> returns base64 PNG bytes", async () => {
    // First call: getDetail -> httpJson returns detail with icon URL
    vi.mocked(httpJson).mockResolvedValueOnce({ ok: true, status: 200, json: fx("detail-weixin.json") });
    // Second call: httpBinary returns a tiny fake PNG (1x1 red, valid PNG header)
    const fakePng = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // signature
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, // IHDR len + type
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, // width=1, height=1
      0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, // bit depth, color, CRC
      0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, // IDAT len + type
      0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
      0x00, 0x00, 0x03, 0x00, 0x01, 0x5b, 0x67, 0x9b,
      0xa3, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
      0x44, 0xae, 0x42, 0x60, 0x82, // IEND
    ]);
    vi.mocked(httpBinary).mockResolvedValue({
      ok: true, status: 200, bytes: fakePng, mime: "image/png",
    });
    const r = await appstoreIcon({ appId: "C10001" });
    expect(r.ok).toBe(true);
    expect(r.source).toBe("proxy");
    expect(r.icon).not.toBeNull();
    expect(r.icon!.sourceUrl).toContain("appimg-drcn.dbankcdn.com");
    expect(r.icon!.mime).toBe("image/png");
    expect(r.icon!.sizeBytes).toBeGreaterThan(0);
    expect(r.icon!.bytesBase64.length).toBeGreaterThan(0);
    // base64 should decode to the same bytes
    const decoded = Buffer.from(r.icon!.bytesBase64, "base64");
    expect(decoded.length).toBe(fakePng.length);
    expect(decoded[0]).toBe(0x89);
  });

  it("LRU cache: second call does not re-fetch the icon bytes", async () => {
    vi.mocked(httpJson).mockResolvedValue({ ok: true, status: 200, json: fx("detail-weixin.json") });
    const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    vi.mocked(httpBinary).mockResolvedValue({ ok: true, status: 200, bytes: fakePng, mime: "image/png" });
    const r1 = await appstoreIcon({ appId: "C10001" });
    const r2 = await appstoreIcon({ appId: "C10001" });
    expect(r1.source).toBe("proxy");
    expect(r2.source).toBe("cache");
    expect(vi.mocked(httpBinary)).toHaveBeenCalledTimes(1);
  });

  it("icon fetch failure -> partial, ok=false", async () => {
    vi.mocked(httpJson).mockResolvedValueOnce({ ok: true, status: 200, json: fx("detail-weixin.json") });
    vi.mocked(httpBinary).mockResolvedValueOnce({ ok: false, status: 403, error: "HTTP 403" });
    const r = await appstoreIcon({ appId: "C10001" });
    expect(r.ok).toBe(false);
    expect(r.source).toBe("partial");
    expect(r.note).toMatch(/fetch failed/);
  });
});
