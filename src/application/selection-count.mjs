const countLines = selections => [...(selections?.values() ?? [])].reduce((total, values) => total + values.size, 0);

// Per-line selections already include the current line; do not count its alias twice.
export function selectionCounts(session) {
  let otherEvents = 0;
  for (const [,lines] of session.matchLayers ?? []) for (const [,keys] of lines) otherEvents += keys.length;
  return {
    notes: session.largeDocument?.selectedCount ?? (session.multiLineActive && (session.multiLineMode === 'notes' || session.matchMixed)
      ? countLines(session.multiLineSelection) : session.selection.size),
    events: otherEvents + (session.multiLineActive && (session.multiLineMode === 'events' || session.matchMixed)
      ? Math.max(session.eventSelection.size, countLines(session.multiEventSelection)) : session.eventSelection.size),
  };
}
