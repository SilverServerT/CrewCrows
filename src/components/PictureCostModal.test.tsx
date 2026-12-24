import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pictureCost, type PictureCost } from "../lib/pictureCost";
import { PictureCostModal } from "./PictureCostModal";

// No DOM here: stand in for ConfirmModal and keep the props it was given.
type Shown = {
  title: string;
  confirmLabel: string;
  children: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
};
let shown: Shown;
vi.mock("./ConfirmModal", () => ({
  ConfirmModal: (props: Shown) => {
    shown = props;
    return <p>{props.children}</p>;
  },
}));

type InputProps = {
  type?: string;
  defaultChecked?: boolean;
  onChange?: (e: { target: { checked: boolean } }) => void;
  children?: ReactNode;
};

function findCheckbox(node: ReactNode): InputProps | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findCheckbox(child);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  const { props } = node as ReactElement<InputProps>;
  return props.type === "checkbox" ? props : findCheckbox(props.children);
}

const onConfirm = vi.fn();
const onCancel = vi.fn();

function show(model: string, cost: PictureCost, botName = "gemini-img") {
  return renderToStaticMarkup(
    <PictureCostModal
      botName={botName}
      model={model}
      cost={cost}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />,
  ).replaceAll("&#x27;", "'");
}

describe("PictureCostModal", () => {
  beforeEach(() => vi.clearAllMocks());

  it("says who, which model and the price", () => {
    const model = "gemini-3.1-flash-lite-image";
    const html = show(model, pictureCost("gemini", model));
    expect(html).toContain(`@gemini-img uses ${model}. This costs about 3 cents.`);
    expect(html).toContain("Always OK for this bot");
    expect(shown.title).toBe("Make this picture?");
    expect(shown.confirmLabel).toBe("Make it");
  });

  it("does not double the @", () => {
    const html = show("m", pictureCost(null, "m"), "@art");
    expect(html).toContain("@art uses m. Crew isn't sure whether this is free.");
    expect(html).not.toContain("@@");
  });

  it("says when the price is not known", () => {
    const html = show("g", pictureCost("gemini", "g"));
    expect(html).toContain("This costs money, but the price is not known.");
  });

  it("repeats the label for pictures that cost nothing", () => {
    expect(show("x", pictureCost("comfyui-image", "x"))).toContain(
      "Free, on your own computer.",
    );
  });

  it("starts unticked and confirms without always OK", () => {
    show("m", pictureCost(null, "m"));
    expect(findCheckbox(shown.children)?.defaultChecked).toBe(false);
    shown.onConfirm();
    expect(onConfirm).toHaveBeenCalledWith(false);
  });

  it("passes the tick along", () => {
    show("m", pictureCost(null, "m"));
    findCheckbox(shown.children)?.onChange?.({ target: { checked: true } });
    shown.onConfirm();
    expect(onConfirm).toHaveBeenCalledWith(true);
  });

  it("cancels without confirming", () => {
    show("m", pictureCost(null, "m"));
    shown.onCancel();
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
