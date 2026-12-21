import test from 'node:test';
import assert from 'node:assert/strict';
import { createChart,createLine,createEvent,createNote } from '../src/core/chart.mjs';
import { EditorSession } from '../src/application/session.mjs';
import { captureFindSelection,searchSession } from '../src/application/chart-search.mjs';
import { selectMatches } from '../src/ui/chart-find-selection.mjs';
import { captureSelection,editCapturedSelection,commitSelectionEdit } from '../src/application/batch-edit.mjs';
import { selectionCounts } from '../src/application/selection-count.mjs';
import { showMatchLayer } from '../src/application/selection-history.mjs';
import { copyObjects,deleteObjects,pasteObjects } from '../src/application/clipboard.mjs';

function setup() {
  const chart=createChart();
  chart.judgeLineList.push(createLine('second'),createLine('third'));
  for (const [line,entry] of chart.judgeLineList.entries()) {
    entry.notes=Array.from({length:75},(_,index)=>createNote(1,index,42));
    entry.eventLayers=[0,1].map(layer=>({moveXEvents:[createEvent(10*line+layer,42,1,4)]}));
    entry.extended.textEvents=[createEvent('42','42',1,3)];
  }
  const session=new EditorSession(chart);
  const timeline={layer:0,extended:false,cancelPlacement(){}};
  const context={session,timeline,noise:{active:false},globalEvents:{active:false},guide:{clear(){}},activate(){},invalidate(){},exitPreview(){}};
  const select=async(kind,all=true)=>{
    const query={kind,field:'auto',text:'*'};
    const {marks}=await searchSession(session,query,{overview:100});
    return selectMatches(context,marks,query,all,new AbortController().signal);
  };
  return {session,timeline,select};
}

test('匹配项多选按当前线、当前多线列表和完整结果选择，超出首屏且不写入谱面',async()=>{
  const {session,select}=setup();
  assert.equal(await select('Tap',false),75);
  assert.equal(session.selection.size,75);
  session.multiLineIndices=[2,0]; session.setMultiLineEnabled(true);
  assert.equal(await select('Tap',false),150);
  assert.deepEqual([...session.multiLineSelection.keys()],[0,2]);
  assert.equal(await select('Tap'),225);
  assert.equal(captureSelection(session).notes.length,225);
  assert.deepEqual(session.multiLineIndices,[2,0,1]);
  assert.equal(session.history.dirty,false);
  assert.equal(session.history.undoStack.length,0);
});

test('只选当前层时排除其他事件层与扩展层，切层后按真实归属编辑',async()=>{
  const {session,timeline,select}=setup();
  session.multiLineIndices=[2,0]; session.setMultiLineEnabled(true,'events');
  assert.equal(await select('events',false),2);
  assert.equal(captureSelection(session).events.length,2);
  timeline.extended=true;
  assert.equal(await select('events',false),2);
  assert.ok(captureSelection(session).events.every(entry=>entry.type==='textEvents'));
  assert.equal(await select('moveXEvents'),6);
  assert.equal(selectionCounts(session).events,6);
  assert.equal((await searchSession(session,{kind:'events',text:'*',selection:captureFindSelection(session)})).total,6);
  assert.ok(showMatchLayer(session,1));session.eventLayer=1;session.notify();
  const snapshot=captureSelection(session);
  assert.equal(snapshot.events.length,6);
  const change=editCapturedSelection(snapshot,{event:current=>({...current,start:current.start+100})});
  commitSelectionEdit(session,change,'edit');
  const values=()=>session.chart.judgeLineList.flatMap(line=>line.eventLayers.map(layer=>layer.moveXEvents[0].start));
  assert.deepEqual(values(),[100,101,110,111,120,121]);
  session.travel('undo');assert.deepEqual(values(),[0,1,10,11,20,21]);
  assert.equal(selectionCounts(session).events,6);
  session.travel('redo');assert.deepEqual(values(),[100,101,110,111,120,121]);
});

test('跨层同下标事件复制、删除、撤销和粘贴不串层',async()=>{
  const {session,select}=setup();
  await select('moveXEvents');
  assert.equal(copyObjects(session),6);
  assert.equal(deleteObjects(session),6);
  assert.ok(session.chart.judgeLineList.every(line=>line.eventLayers.every(layer=>!layer.moveXEvents.length)));
  session.travel('undo');
  assert.equal(captureSelection(session).events.length,6);
  pasteObjects(session,10);
  for(const [line,entry] of session.chart.judgeLineList.entries()) for(const [layer,events] of entry.eventLayers.entries()){
    assert.equal(events.moveXEvents.length,2);
    assert.equal(events.moveXEvents[1].start,10*line+layer);
  }
});

test('混合选区可作为后续查找范围，普通选择替换旧范围',async()=>{
  const {session,select}=setup();
  await select('all');
  assert.deepEqual(selectionCounts(session),{notes:225,events:9});
  assert.equal(captureSelection(session).events.length,9);
  const selected=captureFindSelection(session);
  assert.equal((await searchSession(session,{kind:'all',text:'*',selection:selected})).total,238);
  session.selectLine(1);
  assert.equal(session.matchLayers,null);
});
