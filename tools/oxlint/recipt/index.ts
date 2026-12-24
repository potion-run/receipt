import { defineRule, eslintCompatPlugin } from "@oxlint/plugins";
import * as Str from "effect/String";

const allowedCommentPattern = /^(?:#__PURE__|@__PURE__|SAFETY:)/;

const noCommentsRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow comments in source files to prevent stale or hallucinated commentary; allow bundler pure annotations and SAFETY assertions.",
    },
    schema: [],
    messages: {
      noComment:
        "Comments are disallowed; express intent through types, identifiers, and tests (only /*#__PURE__*/ and SAFETY: are permitted).",
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          const trimmed = Str.trim(comment.value);

          if (allowedCommentPattern.test(trimmed)) {
            continue;
          }

          context.report({
            loc: comment.loc,
            messageId: "noComment",
          });
        }
      },
    };
  },
});

export default eslintCompatPlugin({
  meta: { name: "recipt" },
  rules: {
    "no-comments": noCommentsRule,
  },
});
