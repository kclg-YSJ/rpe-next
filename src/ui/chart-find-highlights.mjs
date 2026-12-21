import { visibleMatchRanges } from '../application/chart-find-marks.mjs';
import { compileChartSearch } from '../core/chart-search.mjs';

const purple = '#be8bff';

function decoratePanels(groups, session) {
  const highlighted = new Set();
  const hosts = [];
  const observer = new MutationObserver(refresh);
  const controlLines = new Set([...groups.keys()].filter(key => key.startsWith('control:')).map(key => Number(key.split(':')[1])));
  const lineMatch = index => groups.get('line')?.has(index) || controlLines.has(index);
  function watch(selector, render) {
    const host = document.querySelector(selector);
    if (!host) return;
    hosts.push(() => render(host));
    observer.observe(host, { childList: true, subtree: true });
  }
  function mark(node) {
    node.classList.add('find-object-match');
    highlighted.add(node);
  }
  function clear() {
    for (const node of highlighted) node.classList.remove('find-object-match');
    highlighted.clear();
  }
  function refresh() {
    clear();
    for (const render of hosts) render();
  }
  if (groups.has('marker')) watch('#timeline-markers',host => {
    let visible = 0;
    for (const [index, marker] of (session.chart.markers ?? []).entries()) {
      if (!Number.isFinite(Number(marker?.time)) || !String(marker?.name ?? '').trim()) continue;
      if (groups.get('marker').has(index) && host.children[visible]) mark(host.children[visible]);
      visible++;
    }
  });
  if (groups.has('bpm')) watch('#bpm-editor',host => {
    for (const row of host.querySelectorAll('.bpm-row')) if (groups.get('bpm').has(Number(row.dataset.bpmIndex))) mark(row);
  });
  if (groups.has('line') || controlLines.size) {
    watch('#line-select',host => {
      for (const option of host.options) if (lineMatch(Number(option.value))) mark(option);
      if (lineMatch(session.lineIndex)) mark(host);
    });
    watch('[data-panel="lines"]',host => {
      for (const button of host.querySelectorAll('[data-find-line]')) if (lineMatch(Number(button.dataset.findLine))) mark(button);
    });
  }
  refresh();
  return () => { observer.disconnect(); clear(); };
}

function outline(paint, left, top, width, height, selected) {
  paint.save();
  paint.globalAlpha = 1;
  paint.lineWidth = selected ? 1.5 : 2;
  paint.strokeStyle = purple;
  paint.strokeRect(left, top, width, height);
  paint.fillStyle = '#bc80ff32';
  paint.fillRect(left, top, width, height);
  paint.restore();
}

export function createFindHighlights(context, marks, query) {
  const { session, timeline, noise, globalEvents } = context;
  const { groups, guides } = marks;
  let bandCache, pageGeneration, diskMatches;
  const disk = session.largeDocument;
  const diskSearch = disk && compileChartSearch(query);
  const picked = new Map(query.selection?.notes ?? []);
  function indexPage() {
    diskMatches = new Map();
    pageGeneration = disk.pageGeneration;
    for (const [line, data] of session.chart.judgeLineList.entries()) {
      if (!data.notes?.length) continue;
      const visit = diskSearch.matcher({family:'notes',line});
      if (!visit) continue;
      const indices = new Set();
      data.notes.forEach((note,index) => {
        const ref = note._rpenLargeRef;
        if (!ref) return;
        const count = query.selection ? query.selection.token ? ref.selected : picked.get(ref.id) : ref.count;
        if (count && visit(note,ref.id,count)) indices.add(index);
      });
      diskMatches.set(line,indices);
    }
  }
  function note(paint, line, index, horizontal, head, tail, width, scale, selected) {
    if (disk && pageGeneration !== disk.pageGeneration) indexPage();
    if (!(disk ? diskMatches.get(line) : groups.get('note:' + line))?.has(index)) return;
    const padding = selected ? 6 : 3;
    const halfHeight = Math.max(3,4*scale) + padding;
    outline(paint, horizontal - width/2 - padding, Math.min(head,tail) - halfHeight,
      width + padding*2, Math.abs(tail-head) + halfHeight*2, selected);
  }
  function events() {
    const global = globalEvents.active;
    const target = global ? globalEvents.timeline : timeline;
    if (!global && (noise.active || target.notesOnly || target.noteView || session.multiLineActive && session.multiLineMode === 'notes')) return;
    const canvas = global ? globalEvents.canvas : target.eventsCanvas;
    const paint = canvas.getContext('2d');
    const channel = target.extended ? 'extended' : target.layer;
    for (const rect of target.eventRects) {
      const line = rect.lineIndex ?? session.lineIndex;
      const key = global ? rect.type : line + ':' + channel + ':' + rect.type;
      if (!groups.get(key)?.has(rect.index)) continue;
      outline(paint,rect.x-1,rect.y-1,rect.width+2,Math.max(5,rect.height+2),false);
    }
  }
  function areas() {
    const paint = noise.canvas.getContext('2d');
    for (const rect of noise.rects) {
      const key = rect.type ? noise.selected + ':' + rect.type : 'area';
      if (groups.get(key)?.has(rect.index)) outline(paint,rect.x-1,rect.y-1,rect.width+2,rect.height+2,false);
    }
  }
  function strip(paint, width, height, layer, extended, duration) {
    const lines = session.multiLineActive ? session.multiLineIndices.join(',') : String(session.lineIndex);
    const key = [lines,layer,extended,height,duration].join('|');
    if (bandCache?.key !== key) bandCache = { key, ranges:visibleMatchRanges(marks,session,layer,extended,height,duration) };
    paint.save();
    paint.fillStyle = purple; paint.globalAlpha = .94;
    for (const [top,size] of bandCache.ranges) paint.fillRect(width*.27,top,width*.46,size);
    paint.restore();
  }
  return { note, events, areas, strip, guides, dispose: decoratePanels(groups,session) };
}
