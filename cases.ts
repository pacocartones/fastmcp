import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { EdgeFastMCP } from "./src/edge/index.js";
import { FastMCP } from "./src/FastMCP.js";
import { jsonSchemaAdapter } from "./src/jsonSchemaAdapter.js";

const D4 = "http://json-schema.org/draft-04/schema#";
const D7 = "http://json-schema.org/draft-07/schema#";
const S = { type: "string" };
const U = "http://example.com/a.json";
const o = (x: object) => ({ $schema: D4, type: "object", ...x });
const quiet = { debug() {}, error() {}, info() {}, log() {}, warn() {} };
const short = (e: unknown) => String((e as Error).message ?? e).replace(/\s+/g, " ").slice(0, 110);

// One tool whose input and output schema are the same, echoing its arguments.
async function node(schemas: any[], calls: [number, object][], output = true) {
  const server = new FastMCP({ logger: quiet, name: "t", version: "1.0.0" });
  schemas.forEach((s, i) =>
    server.addTool({
      execute: async (a: any) => (output ? a : "done"),
      name: `t${i}`,
      ...(output ? { outputSchema: jsonSchemaAdapter(s) } : {}),
      parameters: jsonSchemaAdapter(s),
    } as any),
  );
  const [c, s] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "c", version: "1.0.0" });
  const out: string[] = [];
  try {
    await Promise.all([server.connect(s), client.connect(c)]);
    try {
      const { tools } = await client.listTools();
      out.push(`list ${tools.length}`);
    } catch (e) {
      out.push(`list THROWS ${short(e)}`);
    }
    for (const [i, args] of calls) {
      try {
        const r: any = await client.callTool({ arguments: args as any, name: `t${i}` });
        out.push(r.isError ? `refused: ${r.content[0].text.slice(0, 90)}` : "accepted");
      } catch (e) {
        out.push(`call THROWS ${short(e)}`);
      }
    }
  } finally {
    await client.close();
  }
  return out.join(" | ");
}

async function edge(schema: any, args: object) {
  const server = new EdgeFastMCP({ logger: quiet, name: "t", version: "1.0.0" } as any);
  server.addTool({ description: "d", execute: async () => "done", name: "t0", parameters: jsonSchemaAdapter(schema) } as any);
  const r = await server.fetch(
    new Request("http://x/mcp", {
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method: "tools/call", params: { arguments: args, name: "t0" } }),
      headers: { accept: "application/json, text/event-stream", "content-type": "application/json" },
      method: "POST",
    }),
  );
  return (await r.text()).replace(/\s+/g, " ").slice(0, 200);
}

const props = { properties: { a: S } };
const good = { a: "x" };
const bad = { a: 1 };
const cases: Record<string, [object, object, object]> = {
  "no id": [o(props), good, bad],
  "no id, boolean bound": [o({ properties: { a: { exclusiveMaximum: true, maximum: 5, type: "number" } } }), { a: 4 }, { a: 5 }],
  "a property named id": [o({ properties: { id: S }, required: ["id"] }), { id: "x" }, { id: 1 }],
  "dependencies on id": [o({ dependencies: { id: ["a"] }, properties: { a: S, id: S } }), { a: "y", id: "x" }, { id: "x" }],
  "id inside enum and default": [o({ properties: { a: { default: { id: "1" }, enum: [{ id: "1" }] } } }), { a: { id: "1" } }, { a: { $id: "1" } }],
  "id twice inside x-examples": [o({ ...props, "x-examples": { p: { id: "1" }, q: { id: "1", n: 2 } } }), good, bad],
  "root id": [o({ id: U, ...props }), good, bad],
  "root id ending in #": [o({ id: `${U}#`, ...props }), good, bad],
  "root id, one word": [o({ id: "person", ...props }), good, bad],
  "root id with spaces": [o({ id: "My schema", ...props }), good, bad],
  "root id, urn": [o({ id: "urn:x:a", ...props }), good, bad],
  "root id, empty": [o({ id: "", ...props }), good, bad],
  "root id and boolean bound": [o({ id: U, properties: { a: { exclusiveMaximum: true, maximum: 5, type: "number" } } }), { a: 4 }, { a: 5 }],
  "root id, local ref": [o({ definitions: { s: S }, id: U, properties: { a: { $ref: "#/definitions/s" } } }), good, bad],
  "root id, ref by full URL": [o({ definitions: { s: S }, id: U, properties: { a: { $ref: `${U}#/definitions/s` } } }), good, bad],
  "root id, recursive ref": [o({ id: U, properties: { a: S, kid: { $ref: "#" } } }), { kid: good }, { kid: bad }],
  "root id beside a root ref": [o({ $ref: "#/definitions/r", definitions: { r: { type: "object", ...props } }, id: U }), good, bad],
  "ids on every property": [o({ id: "http://jsonschema.net", properties: { a: { id: "http://jsonschema.net/a", ...S }, l: { id: "http://jsonschema.net/l", items: { id: "http://jsonschema.net/l/0", ...S }, type: "array" } } }), { a: "x", l: ["y"] }, { l: [1] }],
  "id of a definition, #name": [o({ definitions: { s: { id: "#s", ...S } }, properties: { a: { $ref: "#s" } } }), good, bad],
  "id of a definition, relative": [o({ definitions: { s: { id: "s.json", ...S } }, id: U, properties: { a: { $ref: "s.json" } } }), good, bad],
  "id beside a ref": [o({ definitions: { s: S }, properties: { a: { $ref: "#/definitions/s", id: "a" } } }), good, bad],
  "id in allOf, items, additionalProperties": [o({ additionalProperties: { id: "http://e.com/2", items: { id: "http://e.com/3", ...S }, type: ["string", "array"] }, allOf: [{ id: "http://e.com/1", ...props }] }), { a: "x", b: ["y"] }, { b: [1] }],
  "two properties with the same id": [o({ properties: { a: { id: "name", ...S }, b: { id: "name", type: "number" } } }), good, bad],
  "two properties with the same id and schema": [o({ properties: { a: { id: "name", ...S }, b: { id: "name", ...S } } }), good, bad],
  "root ref and root id, ref by full URL": [o({ $ref: "#/definitions/r", definitions: { r: { properties: { a: S, kid: { $ref: `${U}#/definitions/r` } }, type: "object" } }, id: U }), { kid: good }, { kid: bad }],
  "two unused definitions with the same id": [o({ definitions: { p: { id: "x", ...S }, q: { id: "x", type: "number" } }, ...props }), good, bad],
  "pointer into a definition that has an id": [o({ definitions: { g: { definitions: { x: { $ref: "#/definitions/y" } }, id: "http://example.com/g" }, y: S }, properties: { a: { $ref: "#/definitions/g/definitions/x" } } }), good, bad],
  "nested id above a local ref": [o({ definitions: { s: S }, properties: { o: { id: "http://example.com/o", properties: { a: { $ref: "#/definitions/s" } }, type: "object" } } }), { o: good }, { o: bad }],
  "id in a schema under an unknown keyword": [o({ properties: { a: { $ref: "#/x-types/s" } }, "x-types": { s: { id: "s", ...S } } }), good, bad],
  "id that is a number": [o({ id: 5, ...props }), good, bad],
  "draft-07 with $id": [o({ $id: U, $schema: D7, ...props }), good, bad],
  "draft-07 with id": [o({ $schema: D7, id: U, ...props }), good, bad],
};

for (const [name, [schema, g, b]] of Object.entries(cases)) {
  const before = JSON.stringify(schema);
  const r = await node([schema], [[0, g], [0, b]]);
  console.log(`${name}\t${r}${JSON.stringify(schema) === before ? "" : " MUTATED"}`);
}
const t = (type: string, id: string) => o({ id, properties: { a: { type } } });
console.log(`input schema only, root id\t${await node([t("string", U)], [[0, good], [0, bad]], false)}`);
console.log(`two tools, different ids\t${await node([t("string", U), t("number", "http://example.com/b.json")], [[0, good], [1, bad]])}`);
console.log(`two tools, same id, different schemas\t${await node([t("string", U), t("number", U)], [[0, good], [1, bad]])}`);
const d7 = (type: string) => ({ ...t(type, U), $id: U, $schema: D7, id: undefined });
console.log(`the same with draft-07 and $id\t${await node([JSON.parse(JSON.stringify(d7("string"))), JSON.parse(JSON.stringify(d7("number")))], [[0, good], [1, bad]])}`);
console.log(`a plain tool beside one with an id\t${await node([o(props), t("string", U)], [[0, good], [1, good]])}`);
console.log(`tool without id, then root id #\t${await node([o({ properties: { a: { type: "number" } } }), t("string", "#")], [[0, bad], [1, good]])}`);
console.log(`two tools, same id, used by a ref\t${await node([o({ definitions: { s: S }, id: U, properties: { a: { $ref: `${U}#/definitions/s` } } }), o({ definitions: { s: { type: "number" } }, id: U, properties: { a: { $ref: `${U}#/definitions/s` } } })], [[0, good], [1, bad]])}`);
console.log(`edge, root id, good\t${await edge(o({ id: U, ...props }), good)}`);
console.log(`edge, root id, bad\t${await edge(o({ id: U, ...props }), bad)}`);
process.exit(0);
