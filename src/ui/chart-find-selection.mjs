import { collectMatches, matchCount, applyTimelineMatches, resetMatchSelection } from '../application/match-selection.mjs';

export async function selectMatches(context, marks, query, all, signal) {
  const { session, timeline, noise, globalEvents, guide, activate, invalidate } = context;
  const mode = noise.active ? 'noise' : globalEvents.active ? 'global' : 'timeline';
  const selected = collectMatches(session,timeline,marks,all,mode,noise.selected);
  const count = matchCount(selected);
  const { notes, layers, areas, noiseEvents, global, guides, lines, diskLines } = selected;
  if (!count && !diskLines.length) return 0;
  signal.throwIfAborted();
  context.exitPreview();
  const disk = session.largeDocument;
  const install = matchedLines => {
    if (noise.active) noise.close();
    if (globalEvents.active) globalEvents.close();
    guide.clear();
    timeline.cancelPlacement();
    if (disk) disk.logicalSelection = null;
    resetMatchSelection(session);
    if (layers.size && !notes.size && !matchedLines.length && timeline.notesOnly) document.querySelector('#notes-only')?.click();
    applyTimelineMatches(session,timeline,selected,matchedLines);
  };
  if (diskLines.length) {
    const quantity = await disk.selectMatches({...query, lines:diskLines},signal,install);
    if (quantity || !count) return count + quantity;
  }
  install([]);
  if (notes.size || layers.size) {
    session.notify();
  } else if (areas.size || noiseEvents.size) {
    context.openNoise();
    const area = areas.size ? areas.values().next().value : noiseEvents.keys().next().value;
    noise.selected = area; noise.pending = null; noise.event = null;
    noise.selection = areas.size ? new Set([...areas].map(index=>'area:' + index)) : noiseEvents.get(area);
    if (!areas.size && noise.selection.size === 1) {
      const [type,index] = [...noise.selection][0].split(':');
      noise.event = { type, index:Number(index) };
    }
    activate('noise-properties'); noise.areaList.reveal(area); noise.render();
  } else if (global.size) {
    context.openGlobal();
    globalEvents.document.editor.eventSelection = global;
    globalEvents.document.notify(); globalEvents.sync();
  } else if (guides.size) {
    guide.select(guides.values().next().value);
  } else {
    session.notify();
    if (lines.size) activate('lines');
    else if (marks.groups.has('bpm')) activate('bpm');
  }
  invalidate();
  return count;
}
