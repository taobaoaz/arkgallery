// src/mcp/server.ts
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import {
  searchApp,
  listCategories,
  listByCategory,
  getDetail,
  appstoreIcon,
} from "../providers/appstore.js";

interface ToolDef {
  name: string;
  description: string;
  schema: z.ZodType<any>;
  handler: (a: any) => Promise<any> | any;
}

export const TOOLS: ToolDef[] = [
  {
    name: "appstore_search",
    description:
      "Search AppGallery apps by name. Returns matching apps with name, package, appId, icon URL, and detail URL. Core 'input name -> return name' use case.",
    schema: z.object({
      query: z.string(),
      limit: z.number().optional(),
      exact: z.boolean().optional(),
    }),
    handler: async (a) => searchApp(a),
  },
  {
    name: "appstore_categories",
    description: "List all AppGallery categories (15 common ones + web-template supplement). Read-only.",
    schema: z.object({}),
    handler: async () => listCategories(),
  },
  {
    name: "appstore_list_by_category",
    description: "Page through apps in a category (page default 1, pageSize default 20).",
    schema: z.object({
      category: z.string(),
      page: z.number().optional(),
      pageSize: z.number().optional(),
    }),
    handler: async (a) => listByCategory(a),
  },
  {
    name: "appstore_detail",
    description: "Fetch single app detail by appId or url (one required). Fills pkg/dev/category/icon URL fields.",
    schema: z.object({
      appId: z.string().optional(),
      url: z.string().optional(),
    }),
    handler: async (a) => getDetail(a),
  },
  {
    name: "appstore_icon",
    description:
      "Proxy an app's icon: pass appId or url; returns the icon as base64 PNG bytes. The plugin fetches the original Huawei CDN URL on demand, caches the bytes in a 1h/100-entry in-memory LRU, and does not write to disk. Use this to render the icon in a UI (decode base64 -> Uint8Array -> image.PixelMap on HarmonyOS / <img src=\"data:image/png;base64,...\"> on web).",
    schema: z.object({
      appId: z.string().optional(),
      url: z.string().optional(),
    }),
    handler: async (a) => appstoreIcon(a),
  },
];

// Minimal P0 JSON-Schema stub: return a permissive object schema.
function zodToJsonSchema(_schema: z.ZodType<any>): any {
  return { type: "object", additionalProperties: true };
}

function asyncWrap<T>(fn: (a: any) => Promise<T> | T, args: any): Promise<any> {
  return Promise.resolve()
    .then(() => fn(args))
    .catch((e) => ({ ok: false, output: `failed: ${(e as Error).message}` }));
}

const server = new Server(
  { name: "arkgallery", version: "0.1.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOLS.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: zodToJsonSchema(t.schema),
  })),
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const def = TOOLS.find((t) => t.name === req.params.name);
  if (!def) return { content: [{ type: "text", text: `unknown tool: ${req.params.name}` }] };
  const parsed = def.schema.parse(req.params.arguments || {});
  const result = await asyncWrap(def.handler, parsed);
  return { content: [{ type: "text", text: JSON.stringify(result) }] };
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (process.argv[1] && process.argv[1].replace(/\\/g, "/").endsWith("mcp/server.js")) {
  main().catch((e) => {
    console.error("arkgallery server fatal:", e);
    process.exit(1);
  });
}
