import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { models, uses, type Provider, type Task } from "./ai-models";
import { MailError } from "./mail-error";

const pages = {
  openai: {
    name: "OpenAI",
    keys: "https://platform.openai.com/settings/organization/api-keys",
    billing:
      "https://platform.openai.com/settings/organization/billing/overview",
    limits: "https://platform.openai.com/settings/organization/limits",
    access: "https://platform.openai.com/settings/",
    status: "https://status.openai.com/",
  },
  anthropic: {
    name: "Anthropic",
    keys: "https://platform.claude.com/keys/api-keys",
    billing: "https://platform.claude.com/spending/billing",
    limits: "https://platform.claude.com/spending/spend-limits",
    access: "https://platform.claude.com/settings/workspaces",
    status: "https://status.claude.com/",
  },
};
type Reason =
  | "key"
  | "workspace"
  | "access"
  | "model"
  | "country"
  | "held"
  | "credit"
  | "billing"
  | "limit"
  | "busy"
  | "long"
  | "overloaded"
  | "slow"
  | "unreachable"
  | "down";

// https://developers.openai.com/api/docs/guides/error-codes
const openaiCodes: Record<string, Reason> = {
  invalid_api_key: "key",
  missing_scope: "access",
  model_not_found: "model",
  unsupported_country_region_territory: "country",
  billing_not_active: "billing",
  credit_balance_exhausted: "credit",
  insufficient_quota: "credit",
  organization_spend_limit_exceeded: "limit",
  project_spend_limit_exceeded: "limit",
  api_key_spend_limit_exceeded: "limit",
  organization_usage_limit_exceeded: "limit",
  context_length_exceeded: "long",
  server_is_overloaded: "overloaded",
};
// https://platform.claude.com/docs/en/api/errors
const anthropicCodes: Record<string, Reason> = {
  enforced_spend_limit_reached: "limit",
  contract_spend_limit_reached: "limit",
  organization_on_hold: "held",
  timeout_error: "slow",
  overloaded_error: "overloaded",
};
const statuses: Record<number, Reason> = {
  401: "key",
  402: "billing",
  403: "access",
  404: "model",
  413: "long",
  429: "busy",
  503: "overloaded",
  504: "slow",
  529: "overloaded",
};
// These come from Anthropic as a plain 400, with nothing but words to tell
// them apart. Should the words change, the person reads the general sentence.
const words: [RegExp, Reason][] = [
  [/credit balance/i, "credit"],
  [/specified (?:workspace )?API usage limits/i, "limit"],
  [/not scoped to a workspace/i, "workspace"],
];

type Failure = {
  status?: number;
  code?: string | null;
  type?: string | null;
  errorCode?: string | null;
  apiMessage?: string | null;
  headers?: Headers;
};
function reasonFor(provider: Provider, error: Failure): Reason | undefined {
  if (
    error instanceof OpenAI.APIConnectionTimeoutError ||
    error instanceof Anthropic.APIConnectionTimeoutError
  )
    return "slow";
  if (!error.status) return "unreachable";
  const { status } = error;
  const named =
    provider === "openai"
      ? (openaiCodes[error.code ?? ""] ?? openaiCodes[error.type ?? ""])
      : (anthropicCodes[error.errorCode ?? ""] ??
        anthropicCodes[error.type ?? ""] ??
        (status === 400
          ? words.find(([text]) => text.test(error.apiMessage ?? ""))?.[1]
          : undefined));
  return named ?? statuses[status] ?? (status >= 500 ? "down" : undefined);
}
const spender: Record<string, string> = {
  project_spend_limit_exceeded: "The OpenAI project of this key",
  api_key_spend_limit_exceeded: "This OpenAI key",
};
function wait(headers?: Headers) {
  const seconds = Math.ceil(Number(headers?.get("retry-after")));
  if (!(seconds > 0)) return "in a minute";
  return seconds < 90
    ? `in ${seconds} ${seconds === 1 ? "second" : "seconds"}`
    : `in ${Math.ceil(seconds / 60)} minutes`;
}

/**
 * Why the provider did not answer, in words the person can act on. What the
 * provider wrote is never passed on, because it can hold a part of the key.
 */
export function explain(provider: Provider, task: Task, failure: unknown) {
  const { name, ...page } = pages[provider];
  const model = models[provider][task];
  const error = failure as Failure;
  const fix = (text: string, href: string) => ({ text, href });
  switch (reasonFor(provider, error)) {
    case "key":
      return new MailError(
        403,
        `${name} doesn’t accept this key. It may be mistyped, expired, deleted or limited to other networks.`,
        fix(`Open your ${name} keys`, page.keys),
      );
    case "workspace":
      return new MailError(
        403,
        "This key covers several workspaces, and ShreeMail can’t tell which one to use. Create a key for one workspace.",
        fix(`Open your ${name} keys`, page.keys),
      );
    case "access":
      return new MailError(
        403,
        `This key isn’t allowed to use ${model}. Give it permission to use models, or create another key.`,
        fix(`Open your ${name} keys`, page.keys),
      );
    case "model":
      return new MailError(
        403,
        `This key can’t use ${model}, the model ShreeMail asks for ${uses[task]}. Allow that model in your ${name} account, or use another key.`,
        fix(`Open ${name} settings`, page.access),
      );
    case "country":
      return new MailError(
        403,
        `${name} doesn’t serve the country ShreeMail’s server is in.`,
      );
    case "held":
      return new MailError(
        403,
        `${name} has put your account on hold. Ask ${name} for the reason.`,
      );
    case "credit":
      return new MailError(
        402,
        `Your ${name} credit is used up. Add credit, then try again.`,
        fix(`Open ${name} billing`, page.billing),
      );
    case "billing":
      return new MailError(
        402,
        `${name} has a problem with the payment for your account. Check your billing details.`,
        fix(`Open ${name} billing`, page.billing),
      );
    case "limit":
      return new MailError(
        402,
        `${spender[error.code ?? ""] ?? `Your ${name} account`} has reached its spending limit. Raise the limit, or wait until it starts again.`,
        fix(`Open ${name} limits`, page.limits),
      );
    case "busy":
      return new MailError(
        429,
        `${name} is getting too many requests from your account. Try again ${wait(error.headers)}.`,
      );
    case "long":
      return new MailError(413, `This text is too long for ${model}.`);
    case "overloaded":
      return new MailError(
        502,
        `${model} is overloaded at ${name} right now. Try again in a few minutes.`,
        fix(`Open ${name} status`, page.status),
      );
    case "slow":
      return new MailError(
        502,
        `${name} took too long to answer. Try again in a minute.`,
      );
    case "unreachable":
      return new MailError(
        502,
        `ShreeMail couldn’t reach ${name}. Try again in a minute.`,
      );
    case "down":
      return new MailError(
        502,
        `${name} has a problem on its side. Try again in a few minutes.`,
        fix(`Open ${name} status`, page.status),
      );
    default: {
      const code = [error.errorCode, error.code, error.type].find((one) =>
        /^[a-z][a-z0-9_]{2,60}$/.test(one ?? ""),
      );
      return new MailError(
        502,
        `${name} refused the request (error ${error.status}${code ? `, ${code}` : ""}).`,
        fix(`Open ${name} status`, page.status),
      );
    }
  }
}
