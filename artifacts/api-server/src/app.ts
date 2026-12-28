import { remote } from "./mcp/http";
import express, { type Express } from "express";
import { clerkMiddleware } from "@clerk/express";
import pinoHttp from "pino-http";
import { origin } from "./mcp/oauth";
import router from "./routes";
import { arrival } from "./routes/gmail";
import { files, headers, pages } from "./site";
import { logger } from "./lib/logger";

const app: Express = express();
app.disable("x-powered-by");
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
  const status = err?.status === 413 ? 413 : err?.status === 400 ? 400 : 500;
  req.log.error({ status }, "Request failed");
  res
    .status(status)
    .json({ error: status === 500 ? "Please try again." : "Invalid request." });
};
app.use(onError);
export default app;
