// Local HTTP/2 HTTPS front so secure cookies and public origin match production.
import http from "node:http";
import http2 from "node:http2";

export async function startHttpsFront({ targetPort, key, cert }) {
  let currentTarget = targetPort;
  const sessions = new Set();

  const server = http2.createSecureServer(
    { key, cert, allowHTTP1: true },
    (req, res) => {
      const headers = Object.fromEntries(
        Object.entries(req.headers).filter(([name]) => !name.startsWith(":")),
      );
      headers.host = req.authority ?? req.headers.host;
      headers["x-forwarded-proto"] = "https";
      headers["x-forwarded-for"] = "127.0.0.1";
      const inner = http.request(
        {
          host: "127.0.0.1",
          port: currentTarget,
          method: req.method,
          path: req.url,
          headers,
        },
        (answer) => {
          const {
            connection: _c,
            "transfer-encoding": _t,
            "keep-alive": _k,
            ...rest
          } = answer.headers;
          res.writeHead(answer.statusCode, rest);
          answer.pipe(res);
        },
      );
      inner.on("error", () => res.destroy?.());
      req.pipe(inner);
    },
  );

  server.on("session", (session) => {
    sessions.add(session);
    session.on("close", () => sessions.delete(session));
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const { port } = server.address();
  return {
    port,
    setTarget(nextPort) {
      currentTarget = nextPort;
    },
    close: () =>
      new Promise((resolve) => {
        for (const session of sessions) session.destroy();
        server.close(() => resolve());
      }),
  };
}
