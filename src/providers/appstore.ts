// src/providers/appstore.ts
//
// Pass-through AppGallery metadata + icon proxy.
// Reference architecture: HQ-ICON (https://github.com/YuKongA/HQ-ICON).
//
// Key invariants:
//   - This plugin does NOT bulk-download, persist, or republish app metadata
//     or icons. It serves as a pass-through proxy to the public AppGallery
//     endpoints so MCP clients can look up apps one query at a time.
//   - Metadata is cached in-memory for 5 minutes (per process).
//   - Icon bytes are cached in a 100-entry LRU for 1 hour (per process).
//   - On failure, the tool returns { ok: true, source: "partial", note: "..." }
//     and the caller can decide what to do.
//   - AppGallery ToS prohibit systematic retrieval of content; this plugin
//     intentionally only fetches one app / one page per call.

import { httpJson } from "../lib/http.js";
import { httpBinary } from "../lib/http.js";
import type {
  AppInfo,
  Category,
  SearchInput,
  SearchResult,
  CategoriesResult,
  ListByCategoryInput,
  ListResult,
  DetailInput,
  DetailResult,
  IconResult,
  IconData,
} from "./appstore.types.js";

// Calibrated real AppGallery interface (spec 2026-06-22 confirmed by capture).
// webEdge base URL; all calls go through GET /uowap/index + method query param.
const API_BASE = "https://web-drcn.hispace.dbankcloud.com/edge/uowap/index";
const WEB_BASE = "https://appgallery.huawei.com";
const SERVICE_TYPE = 20;
const MAX_RESULTS = 25;

function buildApiUrl(method: string, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams({
    method,
    serviceType: String(SERVICE_TYPE),
    maxResults: String(MAX_RESULTS),
    zone: "",
    locale: "zh",
    ...extra,
  });
  return `${API_BASE}?${params.toString()}`;
}

// Browser fallback: webEdge requires an InterfaceCode signature computed in
// the browser. Pure HTTP from the server is rejected with 403 + rtnCode 1002.
// We fall back to headless Chromium (Playwright) that simulates real user
// input and captures the XHR response.
//
// Playwright is optional. When not installed, we return null and the caller
// downgrades to "partial".
async function fetchViaBrowser(
  pageUrl: string,
  opts: { searchKeyword?: string; timeoutMs?: number; collectAll?: boolean } = {},
): Promise<any | null> {
  let chromium: any;
  try {
    ({ chromium } = await import("playwright"));
  } catch {
    return null;
  }
  const timeoutMs = opts.timeoutMs ?? 45000;
  let browser: any;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    let captured: any = null;
    const collected: any[] = [];
    page.on("response", async (r: any) => {
      const u = r.url();
      try {
        const t = await r.text();
        if (!t.trim().startsWith("{")) return;
        if (opts.searchKeyword) {
          if (u.includes("completeSearchWord")) {
            const j = JSON.parse(t);
            if (j?.app?.detailId) captured = { kind: "exact-app", payload: j.app };
          }
          return;
        }
        if (opts.collectAll && u.includes("getTabDetail")) {
          collected.push({ url: u, json: JSON.parse(t) });
          return;
        }
        if (u.includes("getTabDetail") && !captured) {
          captured = { kind: "tab-detail", payload: JSON.parse(t) };
        }
      } catch {
        /* ignore */
      }
    });
    const targetUrl = opts.searchKeyword ? WEB_BASE : pageUrl;
    await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs }).catch(() => {});
    if (opts.searchKeyword) {
      try {
        await page.waitForSelector("input", { timeout: 10000 }).catch(() => null);
        const input = await page.$("input").catch(() => null);
        if (input) {
          await input.click();
          await input.fill("");
          await input.type(opts.searchKeyword, { delay: 100 });
          await page.waitForTimeout(3500);
        }
      } catch {
        /* ignore */
      }
    }
    await page.waitForTimeout(1500);
    if (opts.collectAll) return { kind: "tab-detail-all", payload: collected };
    return captured;
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

/** Test hook: lets unit tests replace the browser fallback to avoid booting Chromium. */
export const _testHooks = { fetchViaBrowser };

function isBlockedBySignature(res: { ok: boolean; json?: any }): boolean {
  if (res.ok) {
    const code = res.json?.rtnCode;
    return code === 1002 || code === "1002";
  }
  return true;
}

// Rate limiter: 1 req/s + 0-500ms jitter. Module-level.
const MIN_INTERVAL_MS = 1000;
let lastReqAt = 0;
async function rateLimit(): Promise<void> {
  const now = Date.now();
  const wait = MIN_INTERVAL_MS - (now - lastReqAt);
  if (wait > 0) await sleep(wait + Math.random() * 500);
  lastReqAt = Date.now();
}
function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// 5-min in-memory cache for metadata responses.
const CACHE_TTL = 5 * 60 * 1000;
const cache = new Map<string, { at: number; result: any }>();
async function withCache<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL) {
    return { ...(hit.result as object), source: "cache" } as T;
  }
  const result = await fn();
  cache.set(key, { at: Date.now(), result });
  return result;
}

// 1-hour LRU cache for icon bytes (100 entries max).
const ICON_TTL = 60 * 60 * 1000;
const ICON_MAX = 100;
interface IconEntry { at: number; data: IconData }
const iconCache = new Map<string, IconEntry>();
function iconCacheGet(key: string): IconData | null {
  const e = iconCache.get(key);
  if (!e) return null;
  if (Date.now() - e.at > ICON_TTL) { iconCache.delete(key); return null; }
  // LRU: refresh insertion order
  iconCache.delete(key);
  iconCache.set(key, e);
  return e.data;
}
function iconCacheSet(key: string, data: IconData): void {
  if (iconCache.has(key)) iconCache.delete(key);
  iconCache.set(key, { at: Date.now(), data });
  while (iconCache.size > ICON_MAX) {
    const oldest = iconCache.keys().next().value;
    if (oldest === undefined) break;
    iconCache.delete(oldest);
  }
}

async function retryWithBackoff<T>(
  fn: () => Promise<{ ok: boolean; status: number } & T>,
): Promise<{ ok: boolean; status: number } & T> {
  const backoffs = [200, 600, 1800];
  let last: { ok: boolean; status: number } & T;
  for (let i = 0; i <= backoffs.length; i++) {
    last = await fn();
    if (last.ok) return last;
    if (last.status !== 429 && last.status !== 503) return last;
    if (i < backoffs.length) await sleep(backoffs[i]);
  }
  return last!;
}

function detailWebUrl(appId: string): string {
  return `${WEB_BASE}/app/${appId}`;
}
function appIdFromDetailId(detailId?: string): string | undefined {
  if (!detailId) return undefined;
  const m = /app\|([A-Za-z0-9]+)/.exec(detailId);
  return m?.[1];
}
function pick(obj: any, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = obj?.[k];
    if (typeof v === "string" && v) return v;
  }
  return undefined;
}

function mapItem(info: any): AppInfo | null {
  const name = pick(info, ["name", "appName", "title"]);
  if (!name) return null;
  const appId =
    pick(info, ["appid", "appId"]) ??
    appIdFromDetailId(pick(info, ["detailId"])) ??
    pick(info, ["ID", "id"]);
  const url = detailWebUrl(appId || "");
  if (!appId || !url) return null;
  return {
    name,
    pkg: pick(info, ["package", "packageName", "pkg", "bundleName"]),
    appId,
    dev: pick(info, ["developerName", "developer", "dev", "companyName", "authorName"]),
    icon: pick(info, ["icon", "iconUrl", "logo"]),
    category: pick(info, ["kindName", "categoryName", "category", "tagName"]),
    url,
  };
}

function extractApps(raw: any): AppInfo[] {
  const layoutData = raw?.layoutData ?? raw?.data?.layoutData ?? [];
  if (!Array.isArray(layoutData)) return [];
  const out: AppInfo[] = [];
  for (const layout of layoutData) {
    const dataList = layout?.dataList ?? [];
    if (!Array.isArray(dataList)) continue;
    for (const dl of dataList) {
      if (dl && typeof dl === "object" && (dl.appid || dl.ID || dl.package) && dl.name) {
        const m = mapItem(dl);
        if (m) out.push(m);
        continue;
      }
      const list = dl?.list ?? dl?.appList;
      if (Array.isArray(list)) {
        for (const it of list) {
          const m = mapItem(it);
          if (m) out.push(m);
        }
      }
    }
  }
  return out;
}

function parseSearch(raw: any): AppInfo[] { return extractApps(raw); }

function parseList(raw: any): AppInfo[] { return extractApps(raw); }

function parseDetail(raw: any): AppInfo | null {
  const apps = extractApps(raw);
  return apps[0] ?? null;
}

function parseCategories(raw: any): Category[] {
  const tabInfo = raw?.tabInfo ?? raw?.data?.tabInfo ?? raw?.categoryList ?? raw?.data?.categoryList;
  const out: Category[] = [];
  if (Array.isArray(tabInfo)) {
    for (const t of tabInfo) {
      const id = t?.tabId ?? t?.id;
      const name = t?.name ?? t?.title;
      if (id && name) out.push({ id: String(id), name: String(name) });
    }
  }
  return out;
}

/** Known common categories (web 端无分类导航,基于 mobile App 实际分类预设)。 */
const KNOWN_CATEGORIES: Category[] = [
  { id: "app|game", name: "游戏" },
  { id: "app|app", name: "应用" },
  { id: "app|tool", name: "工具" },
  { id: "app|social", name: "社交" },
  { id: "app|education", name: "教育" },
  { id: "app|music", name: "音乐" },
  { id: "app|video", name: "视频" },
  { id: "app|shopping", name: "购物" },
  { id: "app|photography", name: "摄影" },
  { id: "app|finance", name: "金融理财" },
  { id: "app|travel", name: "出行" },
  { id: "app|health", name: "运动健康" },
  { id: "app|reading", name: "阅读" },
  { id: "app|news", name: "新闻" },
  { id: "app|weather", name: "天气" },
];

// ---------------------------------------------------------------------------
// 4 metadata tools (was 5; appstore_check was removed in this rewrite)
// ---------------------------------------------------------------------------

export async function searchApp(input: SearchInput): Promise<SearchResult> {
  const limit = input.limit ?? 10;
  const cacheKey = `search:${input.query}:${limit}:${input.exact ?? false}`;
  const fetchedAt = new Date().toISOString();
  return withCache(cacheKey, async () => {
    await rateLimit();
    const currentUrl = `${WEB_BASE}/app/search?keyword=${encodeURIComponent(input.query)}`;
    const url = buildApiUrl("internal.getTabDetail", {
      reqPageNum: "1",
      uri: "app|search",
      appid: "search",
      currentUrl: encodeURIComponent(currentUrl),
    });
    const res = await retryWithBackoff(() => httpJson(url));
    let json: any = res.json;
    let source: "online" | "partial" = "online";
    let note: string | undefined;
    if (!res.ok || !res.json || isBlockedBySignature(res)) {
      const browserResult = await _testHooks.fetchViaBrowser(currentUrl, { searchKeyword: input.query });
      if (browserResult) {
        if (browserResult.kind === "exact-app" && browserResult.payload) {
          const app = mapItem(browserResult.payload);
          if (app) {
            return { ok: true, apps: [app], source: "online", note: "exact match via browser fallback", fetchedAt };
          }
        }
        json = browserResult.payload;
        source = "online";
        note = "via browser fallback (related)";
      } else {
        return {
          ok: true, apps: [], source: "partial",
          note: `fetch failed: ${res.error ?? res.status}; browser fallback unavailable (install playwright)`,
          fetchedAt,
        };
      }
    }
    let apps = parseSearch(json);
    if (input.exact) {
      const q = input.query.toLowerCase();
      apps = apps.filter((a) => a.name.toLowerCase() === q);
    }
    apps = apps.slice(0, limit);
    return { ok: true, apps, source, note, fetchedAt };
  });
}

export async function listCategories(): Promise<CategoriesResult> {
  const fetchedAt = new Date().toISOString();
  return withCache("categories", async () => {
    await rateLimit();
    const url = buildApiUrl("internal.getTemplate");
    const res = await retryWithBackoff(() => httpJson(url));
    let webCats: Category[] = [];
    if (res.ok && res.json) {
      const all = parseCategories(res.json);
      webCats = all.filter((c) => !c.id.startsWith("tab_") || c.name !== "搜索");
    }
    const seen = new Set(KNOWN_CATEGORIES.map((c) => c.id));
    const merged = [...KNOWN_CATEGORIES];
    for (const c of webCats) if (!seen.has(c.id)) { merged.push(c); seen.add(c.id); }
    return {
      ok: true,
      categories: merged,
      source: "online",
      note: "web 端无分类导航,基于移动端常见分类预设 + web 模板补充",
      fetchedAt,
    };
  });
}

export async function listByCategory(input: ListByCategoryInput): Promise<ListResult> {
  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? 20;
  const cacheKey = `list:${input.category}:${page}:${pageSize}`;
  const fetchedAt = new Date().toISOString();
  return withCache(cacheKey, async () => {
    await rateLimit();
    const url = buildApiUrl("internal.getTabDetail", {
      reqPageNum: String(page),
      uri: input.category,
    });
    const res = await retryWithBackoff(() => httpJson(url));
    let json: any = res.json;
    let source: "online" | "partial" = "online";
    let note: string | undefined;
    if (!res.ok || !res.json || isBlockedBySignature(res)) {
      const pageUrl = `${WEB_BASE}/app/${encodeURIComponent(input.category)}`;
      const browserResult = await _testHooks.fetchViaBrowser(pageUrl);
      if (browserResult?.kind === "tab-detail") {
        json = browserResult.payload;
        note = "via browser fallback";
      } else {
        return { ok: true, apps: [], page, pageSize, source: "partial", note: `fetch failed: ${res.error ?? res.status}; browser fallback unavailable`, fetchedAt };
      }
    }
    const apps = parseList(json);
    const totalPages = json?.totalPages;
    return { ok: true, apps, page, pageSize, totalPages, source, note, fetchedAt };
  });
}

export async function getDetail(input: DetailInput): Promise<DetailResult> {
  const fetchedAt = new Date().toISOString();
  const appId = input.appId ?? (input.url ? input.url.split("/").pop() : undefined);
  if (!appId) {
    return { ok: false, app: null, source: "partial", note: "need appId or url", fetchedAt };
  }
  const cacheKey = `detail:${appId}`;
  return withCache(cacheKey, async () => {
    await rateLimit();
    const url = buildApiUrl("internal.getTabDetail", {
      reqPageNum: "1",
      uri: `app|${appId}`,
    });
    const res = await retryWithBackoff(() => httpJson(url));
    let json: any = res.json;
    let source: "online" | "partial" = "online";
    let note: string | undefined;
    if (!res.ok || !res.json || isBlockedBySignature(res)) {
      const pageUrl = `${WEB_BASE}/app/${appId}`;
      const browserResult = await _testHooks.fetchViaBrowser(pageUrl, { collectAll: true });
      if (browserResult?.kind === "tab-detail-all" && Array.isArray(browserResult.payload)) {
        const wanted = browserResult.payload.find((entry: any) => {
          const j = entry.json;
          if (!j) return false;
          const apps = extractApps(j);
          return apps.some((a) => a.appId === appId);
        });
        json = wanted?.json ?? browserResult.payload[0]?.json;
        note = "via browser fallback";
      } else {
        return { ok: true, app: null, source: "partial", note: `fetch failed: ${res.error ?? res.status}; browser fallback unavailable`, fetchedAt };
      }
    }
    return { ok: true, app: parseDetail(json), source, note, fetchedAt };
  });
}

// ---------------------------------------------------------------------------
// 1 new tool: appstore_icon (icon proxy + LRU)
// ---------------------------------------------------------------------------

/** Parse PNG width/height from the first 24 bytes of a PNG. */
function pngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24) return null;
  // PNG signature 8 bytes + IHDR chunk: 4 length + 4 type + 4 width + 4 height
  if (
    bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47
  ) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16, false);
  const height = view.getUint32(20, false);
  return { width, height };
}

export async function appstoreIcon(input: DetailInput): Promise<IconResult> {
  const fetchedAt = new Date().toISOString();
  const appId = input.appId ?? (input.url ? input.url.split("/").pop() : undefined);
  if (!appId) {
    return { ok: false, icon: null, source: "partial", note: "need appId or url", fetchedAt };
  }
  // Resolve metadata to get the icon URL.
  const detail = await getDetail({ appId });
  if (!detail.ok || !detail.app?.icon) {
    return {
      ok: false, icon: null,
      source: detail.source,
      note: detail.note ?? "no icon URL in detail",
      fetchedAt,
    };
  }
  const sourceUrl = detail.app.icon;
  const cacheKey = sourceUrl;
  const cached = iconCacheGet(cacheKey);
  if (cached) {
    return { ok: true, icon: cached, source: "cache", note: "from in-memory LRU", fetchedAt };
  }
  // Pass-through fetch. httpBinary() adds a polite User-Agent so the Huawei
  // CDN doesn't 403 us as an obvious bot.
  const res = await httpBinary(sourceUrl, { timeout: 15000 });
  if (!res.ok || !res.bytes) {
    return {
      ok: false, icon: null,
      source: "partial",
      note: `icon fetch failed: ${res.error ?? res.status}`,
      fetchedAt,
    };
  }
  // Strip the null terminator that some servers append; trim trailing
  // control bytes; keep binary integrity for everything else.
  let bytes = res.bytes;
  while (bytes.length && (bytes[bytes.length - 1] === 0x00 || bytes[bytes.length - 1] === 0x0a)) {
    bytes = bytes.subarray(0, bytes.length - 1);
  }
  const dims = pngDimensions(bytes);
  const b64 = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  const data: IconData = {
    sourceUrl,
    mime: res.mime || "image/png",
    bytesBase64: b64,
    sizeBytes: bytes.length,
    width: dims?.width,
    height: dims?.height,
  };
  iconCacheSet(cacheKey, data);
  return { ok: true, icon: data, source: "proxy", fetchedAt };
}

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

export function _resetAppstoreStateForTest(): void {
  cache.clear();
  iconCache.clear();
  lastReqAt = 0;
}
