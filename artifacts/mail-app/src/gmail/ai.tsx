import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  configureAI,
  getAISettings,
  type AIState,
} from "@workspace/api-client-react";
import {
  Accepted,
  Panel,
  Personal,
  Terms,
  Trouble,
} from "@/components/mail/personal";
import { useStable } from "@/lib/stable";

/**
 * AI for the mailbox inside. Nothing is asked, or even loaded, until the person
 * presses something or opens Settings. The first time it leads them through
 * what is missing: a key of their own, then their agreement. After that it goes
 * on by itself.
 */
export function GmailAI({
  owner,
  active,
  children,
}: {
  owner: string;
  /** False while another screen is open, and once the link has ended. */
  active: boolean;
  children: ReactNode;
}) {
  const [state, setState] = useState<AIState>();
  const [failed, setFailed] = useState(false);
  const [step, setStep] = useState<"settings" | "terms" | "accepted">();
  /** What was pressed, waiting for the person to get through the steps. */
  const waiting = useRef<(yes: boolean) => void>(undefined);

  // Two answers can overtake each other. The latest question counts.
  const asked = useRef(0);
  const opened = useRef(0);

  function learn(found: AIState) {
    asked.current++;
    setState(found);
    setFailed(false);
    return found;
  }
  const load = useStable(async () => {
    const mine = ++asked.current;
    try {
      const found = await getAISettings();
      if (!found) return undefined;
      return mine === asked.current ? learn(found) : found;
    } catch {
      if (mine === asked.current) setFailed(true);
      return undefined;
    }
  });
  function finish(yes: boolean) {
    setStep(undefined);
    waiting.current?.(yes);
    waiting.current = undefined;
  }
  const allow = useStable(async (wanted: () => boolean) => {
    const before = opened.current;
    // They can have changed in the trial inbox or in another tab.
    const known = (await load()) ?? state;
    // Whoever opened the settings meanwhile is busy with something else.
    if (!wanted() || before !== opened.current) return false;
    // Nothing goes to another provider than the one named on this screen.
    const named = state?.active ?? "none";
    if (known?.gmail && (named === "none" || named === known.active))
      return true;
    finish(false);
    // While nobody knows what was allowed, nothing leaves. The window says that
    // the settings are missing and offers to try again.
    setStep(known && known.active !== "none" ? "terms" : "settings");
    return new Promise<boolean>((answer) => (waiting.current = answer));
  });
  const prepare = useStable(() => {
    opened.current++;
    finish(false);
    void load();
  });
  const setup = useStable(() => {
    opened.current++;
    finish(false);
    void load();
    setStep("settings");
  });
  const reload = useStable(async (tested?: boolean) => {
    const found = await load();
    // With a key in place, what was pressed goes on by itself.
    if (waiting.current && found && found.active !== "none")
      if (found.gmail) finish(true);
      else setStep(tested ? "accepted" : "terms");
  });
  const cancelSetup = useStable(() => {
    if (step === "settings") finish(false);
  });
  // The question belongs to this screen. It does not wait for a way back.
  useEffect(() => {
    if (!active) finish(false);
  }, [active]);

  return (
    <Personal.Provider
      value={{
        owner,
        state,
        failed,
        setup,
        prepare,
        reload,
        needsSetup: active && step === "settings",
        cancelSetup,
        allow,
      }}
    >
      {children}
      {active && state && (step === "terms" || step === "accepted") && (
        <Agree
          state={state}
          accepted={step === "accepted"}
          learn={learn}
          finish={finish}
        />
      )}
    </Personal.Provider>
  );
}

function Agree({
  state,
  accepted,
  learn,
  finish,
}: {
  state: AIState;
  /** The key was tested a moment ago. */
  accepted: boolean;
  learn: (state: AIState) => void;
  finish: (yes: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  return (
    <Panel title="Use AI on your Gmail?" close={() => finish(false)}>
      {accepted && (
        <p role="status">
          <Accepted state={state} provider={state.active} />
        </p>
      )}
      <p>
        <Terms state={state} />
      </p>
      <p className="text-muted-foreground">
        You can turn this off in Settings → AI.
      </p>
      {error !== undefined && (
        <p role="alert">
          <Trouble error={error} />
        </p>
      )}
      <div className="flex gap-3 pt-1">
        <button
          className="btn"
          autoFocus
          disabled={busy}
          onClick={async () => {
            if (state.active === "none") return;
            setBusy(true);
            try {
              learn(
                await configureAI({
                  action: "gmail",
                  provider: state.active,
                  gmail: true,
                }),
              );
              finish(true);
            } catch (error) {
              setError(error);
              setBusy(false);
            }
          }}
        >
          Allow
        </button>
        <button
          className="btn-quiet"
          disabled={busy}
          onClick={() => finish(false)}
        >
          Not now
        </button>
      </div>
    </Panel>
  );
}
