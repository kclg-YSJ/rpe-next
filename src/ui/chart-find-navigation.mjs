import { GUIDE_LINES_KEY } from '../core/guide-lines.mjs';
import { t } from '../i18n.mjs';

export async function locateFindMatch(context, hit, preserve) {
  const { session, timeline, globalEvents, noise, guide, activate, seek, invalidate } = context;
  const { family, line, type, index, beat } = hit;
  context.exitPreview();
  if (noise.active && !['area','noiseEvents'].includes(family)) noise.close();
  if (globalEvents.active && family !== 'global') globalEvents.close();
  if (family === 'area' || family === 'noiseEvents') {
    if (!noise.active) context.openNoise();
    const area = hit.area ?? index;
    if (!preserve) noise.select(area, hit.area === undefined ? null : { type, index });
    noise.areaList.reveal(area); seek(beat,1);
  } else if (family === 'global') {
    if (!globalEvents.active) context.openGlobal();
    const column = globalEvents.document.columns.find(item => item.type.id === hit.globalType && item.column.id === hit.globalColumn);
    if (column && !preserve) {
      globalEvents.document.editor.eventSelection = new Set([column.key + ':' + index]);
      globalEvents.document.notify();
      globalEvents.sync();
      const bounds = globalEvents.geometry[globalEvents.document.columns.indexOf(column)];
      if (bounds) globalEvents.canvas.parentElement.scrollLeft = Math.max(0,bounds.left - 32);
    }
    seek(beat,1);
  } else if (family === 'guide') {
    if (!preserve) guide.select(session.chart[GUIDE_LINES_KEY][index].id);
    seek(beat,session.line?.bpmfactor ?? 1);
  } else if (family === 'marker') context.seekSeconds(hit.time);
  else if (family === 'bpm') { seek(beat,1); activate('bpm'); }
  else {
    const area = family === 'events' || family === 'shaderParameter' ? 'events' : 'notes';
    if (!preserve) {
      if (session.multiLineActive && (!session.isTargetLine(line) || session.multiLineMode !== area)) session.setMultiLineEnabled(false);
      if (area === 'events') {
        timeline.extended = Boolean(hit.extended);
        if (hit.layer != null) timeline.layer = session.eventLayer = hit.layer;
        if (timeline.notesOnly) document.querySelector('#notes-only').click();
      }
      session.selectLine(line);
    }
    if (beat !== undefined) seek(beat,session.chart.judgeLineList[line].bpmfactor ?? 1);
    const disk = session.largeDocument;
    let noteIndex = index;
    if (family === 'notes' && disk) {
      await disk.reading;
      if (disk.disposed || !context.current()) return;
      await disk.ensurePage(context.range());
      if (disk.disposed || !context.current()) return;
      noteIndex = disk.locations.get(index)?.index;
      if (noteIndex === undefined) throw Error(t('find.changed'));
    }
    if (session.multiLineActive && timeline.panelCount(area) > 1) {
      const canvas = area === 'events' ? timeline.eventsCanvas : timeline.notesCanvas;
      timeline.multiLineScroll[area] = timeline.panelIndex(line,area) * timeline.panelStride(canvas.clientWidth,area);
    }
    if (!preserve && (family === 'notes' || area === 'events')) {
      session.multiLineSelection.clear(); session.multiEventSelection.clear();
      session.selection.clear(); session.eventSelection.clear(); session.multiSelectionIntent = null;
      session.focus = area;
      if (area === 'events') {
        session.eventSelection = new Set([family === 'shaderParameter' ? 'paintEvents:' + hit.effectIndex : type + ':' + index]);
        if (session.multiLineActive) session.multiEventSelection.set(line,session.eventSelection);
      } else {
        session.selection = new Set([noteIndex]);
        if (session.multiLineActive) session.multiLineSelection.set(line,session.selection);
      }
      session.notify();
    }
    if (family === 'notes') {
      const note = session.chart.judgeLineList[line].notes[noteIndex];
      const horizontal = timeline.noteHorizontal(note.positionX,line);
      if (horizontal < 12 || horizontal > timeline.notesCanvas.clientWidth - 12) {
        const camera = document.querySelector('#camera-x');
        camera.value = note.positionX; camera.dispatchEvent(new Event('change',{ bubbles:true }));
      }
    }
    if (family === 'line' || family === 'control') activate('lines');
  }
  invalidate();
}
