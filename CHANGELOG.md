# Changelog

All notable changes to **arkgallery** (the AppGallery pass-through ZCode plugin) are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-06-23

Initial release. Split out from [taobaoaz/arkpilot](https://github.com/taobaoaz/arkpilot) v0.2.0.

### 5 MCP tools

**Metadata (4)**
- `appstore_search` — search apps by name; supports `exact` filter
- `appstore_categories` — 15 known categories + web-template supplement
- `appstore_list_by_category` — paginated category browse
- `appstore_detail` — single-app detail by `appId` or `url`

**Icon proxy (1)** ⭐ new
- `appstore_icon` — pass `appId`/`url`, get icon bytes as base64 PNG. The plugin fetches the canonical Huawei CDN URL on demand, caches bytes in a 1 h / 100-entry LRU, and does not write to disk.

### Architecture: pass-through, not download

Reference architecture: [YuKongA/HQ-ICON](https://github.com/YuKongA/HQ-ICON) (the Apple App Store icon viewer that uses the same model). The plugin does **not** bulk-download, persist, or republish AppGallery metadata or icons — it serves as a one-shot proxy to the public endpoints. In-memory caches (5 min for metadata, 1 h LRU for icon bytes) reset when the process exits; no on-disk artifacts.

### Compared to the old `appstore_*` tools in arkpilot v0.2.0

- **Removed** `appstore_check` (diagnostic tool). Proxy failure now surfaces directly as `source: "partial"` with a `note`.
- **Same** 4 metadata tools, same schema, same return shape, same `source`/`note`/`fetchedAt` fields.
- **Same** Playwright browser-fallback path (anti-scraping signature bypass).
- **Same** 5-min metadata cache, 1 req/s + 0-500ms jitter rate limit, 429/503 retry with exponential backoff (200/600/1800 ms).
- **Added** `appstore_icon` (icon proxy with LRU).
- **Added** `httpBinary()` to `lib/http.ts` (sibling of `httpJson` / `httpText`).
- **Same** test fixtures (4 JSON files under `test/fixtures/appgallery/`) — these are data shapes, not assets.

### Quality

- 18 vitest tests (parser + 4 metadata + 1 icon-proxy cases) + 4 server test cases = 22 tests
- TypeScript `strict: true`; `tsc --noEmit` passes
- `npm audit` — 0 vulnerabilities
- Pass-through model means no `data/`, no `dist/data/`, no release assets
