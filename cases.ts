import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { type } from "arktype";
import * as v from "valibot";
import { z } from "zod";
import { z as z3 } from "zod/v3";

import { EdgeFastMCP } from "./src/edge/index.js";
import { FastMCP, jsonSchemaAdapter } from "./src/FastMCP.js";
import { fromOpenAPI } from "./src/openapi/index.js";

const quiet = { debug() {}, error() {}, info() {}, log() {}, warn() {} };
const short = (x: unknown) =>
  (typeof x === "string" ? x : (JSON.stringify(x) ?? "undefined")).replace(/\s+/g, " ").slice(0, 210);
const out = (name: string, r: string) => console.log(`${name}\t${r}`);
const r = (s: string, f?: string) => new RegExp(s, f);

const talk = async (server: any, calls: [string, any][], show = true) => {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "c", version: "1" });
  await Promise.all([server.connect(b), client.connect(a)]);
  const res: string[] = [];
  try {
    const { tools } = await client.listTools();
    res.push(`list ok ${tools.length}`);
    if (show) res.push(short(tools[0].outputSchema?.properties ?? tools[0].outputSchema));
  } catch (e) { res.push(`LIST THROWS ${short((e as Error).message)}`); }
  for (const [name, args] of calls) {
    try {
      const x: any = await client.callTool({ name, arguments: args });
      res.push(x.isError ? `tool error: ${short(x.content[0].text).slice(0, 110)}` : `ok ${short(x.structuredContent ?? x.content)}`);
    } catch (e) { res.push(`THROWS ${short((e as Error).message).slice(0, 130)}`); }
  }
  await client.close();
  await server.stop();
  return res.join(" | ");
};

const node = async (name: string, schema: any, good: unknown, bad?: unknown, params?: any) => {
  const server = new FastMCP({ logger: quiet as any, name: "n", version: "1.0.0" });
  server.addTool({ name: "t", outputSchema: schema, parameters: z.object({ i: z.number() }), execute: async ({ i }: any) => (i ? bad : good) } as any);
  server.addTool({ name: "plain", execute: async () => "hi" } as any);
  out(name, await talk(server, [["t", { i: 0 }], ...(bad === undefined ? [] : [["t", { i: 1 }] as [string, any]]), ["plain", {}]]));
};
const t = String.raw`^\d{2}\:\d{2}$`;
const G = { v: "09:30" }, B = { v: "0930" };

await node("zod4 no regex", z.object({ v: z.string() }), G);
await node("zod4 valid regex", z.object({ v: z.string().regex(/^\d{2}:\d{2}$/) }), G, B);
await node("zod4 needed escapes", z.object({ v: z.string().regex(/^[\w.\-]+\/\u00e9$/) }), { v: "a-b/é" }, B);
await node("zod4 u flag", z.object({ v: z.string().regex(/^\p{L}+$/u) }), { v: "é" }, B);
await node("zod4 email, uuid, url, e164", z.object({ a: z.email(), b: z.uuid(), c: z.url(), d: z.e164() }), { a: "a@b.co", b: "123e4567-e89b-42d3-a456-426614174000", c: "https://a.co", d: "+34600000000" }, B);
await node("zod4 startsWith and endsWith", z.object({ v: z.string().startsWith("https://").endsWith("-x") }), { v: "https://a-x" }, B);
await node("zod4 colon", z.object({ v: z.string().regex(r(t)) }), G, B);
await node("zod4 phone hyphen", z.object({ v: z.string().regex(r(String.raw`^\d{3}\-\d{4}$`)) }), { v: "555-0100" }, B);
await node("zod4 hyphen in class", z.object({ v: z.string().regex(r(String.raw`^[a\-z\@]+$`)) }), { v: "a-@" }, { v: "b" });
await node("zod4 two regexes", z.object({ v: z.string().regex(r(t)).regex(r(String.raw`\:3`)) }), G, B);
await node("zod4 class range", z.object({ v: z.string().regex(/^[\w-:]+$/) }), G, { v: "a b" });
await node("zod4 i flag", z.object({ v: z.string().regex(r(String.raw`^a\:b$`, "i")) }), { v: "a:b" }, B);
await node("zod4 i flag upper case value", z.object({ v: z.string().regex(r(String.raw`^a\:b$`, "i")) }), { v: "A:B" }, B);
await node("zod4 lone bracket", z.object({ v: z.string().regex(r("^a]$")) }), { v: "a]" }, B);
await node("zod4 empty regex", z.object({ v: z.string().regex(r("")) }), G);
await node("zod4 nested, array, optional, union", z.object({ a: z.object({ v: z.string().regex(r(t)) }), b: z.array(z.string().regex(r(t))), c: z.string().regex(r(t)).optional(), d: z.union([z.string().regex(r(t)), z.number()]) }), { a: G, b: ["09:30"], d: 4 }, { a: B, b: [], d: 4 });
await node("zod4 record keys", z.record(z.string().regex(r(String.raw`^x\-`)), z.number()), { "x-a": 1 }, { y: 1 });
await node("zod4 looseRecord keys", (z as any).looseRecord ? z.object({ m: (z as any).looseRecord(z.string().regex(r(String.raw`^x\-`)), z.number()) }) : z.object({}), { m: { "x-a": 1 } }, { m: { "x-a": "no" } });
await node("zod4 field named pattern", z.object({ pattern: z.string(), patternProperties: z.string() }), { pattern: "\\:", patternProperties: "x" });
await node("zod4 default and enum hold patterns", z.object({ v: z.enum(["\\:", "b"]), w: z.object({ pattern: z.string() }).default({ pattern: "\\:" }) }), { v: "\\:", w: { pattern: "\\:" } });
await node("zod4 recursive", (() => { const n: any = z.object({ v: z.string().regex(r(t)), get next() { return n.optional(); } }); return n; })(), { v: "09:30", next: G }, { v: "09:30", next: B });
await node("zod3 regex", z3.object({ v: z3.string().regex(r(t)) }), G, B);
await node("zod3 startsWith https", z3.object({ v: z3.string().startsWith("https://") }), { v: "https://a" }, B);
await node("zod3 includes", z3.object({ v: z3.string().includes("user_") }), { v: "user_1" }, B);
await node("arktype regex", type({ v: r(t) }), G, B);
await node("valibot regex", v.object({ v: v.pipe(v.string(), v.regex(r(t))) }), G, B);
const adapter = (extra: object) => jsonSchemaAdapter({ type: "object", properties: { v: { type: "string", ...extra } } } as any);
await node("adapter valid", adapter({ pattern: "^\\d{2}:" }), G, B);
await node("adapter colon", adapter({ pattern: t }), G, B);
await node("adapter (?i)", adapter({ pattern: "(?i)^a" }), G, B);
await node("adapter examples hold patterns", adapter({ examples: [{ pattern: "\\:" }], default: { pattern: "\\:" } }), G);

const S = (x: object) => jsonSchemaAdapter({ $schema: "http://json-schema.org/draft-07/schema#", type: "object", ...x } as any);
await node("adapter patternProperties escaped", S({ patternProperties: { "^x\\-": { type: "number" } } }), { "x-a": 1 });
const zo = (alt: any) => z.object({ v: alt });
await node("zod4 oneOf-like union, one side has no Unicode form", zo(z.union([z.string().regex(/^[\w-:]+$/), z.uuid()])), { v: "123e4567-e89b-42d3-a456-426614174000" });
await node("zod4 discriminated union with a regex", z.object({ v: z.discriminatedUnion("k", [z.object({ k: z.literal("a"), t: z.string().regex(r(t)) }), z.object({ k: z.literal("b"), t: z.string().regex(/^[\w-:]+$/) })]) }), { v: { k: "b", t: "a" } }, { v: { k: "a", t: "z" } });
const std = (json: object) => ({ "~standard": { vendor: "x", version: 1, validate: (value: unknown) => ({ value }), jsonSchema: { input: () => json, output: () => json } } });
await node("not with a pattern that has no Unicode form", std({ type: "object", properties: { v: { not: { pattern: "^[\\w-:]+$" } } } }), { v: "a b" });
await node("oneOf with a pattern that has no Unicode form", std({ type: "object", properties: { v: { oneOf: [{ pattern: "^[\\w-:]+$", type: "string" }, { minLength: 1, type: "string" }] } } }), { v: "a b" });
await node("escaped comma in braces", std({ type: "object", properties: { v: { type: "string", pattern: "^a{1\\,2}$" } } }), { v: "a{1,2}" });
await node("escaped comma", z.object({ v: z.string().regex(r("^a\\,b$")) }), { v: "a,b" });
await node("zod4 valid regex with the i flag (another fault)", z.object({ v: z.string().regex(/^abc$/i) }), { v: "ABC" });

for (const [name, schema] of [["zod4", z.object({ v: z.string().regex(r(t)) })], ["zod3", z3.object({ v: z3.string().startsWith("https://") })], ["arktype", type({ v: r(t) })], ["valibot", v.object({ v: v.pipe(v.string(), v.regex(r(t))) })]] as const) {
  const s = new EdgeFastMCP({ logger: quiet as any, name: "e", version: "1.0.0" });
  s.addTool({ name: "t", description: "d", outputSchema: schema as any, execute: async () => (name === "zod3" ? { v: "https://a" } : G) as any });
  const post = async (method: string, params?: any) => ((await (await s.fetch(new Request("http://localhost/mcp", { method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify({ id: 1, jsonrpc: "2.0", method, params }) }))).json()) as any).result;
  const tools = (await post("tools/list")).tools;
  out(`edge ${name}`, `${short(tools[0].outputSchema?.properties)} | ${short((await post("tools/call", { name: "t", arguments: {} })).structuredContent)}`);
}

const api = async (name: string, schema: any, bodies: any[], response = schema) => {
  const spec: any = { openapi: "3.1.0", info: { title: "a", version: "1" }, servers: [{ url: "https://api.example.com" }], paths: { "/w": { post: { operationId: "w", requestBody: { required: true, content: { "application/json": { schema } } }, responses: { 200: { description: "OK", content: { "application/json": { schema: response } } } } } } } };
  let body: any;
  const server = await fromOpenAPI({ spec, fetch: (async (_: any, init: any) => { body = init.body; return new Response(body, { headers: { "content-type": "application/json" } }); }) as any });
  out(name, await talk(server, bodies.map((b) => ["w", b])));
};
const o = (x: object) => ({ type: "object", properties: { name: { type: "string" } }, ...x });
await api("openapi valid key", o({ patternProperties: { "^x-": { type: "integer" } }, additionalProperties: false }), [{ body: { "x-a": 1 } }, { body: { "x-a": "n" } }, { body: { z: 1 } }]);
await api("openapi escaped key", o({ patternProperties: { "^x\\-": { type: "integer" } } }), [{ body: { "x-a": 1 } }, { body: { "x-a": "n" } }]);
await api("openapi escaped key, closed", o({ patternProperties: { "^x\\-": { type: "integer" } }, additionalProperties: false }), [{ body: { "x-a": 1 } }, { body: { "x-a": "n" } }, { body: { z: 1 } }]);
await api("openapi (?i) key, closed", o({ patternProperties: { "(?i)^x-": { type: "integer" } }, additionalProperties: false }), [{ body: { "X-a": 1 } }, { body: { z: 1 } }]);
await api("openapi (?i) key beside a valid one", o({ patternProperties: { "(?i)^x-": { type: "integer" }, "^y-": { type: "integer" } }, additionalProperties: false }), [{ body: { "X-a": 1 } }, { body: { "y-a": "n" } }]);
await api("openapi (?i) key in a nested object", o({ properties: { m: o({ patternProperties: { "(?i)^x-": { type: "integer" } } }) } }), [{ m: { "X-a": 1 } }]);
await api("openapi two keys that become one", o({ patternProperties: { "^x\\:": { type: "integer" }, "^x:": { minimum: 5 } } }), [{ body: { "x:a": 9 } }, { body: { "x:a": 1 } }, { body: { "x:a": "n" } }]);
await api("openapi escaped pattern (as before)", o({ properties: { v: { type: "string", pattern: t } } }), [G, B]);
process.exit(0);
