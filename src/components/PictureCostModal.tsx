import { useRef } from "react";
import type { PictureCost } from "../lib/pictureCost";
import { ConfirmModal } from "./ConfirmModal";

type Props = {
  botName: string;
  model: string;
  cost: PictureCost;
  onConfirm: (alwaysOk: boolean) => void;
  onCancel: () => void;
};

function costSentence(cost: PictureCost): string {
  if (cost.kind === "unknown") return "Crew isn't sure whether this is free.";
  if (cost.kind !== "paid") return `${cost.label}.`;
  if (cost.usd === undefined) return "This costs money, but the price is not known.";
  return `This costs about ${Math.round(cost.usd * 100)} cents.`;
}

/** Asked before a paid or unclear picture. Mounted only while asking. */
export function PictureCostModal({ botName, model, cost, onConfirm, onCancel }: Props) {
  const alwaysOk = useRef(false);
  return (
    <ConfirmModal
      title="Make this picture?"
      confirmLabel="Make it"
      safe
      onConfirm={() => onConfirm(alwaysOk.current)}
      onCancel={onCancel}
    >
      @{botName.replace(/^@/, "")} uses {model}. {costSentence(cost)}
      <label className="audio-filter">
        <input
          type="checkbox"
          defaultChecked={false}
          onChange={(e) => {
            alwaysOk.current = e.target.checked;
          }}
        />
        <span>Always OK for this bot</span>
      </label>
    </ConfirmModal>
  );
}
