import { startQueue } from "./mcp/actions";
import app from "./app";
import { logger } from "./lib/logger";
import { built } from "./site";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

if (!built && process.env.NODE_ENV === "production") {
  throw new Error("The web pages are missing. Build artifacts/mail-app first.");
}

const server = app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  startQueue();
  logger.info({ port }, "Server listening");
});

// Render's load balancer reuses connections. Outlive it, or it can pick one
// that is just closing and answer with a 502.
server.keepAliveTimeout = 120_000;
server.headersTimeout = 125_000;

// A deployment replaces this process: finish what is in flight first.
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
  server.closeIdleConnections();
});
