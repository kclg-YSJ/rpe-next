import test from 'node:test';
import assert from 'node:assert/strict';
import { createChart, createLine, createNote, createEvent } from '../src/core/chart.mjs';
import { createNoiseArea } from '../src/core/noise-areas.mjs';
import { captureFindSelection, searchSession } from '../src/application/chart-search.mjs';
import { EditorSession } from '../src/application/session.mjs';
import { editorHotkeys } from '../src/core/preferences.mjs';
import { validateHotkeys } from '../src/core/hotkey-settings.mjs';
import { parseLineExpression } from '../src/application/multi-line-edit.mjs';
import { visibleMatchRanges } from '../src/application/chart-find-marks.mjs';
import { findLayers } from '../src/ui/chart-find-controls.mjs';

function setup() {
  const chart = createChart();
  chart.judgeLineList.push(createLine('A'));
  chart.judgeLineList[0].notes = [createNote(2,1,120,3), createNote(1,2,120.02)];
  chart.judgeLineList[1].notes = [createNote(2,5,-120,7)];
  chart.judgeLineList[1].extended.textEvents = [createEvent('Hello HELLO','hello',3,4)];
  return new EditorSession(chart);
}

test('查找热键随原曲线键迁移并保留用户绑定', () => {
  const keys = editorHotkeys({CurveBegin:'LEFTCTRL&F',CurveEnd:'LEFTCTRL&G'});
  assert.equal(keys.ChartFind,'LEFTCTRL&F');
  assert.equal(keys.CurveBegin,'LEFTCTRL&LEFTSHIFT&F');
  assert.equal(keys.CurveEnd,'LEFTCTRL&LEFTSHIFT&G');
  assert.deepEqual(validateHotkeys(keys).issues.filter(issue=>issue.severity==='error'),[]);
  assert.equal(editorHotkeys({CurveBegin:'LEFTALT&Q'}).CurveBegin,'LEFTALT&Q');
  assert.equal(editorHotkeys({ChartFind:'',CurveBegin:'LEFTCTRL&F'}).CurveBegin,'LEFTCTRL&F');
});

test('横坐标容差、线号与长度表达式，批量写入和撤销保留所属关系', async () => {
  const session = setup(), original = session.chart;
  const query = {kind:'notes',field:'x',text:'120'};
  assert.equal((await searchSession(session,query)).total,1);
  assert.equal((await searchSession(session,{...query,tolerance:.03})).total,2);
  assert.equal((await searchSession(session,{...query,lines:[1]})).total,0);
  const byLength = { ...query, expression:true,text:'length == 2 && abs(x) > 100' };
  assert.equal((await searchSession(session,byLength)).total,2);
  await searchSession(session,byLength,{replacement:'=value*2'});
  assert.deepEqual(session.chart.judgeLineList.map(line=>line.notes[0].positionX),[240,-240]);
  assert.equal(session.history.undoStack.length,1);
  session.travel('undo'); assert.equal(session.chart,original);
  session.travel('redo'); assert.equal(session.chart.judgeLineList[1].notes[0].positionX,-240);
});

test('大小写、完整文本、字面特殊符号与单项替换',async()=>{
  const session=setup(), query={kind:'textEvents',field:'text',text:'HELLO'};
  assert.equal((await searchSession(session,{...query,exact:true,matchCase:true})).total,0);
  await searchSession(session,query,{replacement:'a.$&',only:0});
  const event=session.chart.judgeLineList[1].extended.textEvents[0];
  assert.deepEqual([event.start,event.end],['a.$& a.$&','a.$&']);
});

test('按选区和起拍改长度，非法表达式或负长度不得部分写入',async()=>{
  const session=setup(),query={kind:'Hold',field:'length',text:'2'};
  session.selection.add(0);
  const before=session.chart;
  await assert.rejects(searchSession(session,query,{replacement:'=3-beat'}));
  await assert.rejects(searchSession(session,{...query,expression:true,text:'foo > 1'}));
  assert.equal(session.chart,before);
  assert.equal(session.history.undoStack.length,0);
  await searchSession(session,{...query,selection:captureFindSelection(session)},{replacement:'1/2'});
  assert.deepEqual(session.chart.judgeLineList[0].notes[0].endTime,[1,1,2]);
  assert.deepEqual(session.chart.judgeLineList[1].notes[0].endTime,[7,0,1]);
});

test('噪域、事件层、钩定、标记、全局字段及引导线跟随',async()=>{
  const session=setup(),chart=session.chart;
  chart.markers=[{name:'test',time:1}];
  chart.blockAreaList=[{...createNoiseArea(1,4),moveXEvents:[createEvent(0,20,1,2)]}];
  chart.judgeLineList[0].eventLayers.push({rotateEvents:[{...createEvent(45,45),inst:1}]});
  chart.rpeNextGuideLines=[{...createEvent(120,120,0,4),id:'line',keepSnapped:true}];
  await searchSession(session,{kind:'noiseEvents',field:'end',text:'20'},{replacement:'42'});
  await searchSession(session,{kind:'rotateEvents',field:'start',text:'45',layer:'1'},{replacement:'90'});
  await searchSession(session,{kind:'marker',field:'name',text:'test'},{replacement:'ok'});
  await searchSession(session,{kind:'guide',field:'value',text:'120'},{replacement:'180'});
  assert.equal(session.chart.judgeLineList[0].notes[0].positionX,180);
  assert.equal(session.chart.markers[0].name,'ok');
  assert.equal(session.chart.judgeLineList[0].eventLayers[1].rotateEvents[0].end,90);
  assert.equal(session.chart.blockAreaList[0].moveXEvents[0].end,42);
});

test('着色器原生参数、跨层时间、全局事件及未识别字段保持一致',async()=>{
  const session=setup(),chart=session.chart;
  chart.effects=[{shader:'grayscale',line:1,start:[2,0,1],end:[4,0,1],vars:{amount:[createEvent(.2,.5,2,3)],power:2},privateValue:'keep'}];
  chart.globalEvents={version:1,types:{'rpen/test':{name:'Test',source:{kind:'builtin',id:'rpen',name:'RPEN'},columns:{foo:{name:'foo',events:[createEvent(2,3,0,2)]}}}}};
  const result=await searchSession(session,{kind:'paintEvents',field:'shader',text:'gray'});
  assert.equal(result.total,1);assert.equal(result.matches[0].line,1);
  await searchSession(session,{kind:'shaderParameter',field:'end',text:'0.5'},{replacement:'=value*2'});
  assert.equal(session.chart.effects[0].vars.amount[0].end,1);
  await searchSession(session,{kind:'paintEvents',field:'beat',text:'2'},{replacement:'6'});
  assert.deepEqual(session.chart.effects[0].vars.amount[0].startTime,[6,0,1]);
  assert.equal(session.chart.effects[0].privateValue,'keep');
  await searchSession(session,{kind:'global',field:'end',text:'3'},{replacement:'9'});
  assert.equal(session.chart.globalEvents.types['rpen/test'].columns.foo.events[0].end,9);
});

test('线号、起拍、层号联合筛选，容差只扩展数值，扩展层可单独指定', async()=>{
  const session=setup(), chart=session.chart;
  for (const line of chart.judgeLineList) {
    line.eventLayers.push({moveXEvents:[createEvent(10.2,20,3,4)]},{moveXEvents:[createEvent(10,21,1,2)]});
  }
  const query={kind:'moveXEvents',field:'start',text:'10',tolerance:0.2,from:2,to:3,
    lines:parseLineExpression('1:1',2,chart),layers:findLayers('0:1 2',chart)};
  const result=await searchSession(session,query,{overview:60});
  assert.equal(result.total,1);
  assert.equal(result.matches[0].line,1);
  assert.equal(result.matches[0].layer,1);
  assert.deepEqual(visibleMatchRanges(result.marks,session,1,false,600),[]);
  session.selectLine(1);
  assert.deepEqual(visibleMatchRanges(result.marks,session,0,false,600),[]);
  assert.equal(visibleMatchRanges(result.marks,session,1,false,600).length,1);
  assert.deepEqual(visibleMatchRanges(result.marks,session,1,true,600),[]);
  assert.equal((await searchSession(session,{...query,tolerance:0})).total,0);
  assert.deepEqual(findLayers('0:1 2 ext',chart),[0,1,2,'extended']);
  assert.throws(()=>findLayers('3:2',chart));
  await searchSession(session,query,{replacement:'15'});
  assert.equal(session.chart.judgeLineList[0].eventLayers[1].moveXEvents[0].start,10.2);
  assert.equal(session.chart.judgeLineList[1].eventLayers[1].moveXEvents[0].start,15);
});

test('折叠或跨页时匹配标记覆盖完整结果，按多线与拍速倍率映射，不改选择',async()=>{
  const session=setup();
  session.line.notes=Array.from({length:100},(_,index)=>createNote(1,index,50));
  session.chart.judgeLineList[1].bpmfactor=2;
  session.chart.judgeLineList[1].notes=[createNote(2,120,250,125)];
  const result=await searchSession(session,{kind:'notes',field:'x',text:'*'},{overview:200});
  assert.equal(result.matches.length,64);
  assert.equal(result.marks.groups.get('note:0').size,100);
  assert.ok(result.marks.groups.get('note:1').has(0));
  assert.ok(!visibleMatchRanges(result.marks,session,0,false,200).some(([top])=>top<100));
  session.multiLineIndices=[0,1];session.multiLineEnabled=true;
  assert.ok(visibleMatchRanges(result.marks,session,0,false,200).some(([top,height])=>top<=75 && top+height>=80));
  assert.equal(session.selection.size,0);
  assert.equal(session.history.dirty,false);
});

test('分页和过期事务不改写新内容', async()=>{
  const session=setup();
  session.line.notes=Array.from({length:6000},(_,index)=>createNote(1,index,index));
  const query={kind:'Tap',field:'x',text:'*'};
  const page=await searchSession(session,query,{offset:64});
  assert.equal(page.total,6000);assert.equal(page.matches[0].index,64);assert.equal(page.matches.length,64);
  const pending=searchSession(session,query,{replacement:'2'});
  const next={...session.chart,META:{...session.chart.META,name:'updated'}};
  session.commit('rename',next);
  await assert.rejects(pending);assert.equal(session.chart,next);
});
