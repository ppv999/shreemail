import { remote } from "./mcp/http";
import express, { type Express } from "express";
import { clerkMiddleware } from "@clerk/express";
import pinoHttp from "pino-http";
import { origin } from "./mcp/oauth";
import router from "./routes";
import { arrival } from "./routes/gmail";
import { files, headers, pages } from "./site";
import { logger } from "./lib/logger";
import { proxies } from "./lib/proxies";

const app: Express = express();
app.disable("x-powered-by");
app.set("trust proxy", proxies);
app.use(headers, files);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(express.json({ limit: "192kb" }));
app.use(remote, arrival);
// Pages carry no session, so only the API pays for checking one.
app.use(
  "/api",
  clerkMiddleware(origin ? { authorizedParties: [origin] } : {}),
  router,
);
app.use(pages);
const onError: express.ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const status = [400, 412, 413, 416].includes(err?.status) ? err.status : 500;
  // Files are answered before the request gets its own log.
  (req.log ?? logger).error({ status }, "Request failed");
  // A file may be kept for a year. An error in its place must not be.
  res
    .set("Cache-Control", "no-store")
    .status(status)
    .json({ error: status === 500 ? "Please try again." : "Invalid request." });
};
app.use(onError);
export default app;
