import Ajv04 from "ajv-draft-04";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
const f = (m) => m.default ?? m;
const SUB = new Set(["additionalItems","additionalProperties","allOf","anyOf","contains","else","if","items","not","oneOf","propertyNames","then"]);
const MAP = new Set(["$defs","definitions","dependencies","patternProperties","properties"]);
const DATA = new Set(["const","default","enum","example","examples"]);
const walk = (v, mode, fn, root = true) => {
  if (Array.isArray(v)) return v.map((x) => walk(x, mode, fn, false));
  if (!v || typeof v !== "object") return v;
  const o = Object.fromEntries(Object.entries(v).map(([k, c]) => [k,
    mode === "map" ? walk(c, "schema", fn, false)
    : DATA.has(k) ? c
    : walk(c, MAP.has(k) ? "map" : mode === "schema" && SUB.has(k) ? "schema" : "other", fn, false)]));
  return mode === "schema" ? fn(o, root) : o;
};
const ren = (o) => { if (typeof o.id !== "string") return o; const { id, ...r } = o; return { $id: id, ...r }; };
const drop = (o) => { const { id, ...r } = o; return r; };
const renRef = (o, root) => (!root && typeof o.$ref === "string" ? drop(o) : ren(o));
const D7 = "http://json-schema.org/draft-07/schema#";
const V = { base: (s) => s, rename: (s) => walk(s, "schema", ren), renameRef: (s) => walk(s, "schema", renRef), drop: (s) => walk(s, "schema", drop) };
const D = "http://json-schema.org/draft-04/schema#";
const S = { type: "string" };
const cases = {
  "no id": [{ type: "object", properties: { a: S } }, { a: "x" }, { a: 1 }],
  "root id, URL": [{ id: "http://example.com/a.json", type: "object", properties: { a: S } }, { a: "x" }, { a: 1 }],
  "root id with #": [{ id: "http://example.com/a.json#", type: "object", properties: { a: S } }, { a: "x" }, { a: 1 }],
  "root id, local $ref": [{ id: "http://example.com/a.json", type: "object", definitions: { s: S }, properties: { a: { $ref: "#/definitions/s" } } }, { a: "x" }, { a: 1 }],
  "root id, full $ref": [{ id: "http://example.com/a.json", type: "object", definitions: { s: S }, properties: { a: { $ref: "http://example.com/a.json#/definitions/s" } } }, { a: "x" }, { a: 1 }],
  "root id, recursive #": [{ id: "http://example.com/a.json", type: "object", properties: { a: S, kid: { $ref: "#" } } }, { kid: { a: "x" } }, { kid: { a: 1 } }],
  "root id, one word": [{ id: "person", type: "object", properties: { a: S } }, { a: "x" }, { a: 1 }],
  "root id with a space": [{ id: "My schema", type: "object", properties: { a: S } }, { a: "x" }, { a: 1 }],
  "root id urn": [{ id: "urn:x:a", type: "object", properties: { a: S } }, { a: "x" }, { a: 1 }],
  "root id empty": [{ id: "", type: "object", properties: { a: S } }, { a: "x" }, { a: 1 }],
  "root id /": [{ id: "/", type: "object", properties: { a: { id: "a", ...S }, b: { id: "b", ...S } } }, { a: "x" }, { a: 1 }],
  "nested absolute ids": [{ id: "http://jsonschema.net", type: "object", properties: { a: { id: "http://jsonschema.net/a", type: "object", properties: { c: { id: "http://jsonschema.net/a/c", ...S } } } } }, { a: { c: "x" } }, { a: { c: 1 } }],
  "nested /properties/ ids": [{ type: "object", properties: { a: { id: "/properties/a", ...S }, l: { id: "/properties/l", type: "array", items: { id: "/properties/l/items", ...S } } } }, { a: "x", l: ["y"] }, { a: 1 }],
  "nested id twice, same name": [{ type: "object", properties: { a: { id: "name", ...S }, b: { id: "name", type: "number" } } }, { a: "x" }, { a: 1 }],
  "anchor id #foo": [{ type: "object", definitions: { s: { id: "#foo", ...S } }, properties: { a: { $ref: "#foo" } } }, { a: "x" }, { a: 1 }],
  "root id and anchor": [{ id: "http://example.com/a.json", type: "object", definitions: { s: { id: "#foo", ...S } }, properties: { a: { $ref: "#foo" } } }, { a: "x" }, { a: 1 }],
  "ref to a nested id": [{ id: "http://example.com/root.json", type: "object", definitions: { s: { id: "s.json", ...S } }, properties: { a: { $ref: "s.json" } } }, { a: "x" }, { a: 1 }],
  "id beside $ref": [{ type: "object", definitions: { s: S }, properties: { a: { id: "http://example.com/x", $ref: "#/definitions/s" } } }, { a: "x" }, { a: 1 }],
  "word id beside $ref": [{ id: "http://example.com/root.json", type: "object", definitions: { s: S }, properties: { a: { id: "a", $ref: "#/definitions/s" } } }, { a: "x" }, { a: 1 }],
  "nested id over a local $ref": [{ type: "object", definitions: { s: S }, properties: { o: { id: "http://example.com/o", type: "object", properties: { a: { $ref: "#/definitions/s" } } } } }, { o: { a: "x" } }, { o: { a: 1 } }],
  "definition id, local $ref": [{ type: "object", definitions: { s: { id: "s", ...S } }, properties: { a: { $ref: "#/definitions/s" } } }, { a: "x" }, { a: 1 }],
  "property named id": [{ type: "object", properties: { id: S }, required: ["id"] }, { id: "x" }, { id: 1 }],
  "property named id + root id": [{ id: "http://example.com/a.json", type: "object", properties: { id: S }, required: ["id"] }, { id: "x" }, { id: 1 }],
  "dependencies on id": [{ type: "object", properties: { a: S, id: S }, dependencies: { id: ["a"] } }, { id: "x", a: "y" }, { id: "x" }],
  "id in enum/default": [{ type: "object", properties: { a: { enum: [{ id: "1" }], default: { id: "1" } } } }, { a: { id: "1" } }, { a: { $id: "1" } }],
  "id in x- metadata, twice": [{ type: "object", "x-e": { p: { id: "1" }, q: { id: "1", n: 2 } }, properties: { a: S } }, { a: "x" }, { a: 1 }],
  "id in allOf/items/addl": [{ type: "object", allOf: [{ id: "http://e.com/1", properties: { a: S } }], additionalProperties: { id: "http://e.com/2", type: ["string", "array"], items: { id: "http://e.com/3", ...S } } }, { a: "x", b: ["y"] }, { b: [1] }],
  "id is a number": [{ id: 5, type: "object", properties: { a: S } }, { a: "x" }, { a: 1 }],
};
const run = (mk, good, bad) => { try { const v = mk(); return v(good) && !v(bad) ? "ok" : `WRONG good=${v(good)} bad=${v(bad)}`; } catch (e) { return "THROWS " + e.message.slice(0, 80); } };
const srv = (s) => () => { const a = new (f(Ajv))({ allErrors: true, strict: false }); f(addFormats)(a); return a.compile({ ...s, $schema: D7 }); };
const cli = (s) => () => { const v = new AjvJsonSchemaValidator().getValidator({ ...s, $schema: D7 }); return (x) => v(x).valid; };
for (const [name, [s, g, b]] of Object.entries(cases)) {
  const row = [`draft04=${run(() => { const a = new (f(Ajv04))({ strict: false, allErrors: true, logger: false }); f(addFormats)(a); return a.compile({ $schema: D, ...s }); }, g, b)}`];
  for (const [k, t] of Object.entries(V)) row.push(`${k}: server=${run(srv(t(s)), g, b)} client=${run(cli(t(s)), g, b)}`);
  console.log("## " + name + "\n   " + row.join("\n   "));
}
console.log("\n#### two output schemas in one SDK client");
const two = {
  "same root id": [{ id: "http://e.com/r", type: "object", properties: { a: S } }, { id: "http://e.com/r", type: "object", properties: { a: { type: "number" } } }],
  "same nested id": [{ type: "object", properties: { a: { id: "http://e.com/n", ...S } } }, { type: "object", properties: { a: { id: "http://e.com/n", type: "number" } } }],
  "same nested relative id": [{ type: "object", properties: { a: { id: "/properties/a", ...S } } }, { type: "object", properties: { a: { id: "/properties/a", type: "number" } } }],
};
for (const [n, [x, y]] of Object.entries(two)) for (const [k, t] of Object.entries(V)) {
  let r; try { const c = new AjvJsonSchemaValidator(); const p = c.getValidator(t(x)), q = c.getValidator(t(y)); r = `1:${p({ a: "s" }).valid} 2:${q({ a: 1 }).valid}`; } catch (e) { r = "THROWS " + e.message.slice(0, 80); }
  console.log(n, "|", k, "|", r);
}
