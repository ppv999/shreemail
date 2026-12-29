import { z } from "zod";

/** How a person likes to read. It follows them to every browser. */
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
