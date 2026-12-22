import {copy,requireThat,isDeepEqual} from './util.mjs';
import {createTiming} from './timing.mjs';
// FIFO within each queue. Each slot goes either to a user action or to
// background work; profile and motive scans alternate when both are waiting.
const isManual=j=>j.kind!=='motive'&&(j.kind!=='scan'||j.origin==='manual');
function nextJob(e,host,previous){
 let manual,scan,motive;
 for(const job of e.jobs){
  if(job.generation!==e.generation||!['ready','running'].includes(job.status))continue;
  if(host.jobAvailable&&!host.jobAvailable(job,e))continue;
  if(job.status==='running')return job;
  if(job.kind==='motive')motive??=job;
  else if(job.kind==='scan'&&job.origin!=='manual')scan??=job;
  else manual??=job;
 }
 const scope=manual??scan??motive;
 const same=scope&&previous.story===scope.story&&previous.world===scope.world&&previous.generation===e.generation;
 const auto=same&&previous.auto==='scan'?(motive??scan):(scan??motive);
 return same&&previous.manual?(auto??manual):(manual??auto);
}
// One transport lock per profile across dispatcher instances. Network outside write lock.
export function createDispatcher({store,lock,host,handlers,clock=()=>Date.now(),onCommitted=()=>{}}){
 let running=false;
 const timing=createTiming();
 const previous={manual:false,auto:null};
 const command=(e,id,more={})=>({id,profile:store.profile,generation:e.generation,...more});
 async function enqueue(job){const e=await store.read();requireThat(typeof job.id==='string'&&typeof job.kind==='string'&&typeof job.story==='string'&&typeof job.world==='string'&&job.source!=null&&Object.hasOwn(handlers,job.kind),'Invalid job');return store.dispatch(command(e,`enqueue:${job.id}`),(n)=>{requireThat(!n.jobs.some(j=>j.id===job.id),'Duplicate job');n.jobs.push({...copy(job),generation:e.generation,status:'ready',attempt:0,created:clock()});});}
 async function runOne(){if(running)return 'busy';running=true;try{return await lock(`npc_library_ru_v2_${store.profile}:transport`,async()=>{
  const e=await store.read();if(!host.available())return 'host-busy';
  const j=nextJob(e,host,previous);
  if(!j){previous.generation=null;return 'idle';}
  const h=handlers[j.kind];requireThat(h,'Handler unavailable');const attempt=j.attempt+1;
  await store.dispatch(command(e,`start:${j.id}:${attempt}`),n=>{const x=n.jobs.find(x=>x.id===j.id);requireThat(x&&x.attempt===j.attempt,'Job changed');x.attempt=attempt;x.status='running';});
  const measurement=timing.start(j);
  let resultStatus='failed';
  try{
   resultStatus=await execute();
   if(resultStatus!=='host-busy'&&resultStatus!=='invalidated'){
    if(previous.story!==j.story||previous.world!==j.world||previous.generation!==e.generation)previous.auto=null;
    Object.assign(previous,{story:j.story,world:j.world,generation:e.generation,manual:isManual(j)});
    if(!previous.manual)previous.auto=j.kind;
   }
   return resultStatus;
  }finally{timing.finish(measurement,resultStatus)}
  async function execute(){
  let errorStage='prepare';
  try{
   const fresh=await store.read();if(fresh.generation!==e.generation)return 'invalidated';if(!host.sourceValid(j,fresh))throw new Error('Source changed');
   const prepared=await h.prepare(copy(j),fresh);const preflight=await store.read();if(preflight.generation!==e.generation)return 'invalidated';
   // A storyteller may start while preparing a task. Defer, do not report an API failure.
   if(!host.available()||host.jobAvailable&&!host.jobAvailable(j,preflight)){
    await store.dispatch(command(e,`defer:${j.id}:${attempt}`),n=>{const x=n.jobs.find(x=>x.id===j.id);if(x?.attempt===attempt&&x.status==='running')x.status='ready';});return 'host-busy';}
   if(!host.sourceValid(j,preflight))throw new Error('Source changed before request');
   errorStage='request';const raw=prepared.skip===true?null:await timing.request(measurement,prepared,()=>host.generate(prepared));errorStage='parse';let result;try{result=prepared.skip===true?null:j.kind==='motive'?h.parse(raw,prepared):h.parse(raw);}catch(err){
    // One retry for malformed automatic scan output only; transport has already returned.
    if(j.kind!=='scan'||j.origin==='manual'||!(err instanceof SyntaxError)||j.autoParseRetry===true)throw err;
    await store.dispatch(command(e,`auto-parse-retry:${j.id}:${attempt}`),n=>{const x=n.jobs.find(x=>x.id===j.id);requireThat(x?.attempt===attempt&&x.status==='running','Job invalidated');x.autoParseRetry=true;x.status='ready';});return 'retry-ready';
   }errorStage='commit';
   const committed=await store.dispatch(command(e,`finish:${j.id}`),n=>{const x=n.jobs.find(x=>x.id===j.id);requireThat(x?.attempt===attempt&&x.status==='running','Job invalidated');requireThat(host.sourceValid(j,n),'Source changed');const value=h.apply(n,copy(j),result,prepared);n.jobs=n.jobs.filter(x=>x.id!==j.id);return value;});if(!committed.duplicate)try{onCommitted(j,committed.result,committed.state);}catch{/* UI cannot invalidate a committed transaction */}return 'done';
  }catch(err){const latest=await store.read();if(latest.generation!==e.generation)return 'invalidated';await store.dispatch(command(e,`fail:${j.id}:${attempt}`),n=>{const x=n.jobs.find(x=>x.id===j.id);if(x?.attempt===attempt){x.status='failed';x.errorStage=errorStage;x.error=String(err?.message??err).slice(0,200);}});return 'failed';}
  }
 });}finally{running=false;}}
 async function retry(id){const e=await store.read();const j=e.jobs.find(x=>x.id===id);requireThat(j?.status==='failed','Job is not failed');return store.dispatch(command(e,`retry:${id}:${j.attempt}`),n=>{const x=n.jobs.find(x=>x.id===id);requireThat(x?.status==='failed'&&x.attempt===j.attempt,'Job changed');if(x.kind==='motive'&&x.errorStage==='parse')x.previousParseError=x.error;x.status='ready';delete x.error;delete x.errorStage;});}
 return {enqueue,runOne,retry,measurements:timing.read};
}
