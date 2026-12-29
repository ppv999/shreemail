import { getGmail } from "@workspace/api-client-react";
import { AccountControls } from "@/components/mail/account-controls";
import { Suspense, useEffect, useRef, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ErrorBoundary } from "@/components/error-boundary";
import { Provider as TooltipProvider } from "@radix-ui/react-tooltip";
import { inboxPrefetch } from "@/hooks/use-mailbox";
import { useTimeSpent } from "@/hooks/use-time-spent";
import "@/lib/back";
import { keepApp } from "@/lib/keep-app";
import { remember, remembered } from "@/lib/linked";
import { part } from "@/lib/part";
import { isHere, useOver, usePerson } from "@/lib/session";
import { restart } from "@/lib/unsent";
import { Shell } from "@/components/shell";
const Connect = part(() => import("./pages/connect"));
const MailPage = part(() => import("./pages/mail"));
const Welcome = part(() => import("./pages/welcome"));
const Demo = part(() => import("./pages/demo"));
const Notices = part(() => import("./pages/notices"));
const SignIn = part(() => import("./pages/sign-in"));
const AccountPage = part(() => import("./pages/account"));
const Admin = part(() => import("./pages/admin"));
import NotFound from "@/pages/not-found";
import {
  Redirect,
  Route,
  Switch,
  useLocation,
  useRoute,
  useSearchParams,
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
        <Route path="/account" component={AccountPage} />
        <Route path="/admin" component={Admin} />
        <Route path="/inbox">
          <Suspense fallback={<Shell label="Opening inbox…" />}>
            <MailPage
              owner={owner}
              account={<AccountControls owner={owner} />}
            />
          </Suspense>
        </Route>
        <Route component={NotFound} />
      </Switch>
    </QueryClientProvider>
  );
}
// The frame index.html began with stays until the first page is there.
const frame = document.getElementById("root")?.innerHTML ?? "";
const began = window.location.pathname;
function Frame() {
  const person = usePerson();
  // A session that has ended takes the mail frame along.
  const fits = document.documentElement.dataset.frame !== "mail" || !!person;
  return (
    <div
      className="h-dvh bg-background"
      dangerouslySetInnerHTML={{
        __html: fits && window.location.pathname === began ? frame : "",
      }}
    />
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
      .then((found) => isHere(owner) && remember(owner, found))
      .catch(() => {})
      .finally(() => setLinked(remembered(owner) ?? "none"));
  }, []);
  if (!linked) return <Shell label="Opening ShreeMail…" />;
  return <Redirect to={linked === "none" ? "/inbox" : "/gmail"} replace />;
}
/** Where a sign-in goes on to: an assistant's request, or the mailbox. */
function Onward() {
  const [search] = useSearchParams();
  const to = search.get("to") ?? "";
  return <Redirect to={request.test(to) ? to : "/"} replace />;
}
const request = /^\/connect\/[a-f0-9-]{36}$/;
function Routes() {
  const [location] = useLocation();
  const person = usePerson();
  const over = useOver();
  useTimeSpent(over ? undefined : person);
  useEffect(() => (person ? keepApp() : undefined), [person]);
  return (
    // The page takes what the bar below it leaves, so it is never covered.
    <div className="flex h-dvh flex-col">
      {person && <GmailBehind key={person} owner={person} />}
      <ErrorBoundary resetKey={location}>
        <Suspense fallback={<Frame />}>
          <Switch>
            <Route path="/">
              {person ? <Home key={person} owner={person} /> : <Welcome />}
            </Route>
            <Route path="/demo" component={Demo} />
            <Route path="/notices" component={Notices} />
            <Route path="/sign-in">{person ? <Onward /> : <SignIn />}</Route>
            <Route path="/sign-up">
              <Redirect to="/sign-in" replace />
            </Route>
            <Route>
              {person ? (
                <PrivateRoutes key={person} owner={person} />
              ) : (
                <Redirect
                  to={
                    "/sign-in" +
                    (request.test(location) ? "?to=" + location : "")
                  }
                  replace
                />
              )}
            </Route>
          </Switch>
        </Suspense>
      </ErrorBoundary>
      {over && (
        // Below the page, not in its place: something is still unsent.
        <div
          role="status"
          className="order-last flex shrink-0 items-center justify-center gap-4 border-t bg-popover p-3 text-sm text-popover-foreground"
        >
          <p>You are signed out. Copy what you need, then sign in again.</p>
          <button className="btn-line" onClick={restart}>
            Sign in
          </button>
        </div>
      )}
    </div>
  );
}
export default function App() {
  return (
    <WouterRouter base={basePath}>
      <TooltipProvider delayDuration={250} skipDelayDuration={400}>
        <Routes />
      </TooltipProvider>
    </WouterRouter>
  );
}
