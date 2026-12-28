import { defineConfig } from "drizzle-kit";
import { existsSync } from "fs";
import path from "path";

const settings = path.join(__dirname, "../../.env");
if (existsSync(settings)) process.loadEnvFile(settings);

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL, ensure the database is provisioned");
}

export default defineConfig({
  schema: path.join(__dirname, "./src/schema/index.ts"),
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL,
  },
});
