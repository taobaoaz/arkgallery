// src/providers/appstore.types.ts
//
// Pass-through types for the arkgallery plugin. The plugin does NOT cache
// or republish icons to disk; icon bytes are proxied on demand to the
// MCP client (base64) and held only in a short-lived in-memory LRU.

/** Single app metadata record. Same shape arkpilot v0.2.0 used. */
export interface AppInfo {
  name: string;
  pkg?: string;
  appId?: string;
  dev?: string;
  category?: string;
  icon?: string;   // URL string only; the actual bytes go through appstore_icon
  url: string;
}

/** A category in AppGallery. id is used for list_by_category. */
export interface Category {
  id: string;
  name: string;
}

/** Source-of-data marker. "proxy" = fresh fetch; "cache" = in-memory LRU hit. */
export type SourceKind = "online" | "cache" | "partial" | "proxy";

export interface SourceMeta {
  source: SourceKind;
  note?: string;
  fetchedAt: string;
}

export interface SearchInput {
  query: string;
  limit?: number;
  exact?: boolean;
}
export interface SearchResult extends SourceMeta {
  ok: boolean;
  apps: AppInfo[];
}

export interface CategoriesResult extends SourceMeta {
  ok: boolean;
  categories: Category[];
}

export interface ListByCategoryInput {
  category: string;
  page?: number;
  pageSize?: number;
}
export interface ListResult extends SourceMeta {
  ok: boolean;
  apps: AppInfo[];
  page: number;
  pageSize: number;
  totalPages?: number;
}

export interface DetailInput {
  appId?: string;
  url?: string;
}
export interface DetailResult extends SourceMeta {
  ok: boolean;
  app: AppInfo | null;
}

/** appstore_icon output. base64-encoded PNG bytes from the original CDN. */
export interface IconResult {
  ok: boolean;
  icon: IconData | null;
  source: SourceKind;
  note?: string;
  fetchedAt: string;
}

export interface IconData {
  sourceUrl: string;     // canonical Huawei CDN URL
  mime: "image/png" | string;
  bytesBase64: string;   // base64-encoded image bytes
  sizeBytes: number;
  width?: number;        // optional: parsed from PNG header
  height?: number;
}
