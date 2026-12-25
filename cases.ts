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
const person = (x: object = {}) => ({ definitions: { name: S }, properties: { n: { $ref: "#/definitions/name" } }, type: "object", ...x });
const P = "http://example.com/person.json";
const dup = { p: { id: "x", ...S }, q: { id: "x", type: "number" } };
const more: Record<string, [object, object, object]> = {
    "embedded document, own pointer, reached by pointer": [o({ definitions: { person: person({ id: P }) }, properties: { p: { $ref: "#/definitions/person" } } }), { p: { n: "x" } }, { p: { n: 1 } }],
  "the same, root has another definition of that name": [o({ definitions: { name: { type: "number" }, person: person({ id: P }) }, properties: { p: { $ref: "#/definitions/person" } } }), { p: { n: "x" } }, { p: { n: 1 } }],
  "the same in draft-07 with $id": [{ ...o({ definitions: { name: { type: "number" }, person: person({ $id: P }) }, properties: { p: { $ref: "#/definitions/person" } } }), $schema: D7 }, { p: { n: "x" } }, { p: { n: 1 } }],
  "the same without any id": [o({ definitions: { name: { type: "number" }, person: person() }, properties: { p: { $ref: "#/definitions/person" } } }), { p: { n: "x" } }, { p: { n: 1 } }],
  "embedded document, recursive pointer #": [o({ definitions: { person: { id: P, properties: { kid: { $ref: "#" }, n: S }, required: ["n"], type: "object" } }, properties: { p: { $ref: "#/definitions/person" } } }), { p: { kid: { n: "x" }, n: "y" } }, { p: { kid: {}, n: "y" } }],
  "embedded document, encoded pointer": [o({ definitions: { "L<s>": { type: "number" }, person: { definitions: { "L<s>": S }, id: P, properties: { n: { $ref: "#/definitions/L%3Cs%3E" } }, type: "object" } }, properties: { p: { $ref: "#/definitions/person" } } }), { p: { n: "x" } }, { p: { n: 1 } }],
  "unused definition with a malformed pointer": [o({ definitions: { x: { $ref: "#/definitions/100%" } }, ...props }), good, bad],
  "embedded document reached by its id": [o({ definitions: { name: { type: "number" }, person: person({ id: P }) }, properties: { p: { $ref: P } } }), { p: { n: "x" } }, { p: { n: 1 } }],
  "one id used, another above a pointer to the root": [o({ definitions: { k: { id: "#k", ...S }, s: S }, properties: { b: { $ref: "#k" }, o: { id: "http://example.com/o", properties: { a: { $ref: "#/definitions/s" } }, type: "object" } } }), { o: good }, { o: bad }],
  "used id, and a root id with spaces": [o({ definitions: { s: { id: "#s", ...S } }, id: "My schema", properties: { a: { $ref: "#s" } } }), good, bad],
  "used id, and two others that are the same": [o({ definitions: { s: { id: "#s", ...S } }, properties: { a: { $ref: "#s" }, b: { id: "x", ...S }, c: { id: "x", type: "number" } } }), good, bad],
  "unused definitions: same id, and an unresolved ref": [o({ definitions: { ...dup, r: { $ref: "other.json" } }, ...props }), good, bad],
  "unused definitions: same id, and x-examples with a $ref": [o({ definitions: dup, ...props, "x-examples": [{ $ref: "pet" }] }), good, bad],
  "unused definitions: other ids, and an unresolved ref": [o({ definitions: { p: { id: "x", ...S }, r: { $ref: "other.json" } }, ...props }), good, bad],
  "unused definition with an id that has spaces, and an unresolved ref": [o({ definitions: { p: { id: "My x", ...S }, r: { $ref: "other.json" } }, ...props }), good, bad],
  "ref to a document that is not there, root id": [o({ id: U, properties: { a: { $ref: "http://json-schema.org/draft-04/schema#/properties/title" } } }), good, bad],
  "ref by name without a root id, relative": [o({ definitions: { s: { id: "s.json", ...S } }, properties: { a: { $ref: "s.json" } } }), good, bad],
  "id without $schema": [{ id: U, type: "object", ...props }, good, bad],
};

const cases: Record<string, [object, object, object]> = {
  ...more,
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
const nested = (id: string, type: string, where = "definitions") => o({ [where]: { s: { id, type } }, properties: { ...(where === "properties" ? { s: { id, type } } : {}), a: { $ref: id } } });
const two = (n: string, x: any, y: any, c: [number, object][]) => node([x, y], c).then((r) => console.log(`${n}\t${r}`));
await two("two tools share a used definition id, same schema", nested("s.json", "string"), nested("s.json", "string"), [[0, good], [1, good], [1, bad]]);
await two("two tools share a used definition id, other schema", nested("s.json", "string"), nested("s.json", "number"), [[0, good], [1, bad], [1, good]]);
await two("two tools share a used definition id, other place", nested("s.json", "string"), nested("s.json", "string", "properties"), [[0, good], [1, good], [1, bad]]);
await two("the same with full URLs and two root ids", { ...nested(P, "string"), id: "http://example.com/1" }, { ...nested(P, "number"), id: "http://example.com/2" }, [[0, good], [1, bad], [1, good]]);
await two("two tools share a #name", nested("#s", "string"), nested("#s", "number"), [[0, good], [1, bad], [1, good]]);
await two("a tool without an id, then root id # and a used id", o({ properties: { a: { type: "number" } } }), { ...nested("#s", "string"), id: "#" }, [[0, bad], [1, good]]);
await two("a used definition id is the root id of a later tool", nested(P, "string"), { ...nested("#s", "number"), id: P }, [[0, good], [1, bad]]);
await two("a used definition id is the root id of an earlier tool", { ...nested("#s", "number"), id: P }, nested(P, "string"), [[0, bad], [1, good]]);
// The client lists the tools twice.
for (const [n, sch] of Object.entries({ "listed twice, used root id": o({ definitions: { s: S }, id: U, properties: { a: { $ref: `${U}#/definitions/s` } } }), "listed twice, used definition id": nested(P, "string") })) {
  const server = new FastMCP({ logger: quiet, name: "t", version: "1.0.0" });
  server.addTool({ execute: async (a: any) => a, name: "t0", outputSchema: jsonSchemaAdapter(sch as any), parameters: jsonSchemaAdapter(sch as any) } as any);
  const [c, s] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "c", version: "1.0.0" });
  await Promise.all([server.connect(s), client.connect(c)]);
  try {
    await client.listTools();
    await client.listTools();
    const r: any = await client.callTool({ arguments: good, name: "t0" });
    console.log(`${n}\t${r.isError ? "refused" : "accepted"}`);
  } catch (e) {
    console.log(`${n}\tTHROWS ${short(e)}`);
  }
  await client.close();
}
// review-131: pointers that cannot be decoded, and names that every object inherits.
const N = { type: "number" };
const at = (id: string, ref: string, x: object = {}) => ({ id, properties: { n: { $ref: ref } }, type: "object", ...x });
const inP = { p: { n: "x" } };
const notInP = { p: { n: 1 } };
const toP = { p: { $ref: "#/definitions/person" } };
const pc: Record<string, [object, object, object]> = {
  "R1 unused definition with an id and a malformed pointer": [o({ definitions: { r: at("r.json", "#/definitions/100%") }, ...props }), good, bad],
  "R2 the same, not UTF-8": [o({ definitions: { r: at("r.json", "#/definitions/%FF") }, ...props }), good, bad],
  "R3 x-examples data with an id and a malformed pointer": [o({ ...props, "x-examples": { a: { b: { $ref: "#/50%" }, id: "x" } } }), good, bad],
  "R4 malformed pointer in an unused definition, root id": [o({ definitions: { r: { $ref: "#/definitions/100%" } }, id: U, ...props }), good, bad],
  "R5 used malformed pointer below an id": [o({ definitions: { "100%": S, person: at(P, "#/definitions/100%") }, properties: toP }), inP, notInP],
  "R6 used malformed pointer, no id": [o({ definitions: { "100%": S }, properties: { a: { $ref: "#/definitions/100%" } } }), good, bad],
  "R7 well-encoded pointer to 100% below an id": [o({ definitions: { "100%": N, person: at(P, "#/definitions/100%25", { definitions: { "100%": S } }) }, properties: toP }), inP, notInP],
  "R8 malformed pointer beside a used id": [o({ definitions: { r: at("r.json", "#/definitions/100%"), s: { id: "#s", ...S } }, properties: { a: { $ref: "#s" } } }), good, bad],
  "R9 constructor of the root, below an id with definitions": [o({ definitions: { constructor: S, person: at(P, "#/definitions/constructor", { definitions: { name: S } }) }, properties: toP }), inP, notInP],
  "R10 toString of the root, below an id with definitions": [o({ definitions: { person: at(P, "#/definitions/toString", { definitions: { name: S } }), toString: S }, properties: toP }), inP, notInP],
  "R11 constructor of the root, below an id without definitions": [o({ definitions: { constructor: S, person: at(P, "#/definitions/constructor") }, properties: toP }), inP, notInP],
  "R12 own constructor below an id": [o({ definitions: { constructor: N, person: at(P, "#/definitions/constructor", { definitions: { constructor: S } }) }, properties: toP }), inP, notInP],
  "R13 unused definitions: same id, and an unresolved toString": [o({ definitions: { ...dup, r: at("r.json", "#/definitions/toString", { definitions: { name: S } }) }, ...props }), good, bad],
  "R14 unused definitions: same id, and an unresolved pointer": [o({ definitions: { ...dup, r: at("r.json", "#/definitions/none", { definitions: { name: S } }) }, ...props }), good, bad],
  "R15 constructor of the root, no id": [o({ definitions: { constructor: S, person: { ...at(P, "#/definitions/constructor", { definitions: { name: S } }), id: undefined } }, properties: toP }), inP, notInP],
  "R17 encoded slash in a name that both have": [o({ definitions: { "a/b": N, person: at(P, "#/definitions/a%2Fb", { definitions: { "a/b": S } }) }, properties: toP }), inP, notInP],
  "R16 pointer through a null and a string, below an id": [o({ definitions: { r: at("r.json", "#/default/a/b", { default: null }), s: at("s.json", "#/title/a/b", { title: "t" }) }, ...props }), good, bad],
};
for (const [name, [schema, g, b]] of Object.entries(pc)) {
  const plain = JSON.parse(JSON.stringify(schema));
  const r = await node([plain], [[0, g], [0, b]]).catch((e) => `jsonSchemaAdapter THROWS ${e?.name}: ${short(e)}`);
  console.log(`${name}\t${r}`);
}
process.exit(0);
