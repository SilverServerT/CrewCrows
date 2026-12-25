import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it } from "vitest";
import { chatSaveStatus } from "../lib/chatSaveStatus";
import { ChatSaveNotice } from "./ChatSaveNotice";

beforeEach(() => chatSaveStatus.report(true));

it("shows nothing while chat is saved", () => {
  expect(renderToStaticMarkup(<ChatSaveNotice />)).toBe("");
});

it("says plainly that new messages are not saved", () => {
  chatSaveStatus.report(false);
  const html = renderToStaticMarkup(<ChatSaveNotice />);
  expect(html).toContain('role="alert"');
  expect(html).toContain("New chat messages are no longer saved");
  expect(html).toContain('aria-label="Dismiss notice"');
});
