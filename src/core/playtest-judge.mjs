import { previewPositionScale, previewNotePosition } from './editor-display.mjs';

const windowSeconds = .16;
export class PracticeJudge {
  constructor(scene, from, until, ratio, feedback) {
    this.scene = scene;
    this.until = until;
    this.feedback = feedback;
    this.scale = previewPositionScale(ratio);
    this.notes = scene.lines.flatMap((runtime,line) => runtime.notes
      .filter(entry => entry.start >= from && entry.start < until && !entry.note.isFake)
      .map(entry => ({entry,line,start:entry.start,finish:Math.min(until,entry.end),type:entry.note.type,count:1})))
      .sort((first,second) => first.start-second.start);
    this.reset(from);
  }
  reset(seconds) {
    this.cursor = this.notes.findIndex(item=>item.start>=seconds);
    if (this.cursor<0) this.cursor=this.notes.length;
    this.active = [];
    this.touches = new Map();
    this.hidden = new WeakSet();
    this.stats = {Perfect:0,Good:0,Bad:0,Miss:0,Early:0,Late:0,combo:0};
  }
  position(item, sample) {
    const state = sample(item.line), angle = state.rotation*Math.PI/180;
    const cosine=Math.cos(angle), sine=Math.sin(angle);
    const runtime=this.scene.lines[item.line];
    const note=previewNotePosition(runtime.noteState(item.entry,{...state,floor:item.entry.startFloor},item.start),runtime.line,this.scale);
    return { x:state.x+note.x*cosine+note.y*sine, y:-state.y+note.x*sine-note.y*cosine, cosine,sine };
  }
  distance(touch,point) {
    return Math.abs((touch.x-point.x)*point.cosine + (touch.y-point.y)*point.sine);
  }
  resolve(item, grade, point, delta, sound=true) {
    item.done=true;
    this.stats[grade]+=item.count;
    if (grade==='Bad' || grade==='Miss') this.stats.combo=0;
    else this.stats.combo+=item.count;
    if (grade==='Good') this.stats[delta<0?'Early':'Late']+=item.count;
    if (item.type!==2) this.hidden.add(item.entry.note);
    this.feedback(grade,point,item.entry.note,delta,sound && grade!=='Miss' && grade!=='Bad');
  }
  input(type,id,point,seconds,stamp) {
    if (type==='up') { this.touches.delete(id); return; }
    const previous=this.touches.get(id);
    const touch={...point,stamp,flick:previous?.flick ?? -Infinity};
    if (type==='move' && previous) {
      const distance=Math.hypot(point.x-previous.x,point.y-previous.y);
      const velocity=distance/Math.max(4,stamp-previous.stamp);
      if (distance>=5 && velocity>.6 && !previous.locked) touch.flick=seconds;
      touch.locked=previous.locked && velocity>.18;
    }
    this.touches.set(id,touch);
    this.advance(seconds,type==='down'?touch:null);
  }
  advance(seconds,press=null) {
    const sample=this.scene.sampler(seconds,this.scale);
    while (this.cursor<this.notes.length && this.notes[this.cursor].start<=seconds+windowSeconds) {
      this.active.push({...this.notes[this.cursor++]});
    }
    let candidate, best=Infinity;
    for (const item of this.active) {
      const delta=seconds-item.start;
      if (item.holding) {
        const point=this.position(item,sample);
        if ([...this.touches.values()].some(touch=>this.distance(touch,point)<145)) item.contact=seconds;
        if (seconds-item.contact>.16) this.resolve(item,'Miss',point,delta,false);
        else if (seconds>=item.finish-.08) this.resolve(item,item.holding,point,item.delta,false);
        continue;
      }
      if (delta>windowSeconds) { this.resolve(item,'Miss',this.position(item,sample),delta); continue; }
      if (item.type===1 || item.type===2) {
        if (!press) continue;
        const point=this.position(item,sample), distance=this.distance(press,point);
        const score=Math.abs(delta)+distance*.00018;
        if (distance<145 && score<best) { candidate={item,point,delta}; best=score; }
      } else {
        if (item.type===4 && delta<0) continue;
        const point=this.position(item,sample);
        for (const touch of this.touches.values()) {
          if (this.distance(touch,point)>145) continue;
          if (item.type===3) {
            if (seconds-touch.flick>.11 || delta<-.1) continue;
            touch.flick=-Infinity; touch.locked=true;
          }
          this.resolve(item,'Perfect',point,delta);
          break;
        }
      }
    }
    if (candidate) {
      const {item,point,delta}=candidate;
      const grade=Math.abs(delta)<=.08?'Perfect':Math.abs(delta)<=.14?'Good':'Bad';
      if (item.type===2 && grade!=='Bad') {
        Object.assign(item,{holding:grade,contact:seconds,delta});
        this.feedback(grade,point,item.entry.note,delta,true);
      } else this.resolve(item,grade,point,delta);
    }
    this.active=this.active.filter(item=>!item.done);
  }
  finish() {
    this.advance(this.until);
    for (const item of this.active) this.resolve(item,item.holding || 'Miss',null,item.delta,false);
    this.active=[];
  }
}
