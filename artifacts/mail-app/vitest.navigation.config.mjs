import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  esbuild: { jsx: "automatic" },
  test: {
    environment: "jsdom",
    include: [
      "tests/navigation.test.jsx",
      "tests/gmail-screen.test.jsx",
      "tests/trays.test.jsx",
      "tests/app.test.jsx",
      "tests/use-apply.test.jsx",
      "tests/use-loaded.test.jsx",
      "tests/bulk-undo.test.jsx",
      "tests/phone.test.jsx",
      "tests/back-order.test.jsx",
    ],
    testTimeout: 15000,
  },
});
