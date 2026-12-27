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

const S = (x: object) => jsonSchemaAdapter({ $schema: "http://json-schema.org/draft-07/schema#", type: "object", ...x } as any);
const std = (json: object) => ({ "~standard": { vendor: "x", version: 1, validate: (value: unknown) => ({ value }), jsonSchema: { input: () => json, output: () => json } } });
await run("custom keyword with a valid pattern", z.object({ v: z.string().meta({ "x-ui": { pattern: "^a$" } }) }), { v: "a" });
await run("custom keyword with a pattern the u flag rejects", z.object({ v: z.string().meta({ "x-ui": { pattern: "(?i)a" }, "x-b": { pattern: "\\:" } }) }), { v: "a" });
await run("$ref into a custom keyword, escaped regex", std({ type: "object", properties: { v: { $ref: "#/components/schemas/T" } }, components: { schemas: { T: { type: "string", pattern: "^\\:$" } } } }), { v: ":" });
await run("$ref through a patternProperties key", std({ type: "object", patternProperties: { "^x\\-": { type: "number" } }, properties: { v: { $ref: "#/patternProperties/%5Ex%5C-" } } }), { v: 1 });
await run("definition named default", std({ type: "object", properties: { v: { $ref: "#/definitions/default" } }, definitions: { default: { type: "string", pattern: "^\\:$" } } }), { v: ":" });
await run("if with a regex that is left out", std({ type: "object", if: { properties: { a: { pattern: "^[\\w-:]+$" } } }, then: { required: ["b"] }, properties: { a: { type: "string" } } }), { a: "no match" });
await run("examples and const hold patterns", std({ type: "object", properties: { v: { examples: [{ pattern: "\\:" }], const: { pattern: "\\:" } } } }), { v: { pattern: "\\:" } });
for (const [k, wrap] of [["if and then", (p: any) => ({ if: p, then: p })], ["contains", (p: any) => ({ type: "array", contains: p })], ["dependencies", (p: any) => ({ dependencies: { a: { properties: { b: p } } } })], ["additionalItems", (p: any) => ({ type: "array", items: [{}], additionalItems: p })]] as [string, any][])
  await run(`escaped regex under ${k}`, std({ type: "object", properties: { v: wrap({ type: "string", pattern: "^\\:$" }) } }), {});
process.exit(0);
