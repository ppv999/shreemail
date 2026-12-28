import { pool } from "@workspace/db";
import { z } from "zod";
import { MailError } from "../lib/provider";
import type { MailProfile } from "@workspace/api-zod";
export const reading = z
  .object({
    theme: z.enum(["system", "dark", "light"]).optional(),
    accent: z.enum(["Apricot", "Sage", "Blue", "Violet"]).optional(),
    density: z.enum(["Relaxed", "Compact"]).optional(),
    previews: z.enum(["Show", "Hide"]).optional(),
    font: z.enum(["Serif", "Sans"]).optional(),
    size: z.enum(["Standard", "Large", "Larger"]).optional(),
  })
  .strict();
export const changes = z.object({
  version: z.number().int().nonnegative(),
  reading: reading.optional(),
  vip: z.array(z.email()).max(300).optional(),
  snippets: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(60),
        text: z.string().trim().min(1).max(2000),
      }),
    )
    .max(30)
    .optional(),
});
export async function profile(owner: string): Promise<MailProfile> {
  return (
    (
      await pool.query(
        "select version,vip,reading,snippets from mail_profiles where owner=$1",
        [owner],
      )
    ).rows[0] ?? { version: 0, vip: [], reading: {}, snippets: [] }
  );
}
export async function patch(owner: string, raw: unknown) {
  const p = changes.parse(raw);
  const old = await profile(owner);
  if (old.version !== p.version)
    throw new MailError(409, "Profile changed. Reload preferences.");
  const values = [
    owner,
    p.vip ?? old.vip,
    { ...old.reading, ...p.reading },
    JSON.stringify(p.snippets ?? old.snippets),
  ];
  const result = await pool.query(
    p.version
      ? `update mail_profiles set vip=$2,reading=$3,snippets=$4,version=version+1 where owner=$1 and version=$5`
      : `insert into mail_profiles(owner,vip,reading,snippets) values($1,$2,$3,$4) on conflict do nothing`,
    p.version ? [...values, p.version] : values,
  );
  if (!result.rowCount)
    throw new MailError(409, "Profile changed. Reload preferences.");
  return profile(owner);
}
