---
description: 查询华为应用市场应用元数据,或代理获取应用图标。
argument-hint: "[应用名、appId 或 AppGallery URL]"
skills: arkgallery
---

Use the `arkgallery` skill for this request:

$ARGUMENTS

Start by calling `appstore_search` (or `appstore_detail` if the user already gave an `appId` / `url`). If the user wants to display the icon, follow up with `appstore_icon` and decode the `bytesBase64` field to a `Uint8Array`.
