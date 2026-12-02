import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { timingSafeEqual } from "node:crypto";
import { baremuxPath } from "@mercuryworkshop/bare-mux/node";
import { epoxyPath } from "@mercuryworkshop/epoxy-transport";
import { bootstrap } from "@mercuryworkshop/proxy-bootstrap";
import { server as wisp } from "@mercuryworkshop/wisp-js/server";
import { uvPath } from "@titaniumnetwork-dev/ultraviolet";

const root = fileURLToPath(new URL(".", import.meta.url));
const port = Number(process.env.PORT || 3030);
const host = process.env.HOST || "127.0.0.1";
const password = process.env.CHILLOS_PASSWORD || "";
const localHosts = new Set(["127.0.0.1", "::1", "localhost"]);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535.");
}
if (!localHosts.has(host) && !password) {
  throw new Error("Set CHILLOS_PASSWORD before binding ChillOS to a non-local host.");
}
const publicFiles = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/main.js", "main.js"],
  ["/style.css", "style.css"],
  ["/uv/uv.config.js", "uv.config.js"]
]);
const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm"
};
const vendorRoots = await Promise.all([
  ["/uv/", uvPath],
  ["/baremux/", baremuxPath],
  ["/epoxy/", epoxyPath]
].map(async ([prefix, rootPath]) => ({ prefix, root: await realpath(rootPath) })));

wisp.options.allow_private_ips = false;
wisp.options.allow_loopback_ips = false;
wisp.options.stream_limit_per_host = 16;
wisp.options.stream_limit_total = 128;

const { routeRequest, routeUpgrade } = await bootstrap({ transport: "libcurl" });

function isAuthorized(request) {
  if (!password) return true;
  const authorization = request.headers.authorization || "";
  const [scheme, encoded] = authorization.split(" ", 2);
  if (scheme !== "Basic" || !encoded) return false;
  const credentials = Buffer.from(encoded, "base64").toString("utf8");
  const separator = credentials.indexOf(":");
  if (separator < 0 || credentials.slice(0, separator) !== "chillos") return false;
  const submitted = Buffer.from(credentials.slice(separator + 1));
  const expected = Buffer.from(password);
  return submitted.length === expected.length && timingSafeEqual(submitted, expected);
}

function rejectUnauthorized(response) {
  response.writeHead(401, {
    "WWW-Authenticate": 'Basic realm="ChillOS", charset="UTF-8"',
    "Content-Type": "text/plain; charset=utf-8"
  });
  response.end("Authentication required");
}

function serveVendorAsset(pathname, request, response) {
  const vendor = vendorRoots.find(({ prefix }) => pathname.startsWith(prefix));
  if (!vendor) return false;
  let relativePath;
  try {
    relativePath = decodeURIComponent(pathname.slice(vendor.prefix.length));
  } catch {
    response.writeHead(400);
    response.end("Bad request");
    return true;
  }
  const candidate = resolve(vendor.root, relativePath);
  if (candidate !== vendor.root && !candidate.startsWith(`${vendor.root}${sep}`)) {
    response.writeHead(404);
    response.end("Not found");
    return true;
  }
  void (async () => {
    try {
      const filePath = await realpath(candidate);
      if (filePath !== vendor.root && !filePath.startsWith(`${vendor.root}${sep}`)) {
        response.writeHead(404);
        response.end("Not found");
        return;
      }
      const file = await stat(filePath);
      if (!file.isFile()) {
        response.writeHead(404);
        response.end("Not found");
        return;
      }
      response.writeHead(200, {
        "Content-Type": contentTypes[extname(filePath)] || "application/octet-stream",
        "Cache-Control": "no-cache"
      });
      if (request.method === "HEAD") {
        response.end();
        return;
      }
      createReadStream(filePath).on("error", error => {
        console.error(`Could not serve proxy asset ${pathname}:`, error);
        if (!response.headersSent) response.writeHead(500);
        response.end("Could not read the proxy asset");
      }).pipe(response);
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") {
        response.writeHead(404);
        response.end("Not found");
        return;
      }
      console.error(`Could not resolve proxy asset ${pathname}:`, error);
      response.writeHead(500);
      response.end("Could not serve the proxy asset");
    }
  })();
  return true;
}

const server = createServer((request, response) => {
  if (!isAuthorized(request)) {
    rejectUnauthorized(response);
    return;
  }
  if (request.url === "/sw.js" || request.url === "/bootstrap-init.js" || request.url === "/uv/sw.js" || request.url === "/uv/uv.config.js") {
    response.setHeader("Cache-Control", "no-store");
  }
  if (routeRequest(request, response)) return;
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, { Allow: "GET, HEAD" });
    response.end();
    return;
  }

  let pathname;
  try {
    pathname = new URL(request.url || "/", "http://localhost").pathname;
  } catch {
    response.writeHead(400);
    response.end("Bad request");
    return;
  }

  const filename = publicFiles.get(pathname);
  if (!filename) {
    if (serveVendorAsset(pathname, request, response)) return;
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found");
    return;
  }

  const filePath = join(root, filename);
  response.writeHead(200, {
    "Content-Type": contentTypes[extname(filePath)],
    "Cache-Control": "no-cache"
  });
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  createReadStream(filePath).on("error", error => {
    console.error(`Could not serve ${filename}:`, error);
    if (!response.headersSent) response.writeHead(500);
    response.end("Could not read the app file");
  }).pipe(response);
});

server.on("upgrade", (request, socket, head) => {
  if (!isAuthorized(request)) {
    socket.write("HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm=\"ChillOS\"\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  if (!routeUpgrade(request, socket, head)) socket.destroy();
});

server.listen(port, host, () => {
  console.log(`ChillOS is available at http://${host}:${port}`);
  console.log("The Scramjet Wisp transport blocks private and loopback destination IPs.");
});
