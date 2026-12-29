// Compresses text, code, and data on the way out, matching Render's edge.
import http from "node:http";
import zlib from "node:zlib";

const COMPRESSIBLE =
  /^(text\/|application\/(json|javascript|manifest)|image\/svg)/;

export async function startEdge(servicePort) {
  const kept = new Map();
  const server = http.createServer((req, res) => {
    const pass = { ...req.headers, "accept-encoding": "identity" };
    const up = http.request(
      {
        host: "127.0.0.1",
        port: servicePort,
        method: req.method,
        path: req.url,
        headers: pass,
      },
      (r) => {
        const zip =
          /gzip/.test(req.headers["accept-encoding"] ?? "") &&
          r.statusCode === 200 &&
          req.method === "GET" &&
          COMPRESSIBLE.test(r.headers["content-type"] ?? "");
        if (!zip) {
          res.writeHead(r.statusCode, r.headers);
          r.pipe(res);
          return;
        }
        const {
          "content-length": _cl,
          "transfer-encoding": _te,
          connection: _c,
          "keep-alive": _ka,
          etag,
          ...headers
        } = r.headers;
        if (etag) headers.etag = etag.startsWith("W/") ? etag : "W/" + etag;
        const send = (body) => {
          res.writeHead(200, {
            ...headers,
            "content-encoding": "gzip",
            vary: [headers.vary, "Accept-Encoding"].filter(Boolean).join(", "),
            "content-length": body.length,
          });
          res.end(body);
        };
        if (kept.has(req.url)) {
          r.resume();
          send(kept.get(req.url));
          return;
        }
        const parts = [];
        r.on("data", (part) => parts.push(part)).on("end", () => {
          const body = zlib.gzipSync(Buffer.concat(parts));
          if (/immutable/.test(headers["cache-control"] ?? "")) {
            kept.set(req.url, body);
          }
          send(body);
        });
      },
    );
    up.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.pipe(up);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  return {
    port,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
