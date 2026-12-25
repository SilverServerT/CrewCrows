import { useEffect, useState } from "react";
import crow from "../assets/brand/lost-connection.webp";
import { LOST_HOLD_MS } from "../lib/linkHealth";

/** Covers a frozen picture while its owner has time to come back. */
export function LostConnection({ name, since }: { name: string; since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const left = Math.max(0, Math.ceil((since + LOST_HOLD_MS - now) / 1000));
  return (
    <div className="lost-connection">
      <img src={crow} alt="" />
      <p>
        <strong>{name}</strong> lost connection
        {left > 0 ? (
          <span className="lost-connection__left" aria-hidden="true">
            {left} s
          </span>
        ) : null}
      </p>
    </div>
  );
}
