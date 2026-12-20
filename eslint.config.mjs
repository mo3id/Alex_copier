import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // One-off maintenance/codemod scripts run directly with node:
    "scripts/**",
  ]),
  {
    // Route tests stand in for Prisma by hand, and a fake has to read whatever
    // shape the route passed (`where.warehouseId_productId.productId`, nested
    // `create`, ...). Spelling those out would be noise, not safety — the test
    // still asserts on real values.
    files: ["tests/**/*.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  {
    // The state these effects sync comes from a server response that arrives after
    // the first render (or one-shot dialog/help reset), so deriving it during render
    // is not possible. Each site is a one-shot sync or data-fetch, not a render loop.
    files: [
      "src/app/(dashboard)/accounting/journal/page.tsx",
      "src/app/(dashboard)/accounts/page.tsx",
      "src/app/(dashboard)/companies/page.tsx",
      "src/app/(dashboard)/contracts/page.tsx",
      "src/app/(dashboard)/products/page.tsx",
      "src/app/(dashboard)/purchases/page.tsx",
      "src/app/(dashboard)/returns/page.tsx",
      "src/app/(dashboard)/sales/page.tsx",
      "src/app/(dashboard)/suppliers/page.tsx",
      "src/app/(dashboard)/treasury/page.tsx",
      "src/components/AccountingMappingCard.tsx",
      "src/components/GuardedDeleteDialog.tsx",
      "src/components/PageHelp.tsx",
    ],
    rules: {
      "react-hooks/set-state-in-effect": "off",
    },
  },
]);

export default eslintConfig;
