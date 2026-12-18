import {copy,requireThat,isDeepEqual} from '../core/util.mjs';
import {messageFingerprint} from '../modules/motives-ai.mjs';
export const legacyKey='npc_library_ru_v1';
// Pure host identity conventions copied from Beta.7. Never derive story from UI selection.
export function activeInfo(c){const reported=c.getCurrentChatId?.();const id=reported==null||reported===''?c.chatId:reported;const g=c.groupId;let owner=null,name='';if(g!=null&&g!==''){owner='group:'+String(g);name=c.groups?.find(x=>String(x.id)===String(g))?.name??'Групповой чат';}else{const ch=c.characterId!=null?c.characters?.[c.characterId]:null;if(ch?.avatar){owner='card:'+ch.avatar;name=ch.name??ch.data?.name??'Рассказчик';}}return {owner,name,story:owner&&id!=null&&id!==''?JSON.stringify([owner,String(id)]):null,legacy:c.chatMetadata?.[legacyKey]?.worldId};}
export function storyMessages(c){return (c.chat??[]).filter(m=>!m.is_system&&!m.extra?.isSmallSys&&typeof m.mes==='string'&&m.mes.trim()).map(m=>({role:m.is_user?'Игрок':'Рассказчик',text:m.mes}));}
export function worldFor(l,info){if(!info.owner)return null;const explicit=(l.chatLinks??[]).find(x=>x.key===info.story);let id=explicit ? explicit.worldId : info.legacy;if(!l.worlds.some(w=>w.id===id))id=(l.cardLinks??[]).find(x=>x.key===info.owner)?.worldId;return l.worlds.find(w=>w.id===id)??null;}
export function hostAdapter({context,domBusy=()=>false}){
 let generating=false,enabled=true;const c=()=>context();
 return {available:()=>enabled&&!generating&&!domBusy(),identity:()=>activeInfo(c()),messages:()=>storyMessages(c()),excluded:()=>[c().name1,c().name2,activeInfo(c()).name].filter(Boolean),
 jobAvailable(j,e){if(j.kind==='scan'&&j.origin!=='manual'&&!e.settings.detection?.auto)return false;return activeInfo(c()).story===j.story&&worldFor(e.library,activeInfo(c()))?.id===j.world;},
 sourceValid(j,e){if(j.kind==='motive'){let h=2166136261;const chat=c().chat??[];if(!Number.isInteger(j.anchor?.index)||j.anchor.index<0||j.anchor.index>=chat.length)return false;for(let i=0;i<=j.anchor.index;i++){const f=messageFingerprint(chat[i]);for(let k=0;k<f.length;k++)h=Math.imul(h^f.charCodeAt(k),16777619);if(i===j.anchor.index&&(f!==j.anchor.fingerprint||`${i}:${h>>>0}`!==j.anchor.prefix))return false;}}if(j.kind==='memoryDraft'&&(!Array.isArray(j.bookmark)||!j.bookmark.every(m=>{const x=c().chat?.[m.index];return x&&!x.is_system&&!x.extra?.isSmallSys&&x.mes===m.text&&(x.is_user?'Игрок':'Рассказчик')===m.role;})))return false;return enabled&&this.jobAvailable(j,e)&&Array.isArray(j.source?.messages)&&Number.isInteger(j.source.offset)&&j.source.offset>=0&&isDeepEqual(storyMessages(c()).slice(j.source.offset,j.source.offset+j.source.messages.length),j.source.messages);},
 async generate(prepared){requireThat(this.available(),'Host busy');requireThat(typeof c().generateRaw==='function','generateRaw missing');const {systemPrompt,prompt,trimNames}=prepared;return c().generateRaw({systemPrompt,prompt,trimNames});},
 subscribe(onEvent){const initial=c(),et=initial.eventTypes??initial.event_types,source=initial.eventSource;requireThat(et&&typeof source?.on==='function'&&(typeof source.removeListener==='function'||typeof source.off==='function'),'Event API missing');const subscriptions=[];const add=(key,fn)=>{if(et[key]){source.on(et[key],fn);subscriptions.push([et[key],fn]);}};
 add('GENERATION_STARTED',(type,_options,dry)=>{if(!dry&&['normal','regenerate','swipe','continue','append'].includes(type??'normal'))generating=true;});
 for(const key of ['GENERATION_ENDED','GENERATION_STOPPED'])add(key,()=>{generating=false;onEvent(key,this.identity(),this.messages());});
 for(const key of ['MESSAGE_RECEIVED','MESSAGE_EDITED','MESSAGE_SWIPED','MESSAGE_DELETED','CHAT_CHANGED'])add(key,()=>onEvent(key,this.identity(),this.messages()));
 return ()=>{enabled=false;for(const [event,fn] of subscriptions)(source.off??source.removeListener).call(source,event,fn);};
 }
 };
}
