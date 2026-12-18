import {createStore} from './store.mjs';
import {createDispatcher} from './jobs.mjs';
import {captureHistory,previewManualScan,enqueueManualScan,stopManualScan} from './history.mjs';
import {hostAdapter,legacyKey,worldFor} from '../host/tavern.mjs';
import {syncWorld,chooseWorld,createWorld,renameWorld} from '../modules/worlds.mjs';
import {createNpc,patchNpc,previewImport,applyImport,exportBackup,exportProfiles,deleteProfiles,deleteWorld,resetLibrary,updateSetting} from '../modules/admin.mjs';
import {motiveChatSnapshot,captureMotive,motiveHandler,motiveIsCurrent,injectionMotives,editGoal,pauseMotives,previewResume,resumeMotives} from '../modules/motives.mjs';
import {memoryDraftHandler,memoryDraftJob,saveMemory,deleteMemory,previewMemoryTransfer,applyMemoryTransfer,bookmarkSource} from '../modules/memories.mjs';
import {buildInjection,setContextPin} from '../modules/context.mjs';
import {personalityJob,personalityHandler,partialPersonality} from '../modules/personality.mjs';
import {profileHandler} from '../modules/profiles.mjs';
import {propensityJob,propensityHandler,finishPropensity} from '../modules/propensity.mjs';
import {copy,requireThat,isDeepEqual} from './util.mjs';
import {messageFingerprint} from '../modules/motives-ai.mjs';
const uuid=()=>globalThis.crypto.randomUUID();
// Import ONLY verified pending slices of the currently loaded story. Keep original backup intact.
export function importLegacyStory(e,info,messages,idFactory=uuid){
 const pending=e.legacyPending;if(!pending||!info.story)return 0;const group=(Array.isArray(pending)?pending:pending.jobs).find(x=>x[0]===info.story);const cursor=Array.isArray(pending)?null:pending.cursors?.find(x=>x[0]===info.story)?.[1];if(!group&&!cursor)return 0;
 const world=worldFor(e.library,info);if(!world)return 0;const marker=e.legacyConverted??=[];if(marker.some(x=>x.story===info.story))return 0;
 const jobs=group?.[1]??[];const staged=[];for(const old of jobs){if(!old.chunks.length)continue;if(old.ready===false&&!old.failed&&(!cursor||cursor.end!==old.offset+old.source.length||!Number.isInteger(old.count)))return 0;if(old.world&&old.world!==world.id||!isDeepEqual(messages.slice(old.offset,old.offset+old.source.length),old.source))return 0;if(old.ready===false&&!old.failed)continue;const source={offset:old.offset,messages:copy(old.source)};for(const chunk of old.chunks){staged.push({id:idFactory(),kind:'scan',world:world.id,story:info.story,source,chunk,origin:'legacy',generation:e.generation,status:old.failed?'failed':'ready',attempt:0,created:Date.now()});}}
 // Preserve the old cursor only when its boundary fingerprint agrees with the current history.
 const boundary=cursor?.end===0?'':cursor&&messages[cursor.end-1]?messageFingerprint({mes:messages[cursor.end-1].text,is_user:messages[cursor.end-1].role==='Игрок'}):null;
 const cursorValid=!!cursor&&cursor.end<=messages.length&&boundary===cursor.stamp;
 const waiting=jobs.filter(j=>j.ready===false&&!j.failed&&j.chunks.length);
 if(waiting.length&&(!cursorValid||waiting.length!==1||(e.histories??[]).some(h=>h.story===info.story&&h.world===world.id)))return 0;
 if(!group&&!cursorValid)return 0;
 if(cursorValid){const histories=e.histories??=[];if(!histories.some(h=>h.story===info.story&&h.world===world.id)){const start=waiting[0]?.offset??cursor.end;histories.push({story:info.story,world:world.id,messages:copy(messages.slice(0,cursor.end)),pendingStart:start,count:waiting[0]?.count??0});}}
 requireThat(new Set([...e.jobs,...staged].map(j=>j.id)).size===e.jobs.length+staged.length,'Duplicate legacy job ID');e.jobs.push(...staged);marker.push({story:info.story,count:staged.length});return staged.length;
}
// Deliberate opt-in harness: caller supplies isolated db and settings. No manifest, autoactivation or live profile writes.
export async function connectPrototype({db,lock,settings,context,domBusy,idFactory=uuid,onError=()=>{},clock=()=>Date.now(),enableMotivePrototype=false,exclusiveSession=false}){
 // Only the manifest entry point holds the profile lease. Never use the prompt
 // snapshot for mutations, recovery or scheduling. Drop queue data and portraits.
 let promptState=null;
 function rememberPrompt(state){
  promptState=null;
  try{
   const {library,settings,motiveBlocked}=state;
   const worlds=library.worlds.map(({id,name,npcs})=>({id,name,npcs:npcs.map(({portrait,...npc})=>npc)}));
   promptState={settings,motiveBlocked,library:{worlds,cardLinks:library.cardLinks,
    chatLinks:library.chatLinks,memories:library.memories,motives:library.motives}};
  }catch{ /* A projection failure must never affect a commit. Read the DB on demand. */ }
 }
 const store=createStore({db,lock,profile:settings.profileId,onSnapshot:exclusiveSession?rememberPrompt:null});
 const initial=await store.migrate(settings);
 if(exclusiveSession)rememberPrompt(initial);
 const host=hostAdapter({context,domBusy});const handlers={scan:profileHandler({excluded:()=>host.excluded(),idFactory}),memoryDraft:memoryDraftHandler(),personalityDraft:personalityHandler()};if(enableMotivePrototype){handlers.motive=motiveHandler({idFactory,clock,isCurrent:j=>motiveIsCurrent(j,context().chat??[])});handlers.propensityDraft=propensityHandler();}const commitListeners=new Set();const dispatcher=createDispatcher({store,lock,host,handlers,clock,onCommitted:(job,result,state)=>{for(const fn of commitListeners)try{fn(job,result,state);}catch{}}});
 let stopped=false,tail=Promise.resolve(),pumping=false,requested=false,lastInjection=null,injectionEpoch=0;
 function clearInjection(reset=false){injectionEpoch++;if(reset)lastInjection=null;try{context().setExtensionPrompt?.('npc_library_ru_context','',1,1,false,0);}catch(e){onError(e);}}
 async function pump(){if(pumping||stopped)return;pumping=true;try{do{requested=false;while(!stopped){const r=await dispatcher.runOne();if(r!=='done'&&r!=='failed'&&r!=='retry-ready')break;}}while(requested&&!stopped);}catch(e){onError(e);}finally{pumping=false;}}
 function wake(){requested=true;void pump();}
 function capture(reason,info,messages){const snapshot=messages,identity=copy(info),rawChat=enableMotivePrototype?motiveChatSnapshot(context().chat??[]):[],player=context().name1;const task=tail.then(async()=>{if(stopped||!identity.story)return;const e=await store.read();await store.dispatch({id:idFactory(),profile:store.profile,generation:e.generation},n=>{if(reason==='resume'&&host.identity().story===identity.story)syncWorld(n,identity,idFactory);importLegacyStory(n,identity,snapshot,idFactory);const result=captureHistory(n,{info:identity,messages:snapshot,reason,idFactory,clock});if(enableMotivePrototype)captureMotive(n,{info:identity,chat:rawChat,messages:snapshot,reason,idFactory,clock,player});return result;});});tail=task.catch(onError);task.then(wake,()=>{});return task;}
 const off=host.subscribe((event,info,messages)=>{if(event==='GENERATION_STOPPED'||event==='GENERATION_ENDED'){clearInjection();if(messages.at(-1)?.role==='Рассказчик')void capture('append',info,messages).catch(()=>{});else wake();}else {if(event==='CHAT_CHANGED'||event==='MESSAGE_EDITED'||event==='MESSAGE_SWIPED'||event==='MESSAGE_DELETED')clearInjection(event==='CHAT_CHANGED');void capture(event==='CHAT_CHANGED'?'resume':event==='MESSAGE_RECEIVED'?'append':'repair',info,messages).catch(()=>{});}});
 try{await capture('resume',host.identity(),host.messages());}catch(e){stopped=true;off();clearInjection(true);throw e;}
 // Host-bound mutations verify captured identity again under the write lock.
 async function mutate(info,reducer){const e=await store.read();return store.dispatch({id:idFactory(),profile:store.profile,generation:e.generation},n=>{requireThat(!stopped&&host.identity().story===info.story&&host.identity().owner===info.owner,'Active story changed');return reducer(n);});}
 async function inject(chat,type='normal',contextSize=0){
  const started=performance.now();
  const set=(text)=>context().setExtensionPrompt?.('npc_library_ru_context',text,1,1,false,0);clearInjection(true);const epoch=injectionEpoch;if(stopped||!['normal','regenerate','swipe','continue','append'].includes(type))return null;
  const info=host.identity();const e=promptState??await store.read();if(stopped||epoch!==injectionEpoch||!isDeepEqual(info,host.identity()))return null;
  const plan=buildInjection(e.library,info,chat,e.settings,{player:context().name1,...(enableMotivePrototype?injectionMotives(e,info,chat):{})});if(epoch!==injectionEpoch||stopped)return null;if(plan.text)set(plan.text);lastInjection={info:copy(info),plan:copy(plan),at:clock(),elapsed:Math.round(performance.now()-started),contextSize:Number(contextSize)||0};return plan;
 }
 // Commands for the existing screens; no DOM or global writes in these reducers.
 async function localMutation(reducer){requireThat(!stopped,'Prototype stopped');const e=await store.read();return store.dispatch({id:idFactory(),profile:store.profile,generation:e.generation},n=>{requireThat(!stopped,'Prototype stopped');return reducer(n);});}
 return {store,dispatcher,capture,wake,inject,lastInjection(info,world){return !stopped&&lastInjection&&isDeepEqual(info,host.identity())&&isDeepEqual(info,lastInjection.info)&&lastInjection.plan.world===world?copy(lastInjection):null;},subscribeCommits(fn){commitListeners.add(fn);return ()=>commitListeners.delete(fn);},
 async createWorld(command){return localMutation(n=>createWorld(n,{...command,id:command.id??idFactory()}));},async renameWorld(command){return localMutation(n=>renameWorld(n,command));},async createNpc(command){return localMutation(n=>createNpc(n,{...command,id:command.id??idFactory()}));},async patchNpc(command){return localMutation(n=>patchNpc(n,command));},async deleteProfiles(command){return localMutation(n=>deleteProfiles(n,command));},async deleteWorld(command){return localMutation(n=>deleteWorld(n,command));},async resetLibrary(command){return localMutation(n=>resetLibrary(n,command));},async updateSetting(command){const r=await localMutation(n=>updateSetting(n,command));if(command.section==='detection'&&['auto','freq'].includes(command.key))await capture('resume',host.identity(),host.messages());wake();return r;},async exportBackup(){return exportBackup(await store.read());},async exportProfiles(world,ids){return exportProfiles(await store.read(),world,ids);},async previewImport(file,options){return previewImport(await store.read(),file,{...options,idFactory});},async applyImport(plan,confirmed){return localMutation(n=>applyImport(n,plan,confirmed));},async editGoal(command){requireThat(enableMotivePrototype,'Motives integration not enabled');return mutate(command.info,n=>editGoal(n,command));},
 async previewManualScan(info,range){requireThat(isDeepEqual(info,host.identity()),'Active story changed');return previewManualScan(await store.read(),{info,messages:host.messages(),range});},async startManualScan(info,plan,confirmed,details=false){const r=await mutate(info,n=>enqueueManualScan(n,{info,messages:host.messages(),plan,confirmed,idFactory,clock}));const run={group:r.result,world:plan.world,story:plan.story,ids:r.state.jobs.filter(j=>j.group===r.result&&j.kind==='scan'&&j.origin==='manual').map(j=>j.id)};wake();return details?run:r.result;},async stopManualScan(info,group){return mutate(info,n=>stopManualScan(n,{info,group}));},
 async requestPropensity(command){requireThat(enableMotivePrototype&&isDeepEqual(command.info,host.identity()),'Досье недоступно.');const state=await store.read();const j=propensityJob(state,{...command,chat:context().chat??[],id:command.id??idFactory()});await dispatcher.enqueue(j);wake();return j.id;},async finishPropensity(command){return mutate(command.info,n=>finishPropensity(n,{...command,chat:context().chat??[]}));},
 async pauseMotives(info){requireThat(enableMotivePrototype,'Motives integration not enabled');return mutate(info,n=>pauseMotives(n,info,context().chat??[]));},async previewResume(info){requireThat(enableMotivePrototype&&isDeepEqual(info,host.identity()),'Active story changed');return previewResume(await store.read(),info,context().chat??[]);},async resumeMotives(info,plan,choices,confirmed){requireThat(enableMotivePrototype,'Motives integration not enabled');return mutate(info,n=>resumeMotives(n,info,context().chat??[],plan,choices,confirmed));},
 async returnAutomaticWorld(info){const r=await mutate(info,n=>{requireThat(info.story&&info.owner,'No active story');const links=n.library.chatLinks??=[];const x=links.find(x=>x.key===info.story);if(x)x.worldId=null;else links.push({key:info.story,worldId:null});return syncWorld(n,info,idFactory);});await capture('resume',host.identity(),host.messages());return r;},
 async selectWorld(info,id,scope){const r=await mutate(info,n=>chooseWorld(n,{info,id,scope}));await capture('resume',host.identity(),host.messages());return r;},
 async saveMemory(command){return mutate(command.info,n=>{
  if(command.draftId){const d=(n.memoryDrafts??[]).find(x=>x.id===command.draftId);requireThat(d&&d.world===command.world&&d.story===command.info.story,'Draft unavailable');const live=bookmarkSource(context().chat,d.sourceMessage,d.range);requireThat(isDeepEqual(live.source,d.source)&&isDeepEqual(live.messages,d.bookmark),'Draft source changed');const result=saveMemory(n,command);n.memoryDrafts=n.memoryDrafts.filter(x=>x.id!==d.id);return result;}
  return saveMemory(n,command);});},
 async previewTransfer(command){const n=await store.read();requireThat(isDeepEqual(command.info,host.identity()),'Active story changed');return previewMemoryTransfer(n.library,{...command,idFactory,clock});},async applyTransfer(plan){return mutate(plan.info,n=>applyMemoryTransfer(n,plan));},async deleteMemory(command){return mutate(command.info,n=>deleteMemory(n,command));},async pin(command){return mutate(command.info,n=>setContextPin(n,command));},
 async previewPersonality(command){const e=await store.read();requireThat(isDeepEqual(command.info,host.identity()),'Active story changed');return personalityJob(e,{...command,chat:context().chat??[],player:context().name1,id:command.id??idFactory()});},async requestPersonality(plan){const e=await store.read(),info=host.identity();const fresh=personalityJob(e,{...plan,info,chat:context().chat??[],player:context().name1});requireThat(isDeepEqual(plan,fresh),'История или анкета изменилась.');await dispatcher.enqueue(fresh);wake();return fresh.id;},async partialPersonality(id){const e=await store.read();return stopped?null:partialPersonality(e,id,(j,n)=>host.sourceValid(j,n));},async discardPersonality(id){return localMutation(n=>{n.personalityDrafts=(n.personalityDrafts??[]).filter(d=>d.id!==id);});},
 async requestMemoryDraft(command){const info=command.info;const state=await store.read();requireThat(!stopped&&isDeepEqual(info,host.identity()),'Active story changed');const job=memoryDraftJob(state,{...command,id:command.id??idFactory(),chat:context().chat,player:context().name1});await dispatcher.enqueue(job);wake();return job.id;},
 async flushEvents(){await tail;},stop(){stopped=true;promptState=null;commitListeners.clear();off();clearInjection(true);}};
}
