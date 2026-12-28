import { useState } from "react";
import { READER_NAME } from "../lib/roomReading";
import { ConfirmModal } from "./ConfirmModal";

type Props = {
  roomName: string;
  on: boolean;
  onChange: (on: boolean) => void;
};

/** In the chat header, for this computer only. Asks before it turns on: friends' words are saved. */
export function RoomReadingSwitch({ roomName, on, onChange }: Props) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-pressed={on}
        className={`room-reading${on ? " room-reading--on" : ""}`}
        title={
          on
            ? `${READER_NAME} reads new messages here. Click to stop.`
            : `Let ${READER_NAME} read new messages in this room`
        }
        onClick={() => (on ? onChange(false) : setAsking(true))}
      >
        {/* Not "off": it may be on at a friend's, which only the chat tells. */}
        {on ? `${READER_NAME} reads along` : `Let ${READER_NAME} read along`}
      </button>
      {asking ? (
        <ConfirmModal
          title={`Let ${READER_NAME} read along?`}
          confirmLabel="Turn on"
          safe
          onCancel={() => setAsking(false)}
          onConfirm={() => {
            setAsking(false);
            onChange(true);
          }}
        >
          New messages and pictures from everyone in <strong>{roomName}</strong>{" "}
          are saved in a file on this computer, for {READER_NAME} to read. What
          AIs post is left out. It can answer in this room. A
          message in the room tells your friends.
        </ConfirmModal>
      ) : null}
    </>
  );
}
