/**
 * Who sent something. A message says a name itself; the connection it came on
 * has a name too, the one everybody sees in the member list. Both are chosen by
 * the sender, but a message can no longer show another name than its member.
 */

/** Length limit of the names in our messages. */
const NAME_MAX_LENGTH = 64;

/** VDO.Ninja writes these three signs of a name as HTML. */
function readable(label: string): string {
  return label.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
}

/** VDO.Ninja may change spaces and signs in a name, so those don't count. */
function comparable(name: string): string {
  const plain = name.normalize("NFKC").toLowerCase();
  return plain.replace(/[^\p{L}\p{N}]/gu, "") || plain.trim();
}

/**
 * The name to show: what the message says when it fits the connection, else the
 * connection's own. Without a named connection (its details come a moment after
 * joining, and older VDO events name none) the message is all there is.
 */
export function speakerName(claimed: string, connection: string | undefined): string {
  const known = readable(connection ?? "").trim().slice(0, NAME_MAX_LENGTH);
  if (!known || comparable(readable(claimed)) === comparable(known)) {
    return readable(claimed);
  }
  return known;
}

/** Only our own echo is ours: it names no connection. */
export function isOwnMessage(
  message: { from: string; sender?: string },
  selfName: string,
): boolean {
  return message.from === selfName && !message.sender;
}
