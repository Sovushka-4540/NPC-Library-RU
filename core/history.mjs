import {copy,isDeepEqual,requireThat} from './util.mjs';
import {worldFor} from '../host/tavern.mjs';
// Exact slices, not only hashes. Stable job ID is allocated once and persisted with the source.
export function batches(msgs){const out=[];let chunk=[],size=0;for(const m of msgs){const text=m.role+': '+m.text;for(let p=0;p<text.length;p+=11000){const t=text.slice(p,p+11000);if(chunk.length>=12||size+t.length>12000){if(chunk.length)out.push(chunk.join('\n\n'));chunk=[];size=0;}chunk.push(t);size+=t.length+2;}}if(chunk.length)out.push(chunk.join('\n\n'));return out;}
const common=(a,b)=>{let i=0;while(i<a.length&&i<b.length&&isDeepEqual(a[i],b[i]))i++;return i;};
const narrator=ms=>ms.filter(m=>m.role==='Рассказчик').length;
export function captureHistory(e,{info,messages,reason='append',idFactory,clock=()=>Date.now()}){
 requireThat(info.story&&Array.isArray(messages)&&typeof idFactory==='function','Missing capture source');const world=worldFor(e.library,info);if(!world||!e.settings.detection?.auto)return {captured:0};
 const histories=e.histories??=[];let h=histories.find(x=>x.story===info.story&&x.world===world.id);const freq=[1,5,10,20].includes(e.settings.detection.freq)?e.settings.detection.freq:1;
 // Never implicitly rescan a previously existing long history merely on opening a chat.
 if(!h){h={story:info.story,world:world.id,messages:copy(messages),pendingStart:reason==='append'?Math.max(0,messages.length-(freq*2+2)):messages.length,count:reason==='append'&&narrator(messages)?1:0};histories.push(h);}else{
 const same=common(h.messages,messages);if(same<h.messages.length){const affected=e.jobs.filter(j=>j.kind==='scan'&&j.story===info.story&&j.world===world.id&&j.source.offset+j.source.messages.length>same);const start=Math.min(same,h.pendingStart,...affected.map(j=>j.source.offset));e.jobs=e.jobs.filter(j=>!affected.includes(j));h.pendingStart=start;h.count=Math.max(affected.length&&messages.length>start?freq:0,narrator(messages.slice(start)));}
 else h.count+=narrator(messages.slice(h.messages.length));h.messages=copy(messages);
 }
 if(h.count<freq||h.pendingStart>=messages.length)return {captured:0};
 const start=h.pendingStart;const source={offset:start,messages:copy(messages.slice(start))};
 // Coalesce not-yet-started ready jobs for the same scope only if their full source remains exact.
 const checked = new Map();
 function matches(source){
  if(!checked.has(source)) checked.set(source,isDeepEqual(messages.slice(source.offset,start),source.messages));
  return checked.get(source);
 }
 const ready=e.jobs.filter(j=>j.kind==='scan'&&j.story===info.story&&j.world===world.id&&j.status==='ready'&&j.attempt===0&&j.origin==='history'&&j.source.offset+j.source.messages.length===start&&matches(j.source));
 let created=clock();
 if(ready.length&&ready.every(j=>j.batchSize===ready.length)){
  // Extending a waiting batch does not reset its queue age.
  for(const job of ready)if(Number.isFinite(job.created))created=Math.min(created,job.created);
  source.offset=Math.min(start,...ready.map(j=>j.source.offset));source.messages=copy(messages.slice(source.offset));e.jobs=e.jobs.filter(j=>!ready.includes(j));}
 const chunks=batches(source.messages);for(const chunk of chunks){const id=idFactory();requireThat(!e.jobs.some(j=>j.id===id),'Job ID collision');e.jobs.push({id,kind:'scan',world:world.id,story:info.story,source,chunk,origin:'history',batchSize:chunks.length,generation:e.generation,status:'ready',attempt:0,created});}h.pendingStart=messages.length;h.count=0;return {captured:chunks.length};
}
// Manual scan uses existing ranges and the same dispatcher. No new settings or implicit paid requests.
export function previewManualScan(e,{info,messages,range=20}){requireThat([0,20,50,100].includes(range)&&info.story,'Invalid scan range');const w=worldFor(e.library,info);requireThat(w,'Мир не найден.');const offset=range?Math.max(0,messages.length-range):0;const source={offset,messages:copy(messages.slice(offset))};return {world:w.id,story:info.story,range,source,count:batches(source.messages).length};}
export function enqueueManualScan(e,{info,messages,plan,confirmed,idFactory,clock=()=>Date.now()}){const live=previewManualScan(e,{info,messages,range:plan.range});requireThat(confirmed===true&&isDeepEqual(plan,live)&&plan.count>0,'Анализ не подтверждён или история изменилась.');requireThat(!e.jobs.some(j=>j.kind==='scan'&&j.world===plan.world&&j.story===plan.story&&j.origin==='manual'),'Ручной анализ уже ожидает выполнения.');const group=idFactory(),source=copy(plan.source);for(const chunk of batches(source.messages)){const id=idFactory();requireThat(!e.jobs.some(j=>j.id===id),'Job ID collision');e.jobs.push({id,group,kind:'scan',world:plan.world,story:plan.story,source,chunk,origin:'manual',generation:e.generation,status:'ready',attempt:0,created:clock()});}return group;}
export function stopManualScan(e,{group,info}){const w=worldFor(e.library,info);requireThat(w&&info.story,'История недоступна.');const before=e.jobs.length;e.jobs=e.jobs.filter(j=>!(j.kind==='scan'&&j.origin==='manual'&&j.group===group&&j.world===w.id&&j.story===info.story&&j.status!=='running'));return before-e.jobs.length;}
