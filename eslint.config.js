import tseslint from "typescript-eslint";

export default [
  { ignores: ["**/dist/**", "**/node_modules/**"] },
  ...tseslint.configs.recommended,
  {
    files: ["packages/**/*.ts"],
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
    }
  },
  {
    files: ["packages/shared/src/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: ["node:*", "fs", "child_process"] }],
      "no-restricted-globals": ["error", "fetch", "process", "crypto", "performance", "setTimeout", "setInterval"],
      "no-restricted-syntax": [
        "error",
        "MemberExpression[object.name='Date'][property.name='now']",
        "MemberExpression[object.name='Math'][property.name='random']",
        "NewExpression[callee.name='Date'][arguments.length=0]"
      ]
    }
  }
];
