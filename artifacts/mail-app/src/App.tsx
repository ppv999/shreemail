import { useAuth, useClerk, UserProfile } from "@clerk/react";
import { getGmail } from "@workspace/api-client-react";
import { Accounts, Forms, Login, AccountControls } from "./account";
import { Suspense, useEffect, useRef, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ErrorBoundary } from "@/components/error-boundary";
import { Provider as TooltipProvider } from "@radix-ui/react-tooltip";
import { inboxPrefetch } from "@/hooks/use-mailbox";
import { remember, remembered } from "@/lib/linked";
import { part } from "@/lib/part";
import { restart } from "@/lib/unsent";
import { Shell } from "@/components/shell";
const Connect = part(() => import("./pages/connect"));
const MailPage = part(() => import("./pages/mail"));
const Welcome = part(() => import("./pages/welcome"));
const Demo = part(() =>
  import("./pages/welcome").then((page) => ({ default: page.Demo })),
);
const Notices = part(() => import("./pages/notices"));
import NotFound from "@/pages/not-found";
import {
  Link,
  Redirect,
  Route,
  Switch,
  useLocation,
  useRoute,
  Router as WouterRouter,
} from "wouter";
const GmailPage = part(() => import("./pages/gmail"));
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
function PrivateRoutes({ owner }: { owner: string }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { staleTime: 15000, retry: 1 } },
      }),
  );
  useEffect(() => {
    // Overlap account-specific startup data with loading the mailbox code.
    if (window.location.pathname === `${basePath}/inbox`)
      void client.prefetchQuery(inboxPrefetch());
    return () => client.clear();
  }, [client]);
  return (
    <QueryClientProvider client={client}>
      <Switch>
        <Route path="/gmail" />
        <Route path="/connect/:id">
          {(params) => (
            <Suspense fallback="Opening connection…">
              <Connect key={params.id} id={params.id} />
            </Suspense>
          )}
        </Route>
        <Route path="/account/*?">
          <main className="pane-scroll h-dvh p-5">
            <div className="mx-auto max-w-4xl">
              <Link href="/inbox" className="mb-5 inline-flex text-link">
                ← Back to inbox
              </Link>
              <Forms>
                <UserProfile routing="path" path={`${basePath}/account`} />
              </Forms>
            </div>
          </main>
        </Route>
        <Route path="/inbox">
          <Suspense fallback={<Shell label="Opening inbox…" />}>
            <MailPage owner={owner} account={<AccountControls />} />
          </Suspense>
        </Route>
        <Route component={NotFound} />
      </Switch>
    </QueryClientProvider>
  );
}
const Nothing = () => null;
/**
 * Once opened, Gmail stays loaded behind every other screen: a message still
 * waiting to be sent goes out, what is half written stays, and coming back is
 * instant.
 */
function GmailBehind({ owner }: { owner: string }) {
  const [active] = useRoute("/gmail");
  const opened = useRef(false);
  opened.current ||= active;
  if (!opened.current) return null;
  return (
    <ErrorBoundary
      resetKey={active}
      FallbackComponent={active ? undefined : Nothing}
    >
      <Suspense fallback={active && <Shell label="Opening Gmail…" />}>
        <GmailPage owner={owner} active={active} />
      </Suspense>
    </ErrorBoundary>
  );
}
/** Someone who linked Gmail starts there, everyone else in the trial inbox. */
function Home({ owner }: { owner: string }) {
  const [linked, setLinked] = useState(() => remembered(owner));
  useEffect(() => {
    if (linked) return;
    getGmail()
      .then((found) => remember(owner, found))
      .catch(() => {})
      .finally(() => setLinked(remembered(owner) ?? "none"));
  }, []);
  if (!linked) return <Shell label="Opening Swift Mail…" />;
  return <Redirect to={linked === "none" ? "/inbox" : "/gmail"} replace />;
}
function Routes() {
  const [location] = useLocation();
  const { isLoaded, userId } = useAuth();
  // `isLoaded` can come from the saved session. This is Clerk itself.
  const { loaded } = useClerk();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (loaded) return;
    const timer = setTimeout(() => setSlow(true), 10000);
    return () => clearTimeout(timer);
  }, [loaded]);
  const missing = slow && !loaded;
  const retry = (
    <>
      <p>Could not load sign-in.</p>
      <button className="btn-line" onClick={restart}>
        Try again
      </button>
    </>
  );
  return (
    // The page takes what the bars below it leave, so they never cover it.
    <div className="flex h-dvh flex-col">
      {userId && <GmailBehind key={userId} owner={userId} />}
      <ErrorBoundary resetKey={location}>
        <Suspense fallback={<div className="h-dvh bg-background" />}>
          <Switch>
            <Route path="/">
              {userId ? <Home key={userId} owner={userId} /> : <Welcome />}
            </Route>
            <Route path="/demo" component={Demo} />
            <Route path="/notices" component={Notices} />
            {!isLoaded || (missing && !userId) ? (
              <Route>
                <div
                  role="status"
                  className="grid h-dvh place-content-center gap-4 text-center"
                >
                  {slow ? retry : "Opening Swift Mail…"}
                </div>
              </Route>
            ) : null}
            <Route path="/sign-in/*?">
              {userId ? <Redirect to="/" replace /> : <Login />}
            </Route>
            <Route path="/sign-up/*?">
              {userId ? <Redirect to="/" replace /> : <Login register />}
            </Route>
            <Route>
              {userId ? (
                <PrivateRoutes key={userId} owner={userId} />
              ) : (
                <Redirect
                  to={
                    /^\/connect\/[a-f0-9-]{36}$/.test(location)
                      ? "/sign-in?redirect_url=" +
                        encodeURIComponent(basePath + location)
                      : "/sign-in"
                  }
                />
              )}
            </Route>
          </Switch>
        </Suspense>
      </ErrorBoundary>
      {missing && userId && (
        // Below the page, not in its place: something may be half written.
        <div
          role="status"
          className="order-last flex shrink-0 items-center justify-center gap-4 border-t bg-popover p-3 text-sm text-popover-foreground"
        >
          {retry}
        </div>
      )}
    </div>
  );
}
export default function App() {
  return (
    <WouterRouter base={basePath}>
      <Accounts>
        <TooltipProvider delayDuration={250} skipDelayDuration={400}>
          <Routes />
        </TooltipProvider>
      </Accounts>
    </WouterRouter>
  );
}
