/**
 * Which model does what. A small one reads and answers briefly, for a tenth of
 * a cent or less. The stronger one is asked only when somebody wants a text
 * written, since there the words matter.
 */
export type Provider = "openai" | "anthropic";
export type Task = "read" | "write";
export const models: Record<Provider, Record<Task, string>> = {
  openai: { read: "gpt-6-luna", write: "gpt-6.2-sol" },
  anthropic: { read: "claude-haiku-5-5", write: "claude-sonnet-5-6" },
};
export const uses: Record<Task, string> = {
  read: "summaries, suggested replies and questions",
  write: "writing",
};
export const tasks = Object.keys(uses) as Task[];
/** What an answer may cost at most, in tokens. Thinking is part of it. */
export const longest: Record<Task, number> = { read: 2000, write: 5000 };
