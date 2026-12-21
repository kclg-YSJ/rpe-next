import test from 'node:test';
import assert from 'node:assert/strict';
import { ClipboardHistory } from '../src/application/clipboard-history.mjs';
import { copyObjects, deleteObjects, pasteObjects } from '../src/application/clipboard.mjs';
import { captureSelection, selectionScaleAnchor } from '../src/application/batch-edit.mjs';
import { EditorSession } from '../src/application/session.mjs';
import { createNoiseArea } from '../src/core/noise-areas.mjs';

test('噪域及内部事件支持保留、去重、固定、恢复，Esc 清空后可从历史重新选择', () => {
  const session = new EditorSession(), history = new ClipboardHistory();
  const area = { ...createNoiseArea(), editorPositionX: 88 };
  const copy = { start: 0, entries: [{ type: 'area', value: area }] };
  history.rememberNoise(session, copy);
  const first = history.activeId;
  history.pin(first);
  history.rememberNoise(session, copy);
  history.clearNoise();
  assert.equal(history.activeId, null);
  area.editorPositionX = 92;
  history.rememberNoise(session, { start: 0, entries: [{ type: 'activeIntervals', value: { startTime: [0,0,1], endTime: [1,0,1], readyFlash: .5 } }] });
  const restored = new ClipboardHistory();
  restored.restore(JSON.parse(JSON.stringify(history.entries)));
  assert.equal(restored.entries.length, 2);
  assert.equal(restored.use(session, first), false);
  assert.equal(restored.useNoise(first).entries[0].value.editorPositionX, 88);
  restored.clearUnpinned();
  assert.deepEqual(restored.entries.map(item => item.id), [first]);
});
import { createChart, createNote } from '../src/core/chart.mjs';
import { LineRuntime } from '../src/core/scene.mjs';
import { TempoMap } from '../src/core/tempo.mjs';
import { recentHits } from '../src/core/hit-effects.mjs';
import { hitParticles } from '../src/core/editor-display.mjs';
import { migratePreferences, shortcutAction } from '../src/core/preferences.mjs';
import { normalizeEditorPreferences } from '../src/platform/editor-preferences.mjs';
import { BatchControls } from '../src/ui/batch-controls.mjs';

function sessionWithNote(position = 0) {
  const chart = createChart(); chart.judgeLineList[0].notes = [createNote(1, 1, position)];
  const session = new EditorSession(chart); session.selection.add(0); copyObjects(session); return session;
}

test('fake Drag 或 Hold 离开回溯窗口后，真实音符的粒子种子和方向保持不变', () => {
  const chart = createChart(); const real = createNote(4, 0.6, 0);
  chart.judgeLineList[0].notes = [{ ...createNote(4, 0, -100), isFake: 1 }, createNote(2, 0.1, 100, 3), real, { ...createNote(2, 0, 0, 3), isFake: 1 }];
  const runtime = new LineRuntime(chart.judgeLineList[0], new TempoMap(chart.BPMList));
  const ages = [0.6, 0.7, 0.76, 0.9];
  const hits = ages.map(seconds => recentHits(runtime, seconds, -Infinity).find(hit => hit.entry.note === real));
  assert.ok(hits.every(hit => hit && hit.seed === hits[0].seed));
  for (const seconds of ages) assert.ok(recentHits(runtime, seconds, -Infinity).every(hit => !hit.entry.note.isFake));
  const directions = hits.map((hit, index) => hitParticles(ages[index] - hit.time, hit.seed, 175).map(particle => Math.atan2(particle.y, particle.x)));
  for (const direction of directions) direction.forEach((angle, index) => assert.ok(Math.abs(angle - directions[0][index]) < 1e-10));
});

test('历史记录去重、保留固定项、淘汰最早未固定项；全部固定仍可复制当前内容', () => {
  const history = new ClipboardHistory(3); const first = sessionWithNote(1); history.remember(first);
  const firstId = history.entries[0].id; history.pin(firstId);
  history.remember(sessionWithNote(2)); const secondId = history.entries[0].id;
  history.remember(sessionWithNote(3)); history.remember(sessionWithNote(4));
  assert.equal(history.entries.length, 3); assert.ok(history.entries.some(entry => entry.id === firstId));
  assert.ok(!history.entries.some(entry => entry.id === secondId));
  history.remember(first); assert.equal(history.entries[0].id, firstId); assert.equal(history.entries[0].pinned, true);
  for (const entry of history.entries) if (!entry.pinned) history.pin(entry.id);
  history.remember(sessionWithNote(5)); assert.equal(history.entries.length, 3); assert.equal(history.current.notes[0].positionX, 5);
  assert.equal(history.activeId, null);
});

test('历史组跨谱复用、独立深复制、当前清空不删除记录，也不影响谱面撤销栈', () => {
  const history = new ClipboardHistory(); const source = sessionWithNote(100);
  source.eventSelection.add('moveXEvents:0'); copyObjects(source); history.remember(source);
  const id = history.entries[0].id; const target = new EditorSession();
  history.attach(target); assert.equal(target.clipboard.length, 1); assert.equal(target.eventClipboard.length, 1);
  history.clearCurrent(target); assert.equal(target.clipboard.length, 0); assert.equal(target.clipboardVisible, false);
  assert.equal(history.entries.length, 1); assert.equal(target.history.undoStack.length, 0);
  history.use(target, id); target.clipboard[0].positionX = 333;
  assert.equal(history.entries[0].notes[0].positionX, 100);
  history.use(target, id); pasteObjects(target, 8);
  assert.equal(target.notes[0].positionX, 100); assert.equal(target.history.undoStack.length, 1);
  history.remove(id); assert.equal(history.entries.length, 0); assert.equal(target.clipboard.length, 1);
});

test('关闭历史只停止记录，普通剪贴板继续可用；恢复数据不覆盖加载期间的编辑', () => {
  const history = new ClipboardHistory(); history.remember(sessionWithNote(100));
  const saved = structuredClone(history.entries); history.enabled = false; history.remember(sessionWithNote(200));
  assert.equal(history.entries.length, 1); assert.equal(history.current.notes[0].positionX, 200);
  assert.equal(history.use(new EditorSession(), saved[0].id), false);
  const restored = new ClipboardHistory(); restored.restore(saved); assert.deepEqual(restored.entries, saved);
  saved[0].notes[0].positionX = 999; assert.equal(restored.entries[0].notes[0].positionX, 100);
  restored.remember(sessionWithNote(300)); restored.restore(saved); assert.equal(restored.entries[0].notes[0].positionX, 300);
  restored.pin(restored.entries[1].id); restored.clearUnpinned(); assert.equal(restored.entries.length, 1);
  assert.equal(normalizeEditorPreferences({ clipboardHistory: false }).clipboardHistory, false);
});

test('删除混合选择不覆盖剪贴板，所有物件一步撤销', () => {
  const session = sessionWithNote(); session.eventSelection.add('moveXEvents:0');
  const original = session.chart; const clipboard = session.clipboard;
  assert.equal(deleteObjects(session), 2); assert.equal(session.notes.length, 0);
  assert.equal(session.line.eventLayers[0].moveXEvents.length, 0); assert.equal(session.clipboard, clipboard);
  assert.equal(session.history.undoStack.length, 1); session.travel('undo'); assert.equal(session.chart, original);
});

test('剪贴板历史与普通粘贴共用 Ctrl+V，由长按区分，不冲突保持时间粘贴', () => {
  const preferences = migratePreferences();
  assert.equal(preferences.hotkeys.ClipboardHistory, 'LEFTCTRL&V');
  assert.equal(shortcutAction({ key: 'v', ctrlKey: true }, preferences), 'Paste');
  assert.equal(shortcutAction({ key: 'v', ctrlKey: true, shiftKey: true }, preferences), 'KeepTimePaste');
});

test('物件组名称可持久化，重复复制保留名称，改名不改变当前剪贴板', () => {
  const history = new ClipboardHistory(); const session = sessionWithNote(100); history.remember(session);
  const id = history.entries[0].id; const current = structuredClone(history.current);
  history.rename(id, '  开场音符  '); assert.equal(history.entries[0].name, '开场音符');
  history.remember(session); assert.equal(history.entries.length, 1); assert.equal(history.entries[0].name, '开场音符');
  const restored = new ClipboardHistory(); restored.restore(history.entries);
  assert.equal(restored.entries[0].name, '开场音符'); assert.deepEqual(history.current, current);
  history.rename(id, '长'.repeat(60)); assert.equal(history.entries[0].name.length, 40);
  history.rename(id, ' '); assert.equal(history.entries[0].name, '');
});

test('缩放轴和实际锚点一致，仅在缩放拖动期间出现，取消立即移除', () => {
  const session = sessionWithNote(-200); session.insertNotes([createNote(1, 4, 100)]); session.selection = new Set([0, 1]);
  const snapshot = captureSelection(session);
  assert.equal(selectionScaleAnchor(snapshot), -50); assert.equal(selectionScaleAnchor(snapshot, 1), -200); assert.equal(selectionScaleAnchor(snapshot, 2), 100);
  const controls = Object.create(BatchControls.prototype);
  const button = { style: {} }; const canvas = { clientHeight: 600 };
  controls.active = { session, snapshot, kind: 'note-scale', button, canvas, factor: 1, start: { x: 100, y: 200 }, point: { x: 120, y: 200 }, unit: 1, startBeat: 0, startX: 100, area: 'notes' };
  controls.timeline = { tempo: new TempoMap(session.chart.BPMList), origin: 0, scale: 500, division: 4, positionAt: value => value, changed() {} };
  controls.groups = new Map([['notes', { hint: {} }]]); controls.anchorMode = 0; controls.returnBall = () => {};
  controls.update(); assert.equal(controls.timeline.scaleAxis, -50);
  controls.anchorMode = 1; controls.update(); assert.equal(controls.timeline.scaleAxis, -200);
  controls.active.kind = 'note-move'; controls.update(); assert.equal(controls.timeline.scaleAxis, null);
  controls.active.kind = 'note-scale'; controls.update(); controls.cancel();
  assert.equal(controls.timeline.scaleAxis, null); assert.equal(controls.timeline.bulkPreview, null);
});
