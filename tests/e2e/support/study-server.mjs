// One learner's study state as the database keeps it, for the specs that use two devices:
// merge_study_state (one document, newest time per key, sets item by item) and, since v85,
// merge_study_items (a row an item; a device gets what changed after its cursor).
const newer = (a, b) => !a || b.t > a.t || (b.t === a.t && JSON.stringify(b.v ?? null) > JSON.stringify(a.v ?? null));

export function createStudyServer() {
  const server = { doc: {}, rows: new Map(), stamp: 0 };
  server.merge = (changes) => {
    const now = Date.now();
    for (const [key, entry] of Object.entries(changes || {})) {
      const t = Math.min(entry.t, now);
      if (entry.s) {
        const items = { ...(server.doc[key]?.s || {}) };
        for (const [id, item] of Object.entries(entry.s)) {
          const next = { t: Math.min(item.t, now), v: item.v ?? null };
          if (newer(items[id], next)) items[id] = next;
        }
        server.doc[key] = { t: Math.max(t, server.doc[key]?.t || 0), s: items };
      } else if (newer(server.doc[key], { t, v: entry.v ?? null })) {
        server.doc[key] = { t, v: entry.v ?? null };
      }
    }
    return { doc: server.doc, now };
  };
  server.item = (kind, item) => server.rows.get(`${kind} ${item}`);
  server.mergeItems = ({ p_changes: changes = {}, p_since: since = 0 }) => {
    const now = Date.now();
    const stamp = Math.max(now, server.stamp + 1);
    for (const [kind, { s }] of Object.entries(changes)) {
      for (const [item, { t, v = null }] of Object.entries(s)) {
        const next = { kind, item, t: Math.min(t, now), v, stamp };
        if (!newer(server.item(kind, item), next)) continue;
        server.rows.set(`${kind} ${item}`, next);
        server.stamp = stamp;
      }
    }
    const doc = {};
    for (const row of server.rows.values()) {
      if (row.stamp > since && row.stamp !== stamp) (doc[row.kind] ||= { t: row.t, s: {} }).s[row.item] = { t: row.t, v: row.v };
    }
    return { doc, now, cursor: server.stamp };
  };
  return server;
}
