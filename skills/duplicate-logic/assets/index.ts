import { eslintCompatPlugin } from "@oxlint/plugins";
import { noDuplicateLogicRule } from "./rules/no-duplicate-logic.ts";

export default eslintCompatPlugin({
  meta: { name: "duplicate-logic" },
  rules: { "no-duplicate-logic": noDuplicateLogicRule },
});
