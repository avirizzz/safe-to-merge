import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["node_modules/", "dist/", "coverage/", "state/", "runs/", "tmp/", ".worktrees/"] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ["**/*.cjs"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
    languageOptions: { sourceType: "commonjs", globals: { require: "readonly", process: "readonly", module: "writable", console: "readonly" } },
  },
);
