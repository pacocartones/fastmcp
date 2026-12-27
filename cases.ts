import type { Hono } from "hono";
import http from "node:http";

import { OAuthProxy } from "./src/auth/OAuthProxy.js";
import { FastMCP } from "./src/FastMCP.js";
import { getTestPort } from "./src/getTestPort.js";

const quiet = { debug() {}, error() {}, info() {}, log() {}, warn() {} };
const send = (port: number, path: string, method = "GET", body?: string) =>
  new Promise<string>((resolve) => {
    const req = http.request({ port, path, method, headers: body ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {}, timeout: 2000 }, (res) => {
      let t = "";
      res.on("data", (c) => (t += c));
      res.on("end", () => resolve(`${res.statusCode} ${JSON.stringify(t.slice(0, 60))}`));
      res.on("error", () => resolve("dropped"));
    });
    req.on("timeout", () => { resolve("NO ANSWER in 2 s"); req.destroy(); });
    req.on("error", () => resolve("connection error"));
    req.end(body);
  });

const setups: Record<string, [(app: Hono) => void, object?]> = {
  "no app routes": [() => {}],
  "notFound json 404": [(a) => a.notFound((c) => c.json({ e: 1 }, 404))],
  "notFound html 200": [(a) => a.notFound((c) => c.html("<app>"))],
  "notFound redirect": [(a) => a.notFound((c) => c.redirect("/docs"))],
  "notFound 410": [(a) => a.notFound((c) => c.text("gone", 410))],
  "notFound throws": [(a) => a.notFound(() => { throw new Error("x"); })],
  "notFound async, set twice": [(a) => { a.notFound((c) => c.text("one")); a.notFound(async (c) => c.text("two")); }],
  "notFound proxies the body": [(a) => a.notFound(async (c) => c.text(`proxied ${c.req.method} ${await c.req.text()}`))],
  "notFound 200 with health off": [(a) => a.notFound((c) => c.text("mine")), { health: { enabled: false } }],
  "notFound 200 with own /health route": [(a) => { a.get("/health", (c) => c.text("own")); a.notFound((c) => c.text("app")); }],
  "catch-all route 200": [(a) => a.all("*", (c) => c.text("all"))],
  "catch-all route 404": [(a) => a.all("*", (c) => c.text("all", 404))],
  "catch-all route calls c.notFound() that is 200": [(a) => { a.notFound((c) => c.text("app")); a.all("*", (c) => c.notFound()); }],
  "middleware 401 without next": [(a) => a.use("*", async (c) => c.text("no", 401))],
  "middleware 200 without next": [(a) => a.use("*", async (c) => c.text("static"))],
  "middleware replaces a 404 with 200": [(a) => a.use("*", async (c, n) => { await n(); if (c.res.status === 404) c.res = new Response("app"); })],
  "middleware replaces a 404 with another 404": [(a) => a.use("*", async (c, n) => { await n(); if (c.res.status === 404) c.res = new Response("mw", { status: 404 }); })],
  "middleware header and notFound 200": [(a) => { a.use("*", async (c, n) => { await n(); c.header("x-a", "1"); }); a.notFound((c) => c.text("app")); }],
  "middleware refuses after next()": [(a) => { a.use("*", async (c, n) => { await n(); c.res = new Response("no", { status: 401 }); }); a.notFound((c) => c.text("app")); }],
  "middleware throws after next()": [(a) => { a.use("*", async (_c, n) => { await n(); throw new Error("x"); }); a.notFound((c) => c.text("app")); }],
  "middleware rewrites the page (as compress does)": [(a) => { a.use("*", async (c, n) => { await n(); c.res = new Response(`${await c.res.text()}!`, c.res); }); a.notFound((c) => c.text("app")); }],
  "own /health and /ready routes that call next(), default notFound": [(a) => { for (const p of ["/health", "/ready"]) a.get(p, async (c, n) => { await n(); return c.text("own"); }); }],
  "own /health and /ready routes that call next(), notFound 200": [(a) => { for (const p of ["/health", "/ready"]) a.get(p, async (c, n) => { await n(); return c.text("own"); }); a.notFound((c) => c.text("app")); }],
  "route calls c.notFound() that is 410": [(a) => { a.get("/ready", (c) => c.notFound()); a.notFound((c) => c.text("gone", 410)); }],
  "notFound writes to the Node response": [(a) => a.notFound((c) => { (c.env as any).outgoing.end("written"); return c.body(null, 200); })],
  "notFound 200 stream fails before its first chunk": [(a) => a.notFound((c) => c.body(new ReadableStream({ pull(x) { x.error(new Error("x")); } })))],
  "sub-app with route()": [(a) => { a.route("/api", new (a.constructor as any)().get("/x", (c: any) => c.text("x"))); a.notFound((c) => c.text("app")); }],
};
for (const [name, [set, options]] of Object.entries(setups)) {
  for (const stateless of [false, true]) {
    if (stateless && name !== "notFound html 200") continue;
    const port = await getTestPort();
    const server = new FastMCP({ logger: quiet as any, name: "n", version: "1.0.0", oauth: { enabled: true, protectedResource: { authorizationServers: ["https://a.example.com"], resource: "https://example.com/mcp" } }, ...options } as any);
    set(server.getApp());
    await server.start({ transportType: "httpStream", httpStream: { port, stateless } } as any);
    for (const [path, method, body] of [["/health"], ["/health", "HEAD"], ["/ready"], ["/.well-known/oauth-protected-resource"], ["/other"], ["/other", "HEAD"], ["/health", "POST", "hi"], ["/other", "POST", "hi"], ["/health", "POST", ""], ["/api/x"], ["/mcp", "PUT"]] as [string, string?, string?][])
      console.log(`${name}${stateless ? ", stateless" : ""}: ${method ?? "GET"} ${path}\t${await send(port, path, method, body)}`);
    await server.stop();
  }
}
for (const [name, handler] of [["leaves the body", (c: any) => c.text("app")], ["reads the body", async (c: any) => c.text(`read ${await c.req.text()}`)], ["reads the body, 404", async (c: any) => c.text(`read ${await c.req.text()}`, 404)]] as const) {
  const port = await getTestPort();
  const proxy = new OAuthProxy({ baseUrl: "https://example.com", upstreamAuthorizationEndpoint: "https://a.example.com/a", upstreamClientId: "i", upstreamClientSecret: "s", upstreamTokenEndpoint: "https://a.example.com/t" });
  const server = new FastMCP({ logger: quiet as any, name: "n", version: "1.0.0", oauth: { enabled: true, authorizationServer: proxy.getAuthorizationServerMetadata(), proxy } } as any);
  server.getApp().notFound(handler as any);
  await server.start({ transportType: "httpStream", httpStream: { port } });
  for (const body of ["{}", ""]) console.log(`with an OAuth proxy, notFound ${name}: POST /oauth/register ${body || "empty"}\t${await send(port, "/oauth/register", "POST", body)}`);
  await server.stop();
}
process.exit(0);
