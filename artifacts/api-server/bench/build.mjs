// Bundles mailbox.mts into the file named on the command line.
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

await build({
  entryPoints: [fileURLToPath(new URL("mailbox.mts", import.meta.url))],
  outfile: process.argv[2],
  bundle: true,
  platform: "node",
  format: "esm",
  external: ["pg-native"],
  // pg and express are CommonJS and still ask for require.
  banner: {
    js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
  },
});
