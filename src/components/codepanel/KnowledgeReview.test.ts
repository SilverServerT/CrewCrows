import { createElement, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { KnowledgeReviewCard, type KnowledgeReviewItem } from "./KnowledgeReview";

const item: KnowledgeReviewItem = {
  path: "AGENTS.md",
  approved: "old <b>",
  current: "new\u202E text",
  truncated: false,
};

/** onClick of the first button in a rendered element tree. */
function clickOf(node: ReactNode): (() => void) | undefined {
  if (Array.isArray(node)) {
    return node.map(clickOf).find(Boolean);
  }
  if (!isValidElement<{ onClick?: () => void; children?: ReactNode }>(node)) {
    return undefined;
  }
  return node.type === "button"
    ? node.props.onClick
    : clickOf(node.props.children);
}

describe("KnowledgeReviewCard", () => {
  it("shows the old and the new text with hidden characters spelled out", () => {
    const html = renderToStaticMarkup(
      createElement(KnowledgeReviewCard, { item, onApprove: () => {} }),
    );
    expect(html).toContain("<pre>old &lt;b&gt;</pre>");
    expect(html).toContain("<pre>new\\u{202e} text</pre>");
  });

  it("approves exactly the text it shows", () => {
    const onApprove = vi.fn();
    clickOf(KnowledgeReviewCard({ item, onApprove }))?.();
    expect(onApprove).toHaveBeenCalledExactlyOnceWith("AGENTS.md", item.current);
  });
});
