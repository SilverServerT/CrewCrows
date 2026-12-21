import { config, type Channel } from "../config";
import type { VdoPeer } from "../lib/vdo";

type Props = {
  channels: Channel[];
  activeChannelId: string | null;
  peers: VdoPeer[];
  selfName: string;
  onSelectChannel: (channel: Channel) => void;
  onSignOut: () => void;
};

export function Sidebar({
  channels,
  activeChannelId,
  peers,
  selfName,
  onSelectChannel,
  onSignOut,
}: Props) {
  return (
    <aside className="sidebar">
      <header className="sidebar__header">
        <h1 className="sidebar__brand">{config.serverName}</h1>
        <p className="sidebar__you">Signed in as {selfName}</p>
      </header>

      <div className="sidebar__section">
        <h2 className="sidebar__label">Channels</h2>
        <ul className="channel-list">
          {channels.map((channel) => {
            const active = channel.id === activeChannelId;
            return (
              <li key={channel.id}>
                <button
                  type="button"
                  className={`channel ${active ? "channel--active" : ""}`}
                  onClick={() => onSelectChannel(channel)}
                >
                  <span className="channel__glyph" aria-hidden>
                    {channel.mode === "voice" ? "◎" : "◉"}
                  </span>
                  <span className="channel__name">{channel.name}</span>
                  <span className="channel__mode">
                    {channel.mode === "voice" ? "voice" : "cam"}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="sidebar__section sidebar__section--grow">
        <h2 className="sidebar__label">In channel</h2>
        {activeChannelId ? (
          <ul className="member-list">
            <li className="member member--self">{selfName} (you)</li>
            {peers.map((peer) => (
              <li key={peer.uuid} className="member">
                {peer.label || peer.streamID || "Peer"}
              </li>
            ))}
          </ul>
        ) : (
          <p className="sidebar__hint">Join a channel to see who’s here.</p>
        )}
      </div>

      <footer className="sidebar__footer">
        <button type="button" className="btn btn--ghost" onClick={onSignOut}>
          Sign out
        </button>
      </footer>
    </aside>
  );
}
