import type { Crew } from "../lib/crews";
import type { ChannelUnread } from "../lib/chatRead";
import crewLogo from "../assets/brand/crew-server-logo.webp";

type Props = {
  crews: Crew[];
  activeCrewId: string;
  /** Aggregate unread count + mention count per crew id (non-active tiles). */
  crewUnread?: Record<string, ChannelUnread>;
  onSwitchCrew: (crewId: string) => void;
  onOpenServerSettings: () => void;
};

export function SidebarCrews({
  crews,
  activeCrewId,
  crewUnread,
  onSwitchCrew,
  onOpenServerSettings,
}: Props) {
  return (
    <div className="sidebar__section">
      <div className="sidebar__section-head">
        <h2 className="sidebar__label">Crews</h2>
        <button
          type="button"
          className="section-add-btn"
          onClick={onOpenServerSettings}
        >
          Server settings
        </button>
      </div>
      <div className="crew-tiles">
        {crews.map((c) => {
          const isActive = c.id === activeCrewId;
          const unread = crewUnread?.[c.id];
          const unreadCount =
            !isActive && unread && unread.count > 0 ? unread.count : 0;
          const mentionCount =
            unreadCount > 0 && unread && unread.mentions > 0
              ? unread.mentions
              : 0;
          const unreadAria =
            unreadCount > 0
              ? `, ${unreadCount} unread message${unreadCount === 1 ? "" : "s"}${
                  mentionCount > 0
                    ? `, ${mentionCount} mention${mentionCount === 1 ? "" : "s"}`
                    : ""
                }`
              : "";
          return (
            <button
              key={c.id}
              type="button"
              className={`crew-tile${isActive ? " crew-tile--active" : ""}`}
              onClick={() => onSwitchCrew(c.id)}
              aria-current={isActive ? "true" : undefined}
              aria-label={`${c.name}${unreadAria}`}
              title={
                isActive
                  ? `${c.name} (current)`
                  : `Switch to ${c.name}${unreadAria}`
              }
            >
              <img
                className="crew-logo"
                src={crewLogo}
                alt=""
                aria-hidden="true"
                draggable={false}
              />
              {unreadCount > 0 ? (
                <span
                  className={`crew-tile__unread${mentionCount > 0 ? " crew-tile__mention" : ""}`}
                  aria-hidden="true"
                >
                  {mentionCount > 0
                    ? "@"
                    : unreadCount > 99
                      ? "99+"
                      : unreadCount}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
