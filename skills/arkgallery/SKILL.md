---
name: arkgallery
description: 通过 arkgallery MCP 工具查询华为应用市场 (AppGallery) 应用元数据,或代理获取应用图标。
---

# ArkGallery

Use this skill when the user wants to look up AppGallery (华为应用市场) app info or fetch an app's icon.

**MCP server name**: `arkgallery`
**Tools exposed to the model**: `mcp__arkgallery__<tool>`

## Two-API model

This plugin deliberately separates **metadata** from **image bytes**:

- 4 metadata tools return JSON describing apps (name, package, developer, icon URL, etc.).
- 1 icon tool (`appstore_icon`) returns the actual PNG bytes as a base64 string. Use it when the user wants to display an icon.

Why split: the metadata endpoint is small and cacheable; icon bytes are big, slow, and bounded by a separate LRU. They have different freshness / cost profiles, so they have different tools.

## Default workflow

1. **Find a specific app** → `appstore_search({ query: "微信", exact: true })`.
   `exact: true` returns only exact-name matches; otherwise a small list of related apps.
2. **List categories** → `appstore_categories()`. The result has at least 15 known categories; grab the `id` for the next step.
3. **Browse a category** → `appstore_list_by_category({ category: "app|game", page: 1 })`.
4. **Enrich one app's fields** → `appstore_detail({ appId: "C5683" })` or `{ url: "https://appgallery.huawei.com/app/C5683" }`.
5. **Render the icon** → `appstore_icon({ appId: "C5683" })`. The tool returns `{ sourceUrl, mime: "image/png", bytesBase64, sizeBytes, width?, height? }`. Decode the base64 to a `Uint8Array` and feed it to your image framework.

## What `source` and `note` mean

Every response carries a `source` field. Trust it.

| `source` | Meaning |
|---|---|
| `online` (metadata) / `proxy` (icon) | Fresh fetch from Huawei's API / CDN. |
| `cache` | Served from this process's in-memory cache (5 min for metadata, 1 h for icons). |
| `partial` | Something failed; the `note` field explains what. The result may be empty / incomplete; you can usually retry, or fall back to the next call. |

For icons, the LRU holds up to 100 entries. If you call `appstore_icon` with the same `appId` twice in quick succession, the second call will be `source: "cache"` and avoids re-fetching the bytes.

## Coverage & honesty

AppGallery has **no public "list all apps" API** and applies anti-scraping (browser fingerprinting, IP rate limits). These tools cover reachable apps (rankings + categories + search) but **do not guarantee 100% coverage**.

Without `playwright` installed, some anti-scraped metadata responses return `partial`; the plugin still works in HTTP-only mode for popular apps.

## When NOT to use this plugin

- Bulk-downloading or republishing AppGallery data is **outside the scope** of this plugin. AppGallery's terms of service prohibit systematic retrieval; for enterprise data partnerships, contact Huawei directly.
- This plugin does **not** discover which app is installed on a user's device. Use the [arkpilot](https://github.com/taobaoaz/arkpilot) plugin's `harmony_*` tools for that.

## Pair with arkpilot

This plugin covers the **data layer** for AppGallery. The [arkpilot](https://github.com/taobaoaz/arkpilot) plugin covers the **build / run / device** layer. Install both:

```json
{
  "plugins": {
    "enabledPlugins": {
      "arkpilot@local": true,
      "arkgallery@local": true
    }
  }
}
```

When the user asks "build me an app like 微信, what package name should I use?", the model calls `appstore_search` here, then `harmony_create_app` over there.
