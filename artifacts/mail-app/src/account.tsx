import { Mark } from "@/components/mail/bits";
import { Photo } from "@/components/photo";
import { useNight } from "@/hooks/use-night";
import { ClerkProvider, SignIn, SignUp, useClerk, useUser } from "@clerk/react";
import { useLocation, Link } from "wouter";
import { useEffect, useState, type ReactNode } from "react";
import { resetTrial } from "@workspace/api-client-react";
import { useHeld } from "@/lib/unsent";
import {
  clerkKey,
  clerkProxy,
  formsLoaded,
  initialState,
  sessionReady,
  type InitialState,
} from "@/lib/session";
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
function stripBase(path: string) {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || "/"
    : path;
}
if (!clerkKey) throw new Error("Authentication configuration is missing");
const appearance = {
  cssLayerName: "clerk",
  options: {
    logoPlacement: "inside" as const,
    logoLinkUrl: basePath || "/",
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  variables: {
    colorPrimary: "#a34018",
    colorForeground: "#242322",
    colorMutedForeground: "#5c5855",
    colorDanger: "#a52723",
    colorBackground: "#ffffff",
    colorInput: "#faf9f7",
    colorInputForeground: "#242322",
    colorNeutral: "#242322",
    fontFamily: "Archivo,system-ui,sans-serif",
    borderRadius: "8px",
  },
  elements: {
    rootBox: "w-full flex justify-center",
    cardBox: "bg-white rounded-2xl w-[440px] max-w-full overflow-hidden",
    card: "!shadow-none !border-0 !bg-transparent !rounded-none",
    footer: "!shadow-none !border-0 !bg-transparent !rounded-none",
    headerTitle: "text-2xl font-semibold tracking-tight",
    headerSubtitle: "text-sm",
    logoImage: "h-10 w-10",
    formButtonPrimary: "min-h-10 font-semibold",
    formFieldInput: "min-h-10",
    footerActionLink: "font-semibold",
  },
};
/** The same forms on the dark sign-in pages. */
const night = {
  variables: {
    colorPrimary: "#ffab7a",
    colorPrimaryForeground: "#242322",
    colorForeground: "#f2f0ea",
    colorMutedForeground: "#b5b2ac",
    colorDanger: "#f0a59b",
    colorBackground: "#171717",
    colorInput: "#202020",
    colorInputForeground: "#f2f0ea",
    colorNeutral: "#f2f0ea",
  },
};
export function Accounts({ children }: { children: ReactNode }) {
  const [, setLocation] = useLocation();
  return (
    <ClerkProvider
      publishableKey={clerkKey}
      proxyUrl={clerkProxy}
      initialState={initialState as InitialState}
      prefetchUI={formsLoaded ? undefined : false}
      appearance={appearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      afterSignOutUrl={basePath || "/"}
      signInFallbackRedirectUrl={`${basePath}/`}
      signUpFallbackRedirectUrl={`${basePath}/`}
      localization={{
        signIn: {
          start: {
            title: "Welcome back",
            subtitle: "Sign in to your ShreeMail inbox.",
          },
        },
        signUp: {
          start: {
            title: "Create account",
            subtitle: "Start with a private trial inbox.",
          },
        },
      }}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <Session />
      {children}
    </ClerkProvider>
  );
}
/** Opens the API to requests that were waiting for Clerk. */
function Session() {
  const clerk = useClerk();
  const { loaded } = clerk;
  useEffect(() => {
    if (loaded)
      sessionReady(
        async () => clerk.session?.getToken({ skipCache: true }) ?? null,
      );
  }, [clerk, loaded]);
  return null;
}
/**
 * Clerk's forms load with the page, so reload when they were skipped, but
 * never over something unsent.
 */
export function Forms({ children }: { children: ReactNode }) {
  const held = useHeld();
  useEffect(() => {
    if (!formsLoaded && !held) window.location.reload();
  }, [held]);
  if (formsLoaded) return children;
  return held ? (
    <p role="status">
      This page opens as soon as your unsent Gmail message is sent or discarded.{" "}
      <Link className="text-link" href="/gmail">
        Show it
      </Link>
    </p>
  ) : null;
}
export function Login({ register = false }: { register?: boolean }) {
  useNight();
  useEffect(() => {
    document.title = (register ? "Create account" : "Sign in") + " · ShreeMail";
  }, [register]);
  return (
    <main className="night access pane-scroll h-dvh">
      <div className="flex min-h-dvh flex-col md:grid md:grid-cols-[minmax(0,1fr)_max(50%,450px)]">
        <aside className="relative isolate p-6 md:sticky md:top-0 md:h-dvh md:overflow-hidden md:p-9">
          <div
            aria-hidden
            className="absolute inset-0 -z-10 [mask-image:linear-gradient(to_right,#000_80%,transparent)] max-md:hidden"
          >
            <Photo name="fetch" tall="all" className="object-top" />
          </div>
          <Link
            href="/"
            className="display inline-flex items-center gap-2.5 text-[19px]"
          >
            <Mark className="size-10" /> ShreeMail
          </Link>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col px-6 pb-6 md:px-10 md:py-9">
          <div className="mx-auto my-auto w-full max-w-[390px] py-10">
            <Forms>
              {register ? (
                <SignUp
                  appearance={night}
                  routing="path"
                  path={`${basePath}/sign-up`}
                  signInUrl={`${basePath}/sign-in`}
                />
              ) : (
                <SignIn
                  appearance={night}
                  routing="path"
                  path={`${basePath}/sign-in`}
                  signUpUrl={`${basePath}/sign-up`}
                />
              )}
            </Forms>
          </div>
          <footer className="mx-auto w-full max-w-[390px] border-t pt-4 text-[13px] leading-5 text-muted-foreground">
            <p>Trial messages stay in Sent and aren’t delivered.</p>
            <div className="mt-2 flex flex-wrap justify-between gap-x-4 font-medium text-foreground">
              <Link className="text-link py-1" href="/demo">
                Try the demo
              </Link>
              <Link className="text-link py-1" href="/notices">
                Privacy policy and terms
              </Link>
            </div>
          </footer>
        </div>
      </div>
    </main>
  );
}
export function AccountControls() {
  const { signOut } = useClerk();
  const { user } = useUser();
  const held = useHeld();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function reset() {
    if (
      !user ||
      !window.confirm(
        "Permanently remove your sample messages, including Sent, Trash and unsent drafts, from this trial and restore the starter inbox? This cannot be undone.",
      )
    )
      return;
    setBusy(true);
    try {
      await resetTrial();
    } catch {
      setError("Could not reset the trial. Refresh and try again.");
      setBusy(false);
      return;
    }
    try {
      localStorage.removeItem("shreemail.vip:" + user.id);
      sessionStorage.removeItem("shreemail.visits:" + user.id);
    } catch {
      /* Storage may be blocked. */
    }
    window.location.replace(`${basePath}/inbox`);
  }
  return (
    <section className="mx-5 mt-4 border-t py-4 text-sm">
      <h3 className="label">Your account</h3>
      <p className="my-2 truncate text-muted-foreground">
        {user?.primaryEmailAddress?.emailAddress}
      </p>
      <Link className="text-link inline-flex py-2" href="/account">
        Manage account
      </Link>
      <div className="flex items-center justify-between">
        <button
          type="button"
          disabled={busy || held}
          onClick={reset}
          className="btn-quiet !px-0"
        >
          Reset trial inbox
        </button>
        <button
          type="button"
          className="btn-line"
          disabled={busy || held}
          onClick={async () => {
            setBusy(true);
            try {
              await signOut({ redirectUrl: basePath || "/" });
            } catch {
              setBusy(false);
              setError("Sign out failed. Please try again.");
            }
          }}
        >
          Sign out
        </button>
      </div>
      {held && (
        <p className="text-muted-foreground">
          A message is still unsent. Send or discard it before you sign out.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
