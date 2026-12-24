import { useSyncExternalStore } from "react";
import { agentWork } from "../lib/agentWork";

/**
 * What the agents do on this device, with the owner's way to end it. Shown in
 * every room and in none; hidden while nothing runs and the agents are open.
 */
export function AgentWorkLine() {
  const { mode, running, waiting } = useSyncExternalStore(
    agentWork.subscribe,
    agentWork.snapshot,
  );
  const closed = mode !== "open";
  if (!running && !closed) return null;
  return (
    <div className="agent-work" role="status" aria-label="Your agents">
      <span className="agent-work__text">
        {running ? (
          <>
            <strong>{running.agent}</strong>
            {running.askedBy === null
              ? " is answering you"
              : ` is answering ${running.askedBy}`}
            {waiting > 0 ? ` · ${waiting} waiting` : ""}
          </>
        ) : null}
        {closed ? (
          <span className="agent-work__closed">
            {running ? "Closed to others" : "Your agents are closed to others."}
          </span>
        ) : null}
      </span>
      <span className="agent-work__actions">
        {running ? (
          <button
            type="button"
            className="btn btn--ghost agent-work__btn"
            title="Stop the current job and drop everything waiting"
            onClick={() => agentWork.endNow()}
          >
            End now
          </button>
        ) : null}
        {closed ? (
          <button
            type="button"
            className="btn btn--ghost agent-work__btn"
            title="Take questions from others again"
            // Takes the place of an End button: ignore that button's double click.
            onClick={(event) => {
              if (event.detail < 2) agentWork.openAgain();
            }}
          >
            Open again
          </button>
        ) : (
          <button
            type="button"
            className="btn btn--ghost agent-work__btn"
            title="Finish what is running and waiting, take no new questions"
            onClick={() => agentWork.endAfterQueue()}
          >
            End after queue
          </button>
        )}
      </span>
    </div>
  );
}
