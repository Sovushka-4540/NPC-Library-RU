// Standalone development core. No DOM, no access to live SillyTavern until explicitly wired.
import {isDeepEqual,copy,requireThat,plain} from './util.mjs';
import {freshSettings} from '../modules/settings.mjs';
import {packScans,unpackScans,syncManualRuns} from './scan-storage.mjs';
const FORMAT='npc-library-ru-core';
const text=x=>typeof x==='string'&&x.length>0;
function array(x,label){requireThat(Array.isArray(x),label);return x;}
function unique(xs,label){const ids=new Set(xs);requireThat(xs.every(text)&&ids.size===xs.length,label);return ids;}
export function validateLibrary(l){
 requireThat(plain(l)&&l.schema===1,'Unsupported legacy library');
 const worlds=array(l.worlds,'Worlds missing');unique(worlds.map(w=>w?.id),'World IDs invalid');
 // Validation-local indexes cannot become stale after edits or imports.
 const members=new Map();
 for(const w of worlds){requireThat(text(w.name),'Invalid world name');const ns=array(w.npcs,'NPCs missing');members.set(w.id,unique(ns.map(n=>n?.id),'NPC IDs invalid'));for(const n of ns)requireThat(text(n.name),'Invalid NPC name');}
 if(l.selected!=null)requireThat(members.has(l.selected),'Selected world missing');
 for(const k of ['memories','cardLinks','chatLinks'])if(l[k]!==undefined)array(l[k],k);
 for(const k of ['cardLinks','chatLinks'])for(const x of l[k]??[])requireThat(text(x?.key)&&((k==='chatLinks'&&x.worldId===null)||members.has(x.worldId)),`Invalid ${k} reference`);
 unique((l.memories??[]).map(m=>m?.id),'Memory IDs invalid');
 for(const m of l.memories??[]){const ids=members.get(m.world);requireThat(ids&&text(m.story)&&text(m.text)&&Array.isArray(m.npcIds)&&m.npcIds.every(id=>ids.has(id))&&(m.npcIds.length>0||(Array.isArray(m.pendingParticipants)&&m.pendingParticipants.length>0)),'Invalid memory reference');}
 if(l.motives!==undefined){const m=l.motives;requireThat(plain(m)&&m.version===1,'Invalid motives schema');unique(array(m.goals,'Goals missing').map(g=>g?.id),'Goal IDs invalid');array(m.journal,'Journal missing');for(const g of m.goals)requireThat(members.get(g.world)?.has(g.npcId),'Goal owner missing');}
 return l;
}
function validateLegacyQueue(pending){
 if(pending==null)return;const jobs=Array.isArray(pending)?pending:pending.jobs;
 for(const pair of array(jobs,'Legacy jobs missing')){requireThat(Array.isArray(pair)&&pair.length===2&&text(pair[0])&&Array.isArray(pair[1]),'Invalid legacy job group');for(const j of pair[1]){requireThat(plain(j)&&Array.isArray(j.chunks)&&j.chunks.every(c=>typeof c==='string')&&Array.isArray(j.source)&&j.source.every(m=>plain(m)&&typeof m.role==='string'&&typeof m.text==='string')&&Number.isInteger(j.offset)&&j.offset>=0,'Invalid legacy job');}}
 for(const pair of Array.isArray(pending)?[]:array(pending.cursors,'Legacy cursors missing'))requireThat(Array.isArray(pair)&&pair.length===2&&text(pair[0])&&Number.isInteger(pair[1]?.end)&&pair[1].end>=0&&typeof pair[1].stamp==='string','Invalid legacy cursor');
}
function validateEnvelope(e,profile){requireThat(plain(e)&&e.format===FORMAT&&e.schemaVersion===1&&e.profile===profile&&Number.isSafeInteger(e.revision)&&e.revision>=0&&Number.isSafeInteger(e.generation)&&e.generation>=0,'Invalid envelope');validateLibrary(e.library);array(e.jobs,'Jobs missing');array(e.receipts,'Receipts missing');unique(e.jobs.map(j=>j?.id),'Job IDs invalid');unique(e.receipts.map(r=>r?.id),'Receipt IDs invalid');requireThat(plain(e.settings),'Settings missing');return e;}
export function webLockProvider(locks=globalThis.navigator?.locks){requireThat(typeof locks?.request==='function','Web Locks unavailable: integration not enabled');return (name,fn)=>locks.request(name,{mode:'exclusive'},fn);}
export function createStore({db,profile,lock,onSnapshot}){
 requireThat(text(profile)&&typeof db?.getItem==='function'&&typeof db?.setItem==='function'&&typeof lock==='function','Store dependencies missing');
 const key=`npc_library_ru_v2_${profile}`,legacy=`npc_library_ru_v1_${profile}`,backupKey=`${key}_migration_source`,lockName=`${key}:write`;
 const listeners=new Set();
 const read=async()=>{const v=await db.getItem(key);requireThat(v!=null,'Migration not completed');return validateEnvelope(unpackScans(v),profile);};
 async function persist(next){validateEnvelope(next,profile);syncManualRuns(next);const packed=packScans(next);
   await db.setItem(key,packed);
   // The adapter receives only a detached, successfully persisted snapshot.
   if(onSnapshot)onSnapshot(packed);
   for(const fn of listeners)queueMicrotask(()=>{if(listeners.has(fn)){try{fn(next.revision);}catch{}}});return copy(next);}
 return {key,profile,read,subscribe(fn){requireThat(typeof fn==='function','Invalid listener');listeners.add(fn);return ()=>listeners.delete(fn);},async initializeFresh(confirmed){return lock(lockName,async()=>{requireThat(confirmed===true,'Fresh profile requires explicit confirmation');requireThat(await db.getItem(key)==null&&await db.getItem(legacy)==null&&await db.getItem(legacy+'_pending_scans')==null&&await db.getItem(backupKey)==null,'Existing data detected; initializeFresh refused');const e={format:FORMAT,schemaVersion:1,profile,revision:0,generation:0,library:{schema:1,selected:null,worlds:[],memories:[],cardLinks:[],chatLinks:[],motives:{version:1,goals:[],journal:[]}},legacyPending:null,settings:freshSettings(profile),jobs:[],receipts:[]};await persist(e);const verified=await read();requireThat(isDeepEqual(e,verified),'Initialization verification failed');return verified;});},async migrate(settings){return lock(lockName,async()=>{
   const existing=await db.getItem(key);if(existing!=null)return validateEnvelope(unpackScans(existing),profile);
   requireThat(plain(settings)&&settings.profileId===profile,'Legacy settings/profile mismatch');
   const raw=await db.getItem(legacy),pending=await db.getItem(legacy+'_pending_scans');
   // Missing data is ambiguous: do not activate an empty replacement automatically.
   requireThat(raw!=null,'Legacy library missing; explicit fresh initialization required');validateLibrary(raw);
   requireThat(pending==null||Array.isArray(pending)||(plain(pending)&&Array.isArray(pending.jobs)&&Array.isArray(pending.cursors)),'Unsupported legacy queue');
   validateLegacyQueue(pending);
   const source=copy({library:raw,pending:pending??null,settings});const previous=await db.getItem(backupKey);
   if(previous==null)await db.setItem(backupKey,copy(source));
   requireThat(isDeepEqual(await db.getItem(backupKey),source),'Migration source changed or backup verification failed');
   // Beta.7 does not participate in our locks. Catch changes while the backup was written.
   requireThat(isDeepEqual(await db.getItem(legacy),source.library)
     &&isDeepEqual((await db.getItem(legacy+'_pending_scans'))??null,source.pending)
     &&isDeepEqual(settings,source.settings),'Legacy data changed during migration');
   const e={format:FORMAT,schemaVersion:1,profile,revision:0,generation:0,library:source.library,legacyPending:source.pending,settings:source.settings,jobs:[],receipts:[]};
   await persist(e);const verified=await read();requireThat(isDeepEqual(e,verified),'Migration verification failed');return verified;
 });},async dispatch(command,reducer){return lock(lockName,async()=>{
   const current=await read();requireThat(command.profile===profile,'Wrong profile');requireThat(command.generation===current.generation,'Stale generation');
   requireThat(text(command.id),'Missing operation ID');if(current.receipts.some(r=>r.id===command.id))return {duplicate:true,state:current};
   // read() already returns a detached working copy. persist() isolates the DB and caller.
   const next=current;const result=reducer(next,copy(command));requireThat(!result||typeof result.then!=='function','Async reducers prohibited');
   next.receipts.push({id:command.id});next.revision=current.revision+1;return {duplicate:false,state:await persist(next),result:copy(result??null)};
 });}};
}
export function findNpc(e,world,id){const w=e.library.worlds.find(w=>w.id===world);requireThat(w,'World missing');const n=w.npcs.find(n=>n.id===id);requireThat(n,'NPC missing');return n;}
const editable=new Set(['name','race','age','appearance','aliases','role','character','speech','extra','portrait','fixed','motivePropensity']);
// Preserve concurrent additions only if the entire original prefix is intact.
function reconcileField(k,base,current,value){
 if(isDeepEqual(current,base)||isDeepEqual(current,value))return value;
 if(k==='extra'&&typeof current==='string'&&typeof value==='string'&&
   (unknown(base)||current.startsWith(base+'\n'))){
  const tail=unknown(base)?current:current.slice(base.length+1);
  const seen=new Set(value.split(/\r?\n/).map(norm));
  const additions=tail.split(/\r?\n/).filter(s=>s.trim()&&!seen.has(norm(s)));
  return [value,...additions].filter(Boolean).join('\n');
 }
 throw Error('Это поле изменилось в другой версии анкеты. Твоя правка осталась в редакторе.');
}
export function manualPatch(e,c){const n=findNpc(e,c.world,c.npcId);for(const [k,v] of Object.entries(c.changes)){requireThat(editable.has(k),'Unexpected field');const merged=reconcileField(k,c.base[k],n[k],v);if(k==='fixed')requireThat(typeof v==='boolean','Invalid fixed');else if(k==='motivePropensity')requireThat(Number.isInteger(v)&&v>=0&&v<=100,'Invalid propensity');else requireThat(typeof v==='string'&&(k!=='name'||v.trim()),'Invalid text');n[k]=merged;}}
const norm=x=>x.toLocaleLowerCase('ru').replace(/ё/g,'е').trim().replace(/\s+/gu,' ').replace(/[.!?;:]+$/u,'');
const unknown=x=>typeof x!=='string'||!x.trim()||/^(неизвестно|не указан[ао]?|неизвестен|неизвестна|unknown|n\/a|[-—])$/i.test(x.trim());
export function mergeFacts(e,c){const n=findNpc(e,c.world,c.npcId);const w=e.library.worlds.find(w=>w.id===c.world);for(const k of ['aliases','extra']){
  // When the user changed a cumulative field after capture, do not resurrect deleted facts.
  if(!isDeepEqual(n[k],c.base[k]))continue;
  const sep=k==='aliases'?', ':'\n',split=k==='aliases'?/[,;\n]+/:/\n+|(?<=[.!?])\s+(?=[А-ЯЁA-Z])/u;
  const old=unknown(n[k])?'':n[k],seen=new Set(old.split(split).map(norm));
  if(k==='aliases')for(const other of w.npcs)for(const s of [other.name,...String(other.aliases??'').split(split)])seen.add(norm(s));
  const items=Array.isArray(c.facts[k])?c.facts[k]:typeof c.facts[k]==='string'?c.facts[k].split(split):[];const add=[];
  for(const item of items)if(typeof item==='string'&&!unknown(item)&&!seen.has(norm(item))){seen.add(norm(item));add.push(item.trim());}if(add.length)n[k]=[old,...add].filter(Boolean).join(sep);
 }
 if(!n.fixed&&c.fill)for(const k of ['race','age','appearance','role','character','speech'])if(unknown(n[k])&&isDeepEqual(n[k],c.base[k])&&typeof c.facts[k]==='string'&&!unknown(c.facts[k]))n[k]=c.facts[k];
}
