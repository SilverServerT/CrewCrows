type Input = {
  people: readonly { label?: string }[];
  ownAgents: readonly { handle: string }[];
  sharedAgents: readonly { handle: string; owner: string }[];
  selfName: string;
};

/** Names the @ list offers. A name two of them share is offered with its owner too. */
export function mentionNames({ people, ownAgents, sharedAgents, selfName }: Input): string[] {
  const names: Array<{ name: string; owner?: string }> = [
    { name: "crows" },
    ...people
      .map((p) => p.label)
      .filter((label): label is string => Boolean(label))
      .map((name) => ({ name })),
    ...ownAgents.map((a) => ({
      name: a.handle,
      owner: selfName,
    })),
    ...sharedAgents.map((s) => ({
      name: s.handle,
      owner: s.owner,
    })),
  ];
  const counts = new Map<string, number>();
  for (const n of names) {
    const k = n.name.toLowerCase();
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const pushName = (value: string) => {
    const k = value.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push(value);
  };
  for (const n of names) {
    pushName(n.name);
    if ((counts.get(n.name.toLowerCase()) ?? 0) > 1 && n.owner) {
      pushName(`${n.name}@${n.owner}`);
    }
  }
  return out;
}
