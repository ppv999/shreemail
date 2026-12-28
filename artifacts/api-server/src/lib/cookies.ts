import type { Request, Response } from "express";
import { origin } from "../mcp/oauth";

// Browsers accept a __Host- cookie only over HTTPS and only from this very
// address, so nobody else can plant one. The page reads by the same rule.
const secure = origin.startsWith("https:");
const full = (name: string) => (secure ? "__Host-" : "") + name;
const options = { secure, sameSite: "lax", path: "/" } as const;

export function readCookie(req: Request, name: string) {
  const start = full(name) + "=";
  return (
    req.headers.cookie
      ?.split("; ")
      .find((cookie) => cookie.startsWith(start))
      ?.slice(start.length) ?? ""
  );
}
/** `open` cookies can be read by the page. The others only travel. */
export function setCookie(
  res: Response,
  name: string,
  value: string,
  maxAge: number,
  { open = false } = {},
) {
  res.cookie(full(name), value, { ...options, httpOnly: !open, maxAge });
}
export function clearCookie(res: Response, name: string) {
  res.clearCookie(full(name), options);
}
