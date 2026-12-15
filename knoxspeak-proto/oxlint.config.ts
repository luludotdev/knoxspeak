import { default as common } from "@luludev/configs/oxlint/common";
import { default as node } from "@luludev/configs/oxlint/node";
import type { OxlintConfig } from "oxlint";
import { defineConfig } from "oxlint";

const config: OxlintConfig = defineConfig({
  extends: [common, node],
  rules: { "unicorn/prefer-string-raw": 0 },
});

export default config;
