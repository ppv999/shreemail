import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parsePublishableKey } from "@clerk/shared/keys";
import express, { Router, type RequestHandler } from "express";

// One service answers for the web app and its API, on one address.
const root = path.resolve(import.meta.dirname, "../../mail-app/dist/public");
const file = path.join(root, "index.html");
const html = existsSync(file) ? readFileSync(file, "utf8") : undefined;
export const built = !!html;
const key = parsePublishableKey(process.env.CLERK_PUBLISHABLE_KEY);
const clerk = key ? `https://${key.frontendApi}` : "";

// Scripts come only from this site and from Clerk (its list of addresses:
// clerk.com/docs/guides/secure/best-practices/csp-headers), and mail can only
// be fetched from here or from Gmail. The small scripts in the page itself are
// allowed by their fingerprint.
const inline = [...(html ?? "").matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
  ([, code]) =>
    `'sha256-${createHash("sha256").update(code).digest("base64")}'`,
);
const policy = [
  "default-src 'self'",
  `script-src 'self' ${inline.join(" ")} ${clerk} https://challenges.cloudflare.com https://*.protect.clerk.com`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://img.clerk.com",
  `connect-src 'self' ${clerk} https://*.protect.clerk.com:* https://gmail.googleapis.com`,
  "worker-src 'self' blob:",
  "frame-src https://challenges.cloudflare.com https://*.protect.clerk.com",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

export const headers: RequestHandler = (_req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    ...(process.env.NODE_ENV === "production"
      ? { "Strict-Transport-Security": "max-age=31536000" }
      : {}),
  });
  next();
};

/** The page names the current files, so it is checked again on every visit. */
const page = {
  "Cache-Control": "no-cache",
  "Content-Security-Policy": policy,
};

/** Built files. Their names change with their content, so they never expire. */
export const files = html
  ? express.static(root, {
      index: false,
      // The privacy policy is a page of its own.
      extensions: ["html"],
      setHeaders: (res, name) =>
        void res.set(
          name.endsWith(".html")
            ? page
            : {
                "Cache-Control": name.startsWith(
                  path.join(root, "assets") + path.sep,
                )
                  ? "public, max-age=31536000, immutable"
                  : "public, max-age=3600",
              },
        ),
    })
  : Router();

/** The file Google Search Console asks for, to see whose address this is. */
const proof = process.env.GOOGLE_SITE_VERIFICATION?.trim();

/** Every other address is a page of the app. */
export const pages: RequestHandler = (req, res) => {
  res.set("Cache-Control", "no-cache");
  if (proof && req.path === "/" + proof) {
    res.type("html").send("google-site-verification: " + proof);
    return;
  }
  if (/^\/(api|\.well-known)(\/|$)/i.test(req.path)) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  // After a deployment an open tab can ask for a file that is gone. Answering
  // with the page instead would be read as a broken script.
  if (
    !html ||
    !["GET", "HEAD"].includes(req.method) ||
    /^\/assets\/|\.\w+$/.test(req.path)
  ) {
    res.status(404).type("text").send("Not found");
    return;
  }
  res.set(page).type("html").send(html);
};
