import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import { z as z3 } from "zod/v3";

import { FastMCP, jsonSchemaAdapter } from "./src/FastMCP.js";

const quiet = { debug() {}, error() {}, info() {}, log() {}, warn() {} };
const r = (s: string, f?: string) => new RegExp(s, f);
const one = (x: unknown) => (JSON.stringify(x) ?? "undefined").replace(/\s+/g, " ").slice(0, 230);

const run = async (name: string, schema: any, good: unknown, bad?: unknown, input?: any) => {
  const server = new FastMCP({ logger: quiet as any, name: "n", version: "1.0.0" });
  server.addTool({ name: "t", outputSchema: schema, parameters: input ?? z.object({ i: z.number() }), execute: async (a: any) => (a.i ? bad : good) } as any);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "c", version: "1" });
  await Promise.all([server.connect(b), client.connect(a)]);
  const res: string[] = [];
  try {
    const { tools } = await client.listTools();
    res.push(`list ok ${one(tools[0].outputSchema?.properties)}${input ? ` input ${one(tools[0].inputSchema.properties)}` : ""}`);
  } catch (e) { res.push(`LIST THROWS ${one((e as Error).message)}`); }
  for (const i of bad === undefined ? [0] : [0, 1]) {
    try {
      const x: any = await client.callTool({ name: "t", arguments: { i, ...(input ? { v: "a-b" } : {}) } });
      res.push(x.isError ? "tool error" : `ok ${one(x.structuredContent)}`);
    } catch (e) { res.push(`THROWS ${one((e as Error).message)}`); }
  }
  await client.close();
  await server.stop();
  console.log(`${name}\t${res.join(" | ").replace(/\t/g, " ")}`);
};
const o4 = (v: any) => z.object({ v });
const o3 = (v: any) => z3.object({ v });
const re = (name: string, s: string, good: string, bad: string, f?: string) => run(`zod4 ${name}`, o4(z.string().regex(r(s, f))), { v: good }, { v: bad });

// What works today must stay the same.
const u = "123e4567-e89b-42d3-a456-426614174000";
const f4: [string, any, string][] = [["iso datetime", z.iso.datetime(), "2026-12-27T00:00:00Z"], ["iso date", z.iso.date(), "2026-12-27"], ["iso time", z.iso.time(), "10:00:00"], ["ipv4", z.ipv4(), "1.2.3.4"], ["ipv6", z.ipv6(), "::1"], ["cidrv4", z.cidrv4(), "1.2.3.0/24"], ["base64", z.base64(), "YQ=="], ["base64url", z.base64url(), "YQ"], ["emoji", z.emoji(), "\u{1F389}"], ["cuid2", z.cuid2(), "tz4a98xxat96iws9zmbrgj3a"], ["ulid", z.ulid(), "01ARZ3NDEKTSV4RRFFQ69G5FAV"], ["nanoid", z.nanoid(), "V1StGXR8_Z5jdHi6B-myT"], ["template literal", z.templateLiteral(["a-", z.number(), ":", z.string()]), "a-1:b"], ["includes punctuation", z.string().includes("a-b:c"), "a-b:c"]];
for (const [n, s, g] of f4) await run(`zod4 ${n}`, o4(s), { v: g });
const f3: [string, any, string][] = [["email", z3.string().email(), "a@b.co"], ["url", z3.string().url(), "https://a.co"], ["uuid", z3.string().uuid(), u], ["emoji", z3.string().emoji(), "\u{1F389}"], ["cuid", z3.string().cuid(), "cjld2cjxh0000qzrmn831i7rn"], ["ulid", z3.string().ulid(), "01ARZ3NDEKTSV4RRFFQ69G5FAV"], ["nanoid", z3.string().nanoid(), "V1StGXR8_Z5jdHi6B-myT"], ["base64url", z3.string().base64url(), "YQ"], ["ip", z3.string().ip(), "1.2.3.4"], ["datetime", z3.string().datetime(), "2026-12-27T00:00:00Z"], ["startsWith letters", z3.string().startsWith("abc"), "abcd"]];
for (const [n, s, g] of f3) await run(`zod3 ${n}`, o3(s), { v: g });

// Zod 3 helpers with other characters.
for (const s of ["user_", "a b", "\u00e9", "\u{1F389}", "a.b*c", "[x]", "{1,2}", "a\nb", "\\d", "-", "/", "$1", "^", "%#&~!=;<>'\"`"])
  await run(`zod3 startsWith ${JSON.stringify(s)}`, o3(z3.string().startsWith(s)), { v: `${s}z` }, { v: "zz" });

// Regexes people write.
await re("common e-mail regex", String.raw`^[\w-\.]+@([\w-]+\.)+[\w-]{2,4}$`, "a.b@c.co", "x");
await re("hyphen, dot and at in a class", String.raw`^[\w\-\.\@]+$`, "a-b.c@d", "a b");
await re("quotes and spaces", String.raw`^\"\ \'$`, "\" '", "x");
await re("escaped hyphen beside a range", String.raw`^[a-c\-\_x-z]+$`, "a-_y", "m");
await re("escaped bracket in a class", String.raw`^[\[\:\]]+$`, "[:]", "x");
await re("colon in a lookahead", String.raw`^(?=.*\:)[a-z:]+$`, "a:b", "ab");
await re("colon in a lookbehind", String.raw`(?<=\:)b$`, "a:b", "ab");
await re("named group", String.raw`^(?<h>\d+)\:\k<h>$`, "12:12", "12:13");
await re("lone brace", "^a{$", "a{", "b");
await re("dotAll flag", String.raw`^a.b\:$`, "a\nb:", "x", "s");
await re("v flag", String.raw`^[\p{L}--[a-z]]+$`, "\u00c9", "a", "v");
await re("alternation with an empty side", String.raw`^(?:\:|)$`, "", "x");
await re("escaped braces", String.raw`^\{\:\}{1,2}$`, "{:}", "x");

// Where the schema is, other than a plain property.
await run("propertyNames, no Unicode form", z.object({ m: z.record(z.string().regex(/^[\w-:]+$/), z.number()) }), { m: { "a:b": 1 } }, { m: { "a b": 1 } });
await run("tuple with rest", z.object({ v: z.tuple([z.string().regex(r("^\\:$"))]).rest(z.string().regex(r("^\\-$"))) }), { v: [":", "-"] }, { v: [":", ":"] });
await run("intersection", z.object({ v: z.intersection(z.object({ a: z.string().regex(r("^\\:$")) }), z.object({ b: z.string() })) }), { v: { a: ":", b: "x" } }, { v: { a: "x", b: "x" } });
await run("shared schema with an id", (() => { const s = z.string().regex(r("^\\:$")).meta({ id: "Colon" }); return z.object({ a: s, b: s }); })(), { a: ":", b: ":" }, { a: ":", b: "x" });
await run("zod3 same schema twice", (() => { const s = z3.object({ t: z3.string().regex(r("^\\:$")) }); return z3.object({ a: s, b: s }); })(), { a: { t: ":" }, b: { t: ":" } }, { a: { t: ":" }, b: { t: "x" } });
await run("root union", z.union([z.object({ a: z.string().regex(r("^\\:$")) }), z.object({ b: z.number() })]), { b: 1 }, { a: "x" });
await run("description and title hold a backslash", z.object({ v: z.string().describe("use \\: here").meta({ title: "\\:" }) }), { v: "a" });
await run("adapter: boolean schema, dependencies as a list", jsonSchemaAdapter({ $schema: "http://json-schema.org/draft-07/schema#", type: "object", properties: { v: true, w: { type: "string" } }, dependencies: { v: ["w"] }, additionalProperties: false } as any), { v: 1, w: "a" });
await run("the same regex in the input", o4(z.string()), { v: "a" }, undefined, z.object({ i: z.number(), v: z.string().regex(r("^a\\-b$")) }));
process.exit(0);
