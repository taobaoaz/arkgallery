// src/lib/http.ts
import { Buffer } from "node:buffer";

export interface HttpJsonResult<T = any> {
  ok: boolean;
  status: number;
  json?: T;
  error?: string;
}

export interface HttpTextResult {
  ok: boolean;
  status: number;
  text?: string;
  error?: string;
}

export interface HttpBinaryResult {
  ok: boolean;
  status: number;
  bytes?: Uint8Array;
  mime?: string;
  error?: string;
}

export interface HttpOptions {
  timeout?: number;            // default 15000 ms
  headers?: Record<string, string>;
}

const DEFAULT_UA = "ZCode-arkgallery-plugin/0.1.0";

export async function httpJson(url: string, opts: HttpOptions = {}): Promise<HttpJsonResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout ?? 15000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": DEFAULT_UA, ...opts.headers },
    });
    if (!res.ok) return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    const json = await res.json();
    return { ok: true, status: res.status, json };
  } catch (err) {
    return { ok: false, status: 0, error: (err as Error).message };
  } finally {
    clearTimeout(timer);
  }
}

export async function httpText(url: string, opts: HttpOptions = {}): Promise<HttpTextResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout ?? 15000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": DEFAULT_UA, ...opts.headers },
    });
    if (!res.ok) return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    const text = await res.text();
    return { ok: true, status: res.status, text };
  } catch (err) {
    return { ok: false, status: 0, error: (err as Error).message };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch a binary resource (e.g. an app icon PNG) and return its bytes.
 * The default User-Agent is the same as httpJson; Huawei's CDN tolerates
 * ordinary UAs, so we just stay polite.
 */
export async function httpBinary(url: string, opts: HttpOptions = {}): Promise<HttpBinaryResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout ?? 15000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        "User-Agent": DEFAULT_UA,
        Accept: "image/png,image/jpeg,image/webp,image/*",
        ...opts.headers,
      },
    });
    if (!res.ok) return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    const ab = await res.arrayBuffer();
    const bytes = new Uint8Array(ab);
    const mime = res.headers.get("content-type") ?? undefined;
    return { ok: true, status: res.status, bytes, mime: mime?.split(";")[0] };
  } catch (err) {
    return { ok: false, status: 0, error: (err as Error).message };
  } finally {
    clearTimeout(timer);
  }
}

// Re-export Buffer for callers that want to use it directly with httpBinary.
export { Buffer };
