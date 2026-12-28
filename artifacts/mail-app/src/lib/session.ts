import type { ClerkProvider } from "@clerk/react";
import type { ComponentProps } from "react";
import { setSessionGate } from "@workspace/api-client-react";

export const clerkKey: string =
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY ?? "";
export const clerkProxy: string | undefined =
  import.meta.env.VITE_CLERK_PROXY_URL || undefined;

type Claims = {
  sub: string;
  sid: string;
  exp: number;
  iss: string;
  act?: unknown;
  sts?: string;
  fva?: [number, number];
};

const issuer = (() => {
  try {
    return "https://" + atob(clerkKey.split("_")[2]).replace(/\$$/, "");
  } catch {
    return "";
  }
})();

// Clerk keeps the current session token in a cookie this page can read. It is
// only a hint for what to draw first: the server verifies every request, and
// Clerk's own answer replaces the hint as soon as it arrives.
function claims(): Claims | undefined {
  const cookie = document.cookie
    .split("; ")
    .find((c) => c.startsWith("__session="));
  if (!cookie) return;
  try {
    const data: Claims = JSON.parse(
      atob(cookie.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
    );
    const known = data.iss === issuer || data.iss === clerkProxy;
    return known && data.sub && data.sid && !data.act && data.sts !== "pending"
      ? data
      : undefined;
  } catch {
    return;
  }
}

const hint = claims();
export const initialState = hint && {
  sessionClaims: hint,
  sessionId: hint.sid,
  sessionStatus: "active",
  userId: hint.sub,
  factorVerificationAge: hint.fva ?? null,
};
export type InitialState = ComponentProps<typeof ClerkProvider>["initialState"];

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
// Clerk's forms are more than half of a first visit's download, and mail never
// uses them. Skip them when the app opens on mail.
export const formsLoaded =
  !hint ||
  /^\/(sign-in|sign-up|account)(\/|$)/.test(
    location.pathname.slice(basePath.length),
  );

let refresh: (() => Promise<unknown>) | undefined;
let open = () => {};
const opened = new Promise<void>((resolve) => {
  open = resolve;
});
/** Clerk has loaded, and from now on keeps the cookie fresh. */
export function sessionReady(renew: () => Promise<unknown>) {
  refresh = renew;
  open();
}
function wait() {
  let timer: number | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = window.setTimeout(
      () => reject(Error("Sign-in has not loaded.")),
      10000,
    );
  });
  return Promise.race([opened, late]).finally(() => window.clearTimeout(timer));
}
setSessionGate({
  ready: () =>
    // Leave time for the request to reach the server before the token expires.
    refresh || (claims()?.exp ?? 0) * 1000 - Date.now() > 5000
      ? undefined
      : wait(),
  renew: async () => {
    try {
      await wait();
      return !!(await refresh?.());
    } catch {
      return false;
    }
  },
});
