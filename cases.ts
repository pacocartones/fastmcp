import type { Hono } from "hono";
import { readFile } from "node:fs/promises";
import http from "node:http";

import { OAuthProxy } from "./src/auth/OAuthProxy.js";
import { FastMCP } from "./src/FastMCP.js";
import { getTestPort } from "./src/getTestPort.js";

const quiet = { debug() {}, error() {}, info() {}, log() {}, warn() {} };
const send = (port: number, path: string, method = "GET", body?: string) =>
  new Promise<string>((resolve) => {
    const req = http.request({ port, path, method, headers: body === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(body) }, timeout: 3000 }, (res) => {
      let t = "";
      res.on("data", (c) => (t += c));
      res.on("end", () => resolve(`${res.statusCode} ${JSON.stringify(t.slice(0, 50))}`));
      res.on("error", () => resolve("dropped"));
    });
    req.on("timeout", () => { resolve("NO ANSWER in 3 s"); req.destroy(); });
    req.on("error", () => resolve("connection error"));
    req.end(body);
  });
const file = async () => (await readFile("package.json", "utf8")).slice(0, 5).trim();
const setups: Record<string, (app: Hono) => void> = {
  "sync page": (a) => a.notFound((c) => c.html("app")),
  "async page, no wait": (a) => a.notFound(async (c) => c.html("app")),
  "page read from a file": (a) => a.notFound(async (c) => { await file(); return c.html("app"); }),
  "async page after a timer": (a) => a.notFound(async (c) => { await new Promise((r) => setTimeout(r, 20)); return c.html("app"); }),
  "sync page behind async middleware": (a) => { a.use("*", async (_c, n) => { await file(); await n(); }); a.notFound((c) => c.html("app")); },
  "no handler, async middleware": (a) => a.use("*", async (_c, n) => { await file(); await n(); }),
  "404 page read from a file": (a) => a.notFound(async (c) => { await file(); return c.html("app", 404); }),
  "middleware answers with c.notFound()": (a) => { a.use("*", async (c, n) => (c.req.header("x-none") ? n() : c.notFound())); a.notFound((c) => c.html("app")); },
};
for (const [name, set] of Object.entries(setups)) {
  const port = await getTestPort();
  const proxy = new OAuthProxy({ baseUrl: "https://example.com", upstreamAuthorizationEndpoint: "https://a.example.com/a", upstreamClientId: "i", upstreamClientSecret: "s", upstreamTokenEndpoint: "https://a.example.com/t" });
  const server = new FastMCP({ logger: quiet as any, name: "n", version: "1.0.0", oauth: { enabled: true, authorizationServer: proxy.getAuthorizationServerMetadata(), proxy } } as any);
  set(server.getApp());
  await server.start({ transportType: "httpStream", httpStream: { port } });
  for (const [path, method, body] of [["/health"], ["/health", "HEAD"], ["/health", "OPTIONS"], ["/ready"], ["/other"], ["/oauth/register", "POST", "{}"], ["/oauth/register", "POST", JSON.stringify({ a: "x".repeat(200000) })], ["/other", "POST", "hi"], ["/mcp"], ["/sse"]] as [string, string?, string?][])
    console.log(`${name}: ${method ?? "GET"} ${path}${body && body.length > 99 ? " (200 kB)" : ""}\t${await send(port, path, method, body)}`);
  await server.stop();
}
process.exit(0);
