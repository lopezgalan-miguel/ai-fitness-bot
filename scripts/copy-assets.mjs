// Copies the non-TypeScript files the code reads at runtime (agent prompt.md files)
// from src/ to dist/, keeping their paths. tsc only emits .js.
import { cpSync } from "node:fs";

cpSync("src", "dist", {
  recursive: true,
  filter: (path) => !path.includes("/tests") && (!path.includes(".") || path.endsWith(".md")),
});
