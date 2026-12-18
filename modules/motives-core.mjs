// Hidden motives — pure data layer. No DOM, API calls, or host events.
// Scope and source fingerprint must be verified by the host coordinator before committing.
const copy = x => JSON.parse(JSON.stringify(x));
const idOk = x => typeof x === 'string' && x.length > 0 && x.length <= 2000;
const str = x => typeof x === 'string' ? x.trim() : '';
const need = (ok, text) => { if (!ok) throw new Error(text); };
const closed = s => s === 'done' || s === 'failed';
const validStatus = s => s === 'active' || closed(s);
export const emptyMotives = () => ({version:1,goals:[],journal:[]});
export const validPropensity = n => Number.isInteger(n) && n >= 0 && n <= 100;
export function goalProbability(n) { need(validPropensity(n),'Некорректная склонность.'); return 2+48*(n/100)**2; }
const sameScope = (a,b) => a.world === b.world && a.story === b.story;
const ownerExists = (worlds,g) => worlds.some(w=>w.id===g.world && w.npcs.some(n=>n.id===g.npcId));
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
function cleanIntent(i, archival=false) {
  need(i && idOk(i.id) && str(i.text) && str(i.criterion),'Некорректное намерение.');
  const status = i.status;
  need(archival ? closed(status)||status==='superseded' : status==='active','Некорректное состояние намерения.');
  return {id:i.id,text:str(i.text),criterion:str(i.criterion),tactic:str(i.tactic),conditions:str(i.conditions),status,...(archival?{result:str(i.result)}:{})};
}
function cleanGoal(g) {
  need(g && [g.id,g.world,g.story,g.npcId].every(idOk) && str(g.text) && validStatus(g.status),'Некорректная цель.');
  const intent=g.intent==null?null:cleanIntent(g.intent), archive=Array.isArray(g.archive)?g.archive.map(i=>cleanIntent(i,true)):[];
  need(!intent||g.status==='active','Завершённая цель не может иметь активное намерение.');
  const ids=[...archive.map(i=>i.id),...(intent?[intent.id]:[])];
  need(new Set(ids).size===ids.length,'Повтор намерения.');
  return {id:g.id,world:g.world,story:g.story,npcId:g.npcId,text:str(g.text),status:g.status,intent,archive,created:Number.isFinite(g.created)?g.created:0};
}
function checkLimits(goals) {
  const ids=new Set(), counts=new Map();
  for(const g of goals){need(!ids.has(g.id),'Повтор цели.');ids.add(g.id);if(g.status==='active'){const k=JSON.stringify([g.world,g.story,g.npcId]);const n=(counts.get(k)||0)+1;need(n<=3,'Не более трёх активных целей.');counts.set(k,n);}}
}
function cleanSource(s){need(s && Number.isInteger(s.index) && s.index>=0 && idOk(s.fingerprint),'Некорректный источник изменения.');return {index:s.index,fingerprint:s.fingerprint,...(idOk(s.prefix)?{prefix:s.prefix}:{})};}
export function cleanMotives(raw,worlds) {
  if(raw==null)return emptyMotives();
  need(raw.version===1&&Array.isArray(raw.goals)&&Array.isArray(raw.journal),'Неподдерживаемые данные скрытых мотивов.');
  const goals=raw.goals.map(cleanGoal).filter(g=>ownerExists(worlds,g)); checkLimits(goals);
  const journal=raw.journal.map(j=>{
    need(j && idOk(j.world)&&idOk(j.story)&&Array.isArray(j.undo),'Некорректный журнал мотивов.');
    const source=cleanSource(j.source);
    const undo=j.undo.map(u=>{
      need(u && idOk(u.id),'Некорректная запись отката.');
      if(u.kind==='memory')return {kind:'memory',id:u.id};
      if(u.kind==='basis'){need(idOk(u.npcId)&&str(u.basis)&&str(u.evidence),'Некорректное основание.');return {kind:'basis',id:u.id,npcId:u.npcId,basis:str(u.basis),evidence:str(u.evidence),...(u.channel==='offscreen'?{channel:'offscreen'}:{})};}
      need(u.kind==='goal'&&idOk(u.npcId),'Некорректная операция отката.');
      const before=u.before==null?null:cleanGoal(u.before);
      need(!before||(before.id===u.id&&before.npcId===u.npcId&&sameScope(before,j)),'Чужая цель в журнале.');
      // Compact entries retain only the archived prefix length; legacy entries retain their full snapshot.
      const compact=u.archiveLength!==undefined;
      need(!compact||(before&&before.archive.length===0&&Number.isSafeInteger(u.archiveLength)&&u.archiveLength>=0),'Некорректная длина архива отката.');
      return {kind:'goal',id:u.id,npcId:u.npcId,before,...(compact?{archiveLength:u.archiveLength}:{})};
    }).filter(u=>u.kind==='memory'||ownerExists(worlds,{world:j.world,npcId:u.npcId}));
    return {world:j.world,story:j.story,source,undo};
  }).filter(j=>worlds.some(w=>w.id===j.world)&&j.undo.length);
  return {version:1,goals,journal};
}
export function scopedGoals(data,scope,npcId){return (data.motives?.goals??[]).filter(g=>sameScope(g,scope)&&(!npcId||g.npcId===npcId));}
function state(data){return data.motives??=emptyMotives();}
function getGoal(data,scope,id){const g=state(data).goals.find(g=>g.id===id&&sameScope(g,scope));need(g,'Цель не найдена в текущей истории.');return g;}
function assertScope(data,scope){need(scope&&idOk(scope.world)&&idOk(scope.story)&&data.worlds.some(w=>w.id===scope.world),'Нет текущей истории.');}
function protect(data,scope,kind,id){const s=state(data);for(const j of s.journal)if(sameScope(j,scope))j.undo=j.undo.filter(u=>u.kind!==kind||u.id!==id);s.journal=s.journal.filter(j=>j.undo.length);}
export function protectManualMemory(data,scope,id){protect(data,scope,'memory',id);}
function newGoal(data,scope,op){const g=cleanGoal({id:op.id,world:scope.world,story:scope.story,npcId:op.npcId,text:op.text,status:'active',intent:null,archive:[],created:op.created});need(ownerExists(data.worlds,g),'NPC не найден.');state(data).goals.push(g);checkLimits(state(data).goals);return g;}
export function manualGoal(data,scope,op){assertScope(data,scope);const next=copy(data);if(op.type==='create')newGoal(next,scope,op);else{const g=getGoal(next,scope,op.id);protect(next,scope,'goal',g.id);if(op.type==='delete')state(next).goals=state(next).goals.filter(x=>x.id!==g.id);else if(op.type==='edit'){need(g.status==='active'&&str(op.text),'Некорректная цель.');if(g.text!==str(op.text)){g.text=str(op.text);if(g.intent)g.archive.push({...g.intent,status:'superseded',result:''});g.intent=null;}}else if(op.type==='finish'){need(g.status==='active'&&closed(op.status),'Некорректное завершение.');finishGoal(g,op.status);}else throw Error('Неизвестное ручное изменение.');}return next;}
function finishGoal(g,status){if(g.intent){g.archive.push({...g.intent,status:'superseded',result:''});g.intent=null;}g.status=status;}
// One pure transaction. Existing goal text and intent text cannot be rewritten by model commands.
// The host must check the same source and expected snapshot immediately before commit.
export function automaticMotiveTransaction(data,scope,source,commands,expectedGoals){
  assertScope(data,scope);const anchor=cleanSource(source);
  need(Array.isArray(commands)&&Array.isArray(expectedGoals)&&same(scopedGoals(data,scope),expectedGoals),'Данные изменились после запроса.');
  const next=copy(data),s=state(next),undo=[];const touched=new Set();
  function record(g){if(!touched.has(g.id)){touched.add(g.id);undo.push({kind:'goal',id:g.id,npcId:g.npcId,before:copy({...g,archive:[]}),archiveLength:g.archive.length});}}
  for(const op of commands){
    if(op.type==='basis'){need(idOk(op.id)&&idOk(op.npcId)&&ownerExists(next.worlds,{world:scope.world,npcId:op.npcId})&&str(op.basis)&&str(op.evidence),'Некорректное основание.');undo.push({kind:'basis',id:op.id,npcId:op.npcId,basis:str(op.basis),evidence:str(op.evidence),...(op.channel==='offscreen'?{channel:'offscreen'}:{})});continue;}
    if(op.type==='create'){const g=newGoal(next,scope,op);touched.add(g.id);undo.push({kind:'goal',id:g.id,npcId:g.npcId,before:null});continue;}
    if(op.type==='memory'){
      const m=op.record,w=next.worlds.find(w=>w.id===scope.world);need(m&&idOk(m.id)&&str(m.text)&&Array.isArray(m.npcIds)&&m.npcIds.length>0&&m.npcIds.every(id=>w.npcs.some(n=>n.id===id)),'Некорректное воспоминание.');
      next.memories??=[];need(next.memories.length<20000&&!next.memories.some(e=>e.id===m.id),'Повтор или лимит воспоминаний.');
      const ids=[...new Set(m.npcIds)],goalIds=[...new Set(Array.isArray(m.motiveGoalIds)?m.motiveGoalIds:[])];
      need(goalIds.every(id=>s.goals.some(g=>g.id===id&&sameScope(g,scope)&&ids.includes(g.npcId))),'Некорректная связь с целью.');
      if(next.memories.some(e=>sameScope(e,scope)&&e.text===str(m.text)&&same([...e.npcIds].sort(),[...ids].sort())))continue;
      next.memories.push({id:m.id,world:scope.world,story:scope.story,npcIds:ids,title:str(m.title),text:str(m.text),created:Number.isFinite(m.created)?m.created:0,eventDate:str(m.eventDate),eventTime:str(m.eventTime),pinned:false,hiddenMotive:m.hiddenMotive===true,motiveGoalIds:goalIds,sourceMessage:anchor.index});undo.push({kind:'memory',id:m.id});continue;
    }
    const g=getGoal(next,scope,op.id);need(g.status==='active','Цель завершена.');record(g);
    if(op.type==='intent'){need(!g.intent,'У цели уже есть намерение.');g.intent=cleanIntent({...op.intent,status:'active'});need(!g.archive.some(i=>i.id===g.intent.id),'Повтор идентификатора намерения.');}
    else if(op.type==='tactic'){need(g.intent&&g.intent.id===op.intentId,'Намерение изменилось.');g.intent.tactic=str(op.tactic);}
    else if(op.type==='finishIntent'){need(g.intent&&g.intent.id===op.intentId&&closed(op.status),'Некорректное завершение намерения.');g.archive.push({...g.intent,status:op.status,result:str(op.result)});g.intent=null;}
    else if(op.type==='finishGoal'){need(closed(op.status),'Некорректное завершение цели.');finishGoal(g,op.status);}
    else throw Error('Неизвестная автоматическая операция.');
  }
  checkLimits(s.goals);if(undo.length)s.journal.push({...scope,source:anchor,undo});return next;
}
// Revert from the first invalid source in this story. Manual changes remove their undo entries.
// fingerprints: Map<message index, exact-version fingerprint>; caller must provide current history.
export function rollbackMotives(data,scope,fingerprints){
  assertScope(data,scope);need(fingerprints instanceof Map,'Нет отпечатков истории.');const next=copy(data),s=state(next);
  const invalid=s.journal.filter(j=>sameScope(j,scope)&&(()=>{const f=fingerprints.get(j.source.index);return typeof f==='string'?f!==j.source.fingerprint:!f||f.fingerprint!==j.source.fingerprint||(j.source.prefix&&f.prefix!==j.source.prefix);})());
  if(!invalid.length)return {data:next,reverted:0,conflicts:[]};
  const cutoff=Math.min(...invalid.map(j=>j.source.index)),targets=s.journal.filter(j=>sameScope(j,scope)&&j.source.index>=cutoff),conflicts=[];
  // Reverse commit order, not message number. Restore all affected records before checking limits.
  for(const j of [...targets].reverse())for(const u of [...j.undo].reverse()){
    if(u.kind==='basis')continue;
    if(u.kind==='memory'){next.memories=(next.memories??[]).filter(e=>e.id!==u.id||!sameScope(e,scope));continue;}
    const i=s.goals.findIndex(g=>g.id===u.id&&sameScope(g,scope)),current=s.goals[i];
    if(i>=0)s.goals.splice(i,1);
    if(u.before&&ownerExists(next.worlds,u.before)){
      const restored=copy(u.before);
      if(u.archiveLength!==undefined){need(current&&current.archive.length>=u.archiveLength,'Повреждён журнал отката.');restored.archive=current.archive.slice(0,u.archiveLength);}
      s.goals.push(restored);
    }
  }
  // User additions can occupy a slot freed by an automatic completion. Do not discard user data or invent a story status.
  const counts=new Map();for(const g of s.goals.filter(g=>g.status==='active')){const k=JSON.stringify([g.world,g.story,g.npcId]);const a=counts.get(k)??[];a.push(g);counts.set(k,a);}
  for(const a of counts.values())if(a.length>3)conflicts.push(...a.map(g=>g.id));
  if(conflicts.length)return {data:copy(data),reverted:0,conflicts}; // host must resolve atomically; never silently overwrite manual goals
  s.journal=s.journal.filter(j=>!targets.includes(j));return {data:next,reverted:targets.length,conflicts};
}
// Remove references after explicit NPC/world deletion. Do not revive deleted records on rollback.
export function pruneMotives(data){if(!data.motives)return;data.motives=cleanMotives(data.motives,data.worlds);const ids=new Set(data.memories.map(e=>e.id));for(const j of data.motives.journal)j.undo=j.undo.filter(u=>u.kind!=='memory'||ids.has(u.id));data.motives.journal=data.motives.journal.filter(j=>j.undo.length);}
