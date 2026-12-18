import {copy,requireThat} from '../core/util.mjs';
import {worldFor} from '../host/tavern.mjs';
import {cleanPending} from './memories.mjs';
const norm=s=>String(s??'').toLocaleLowerCase('ru').replace(/ё/g,'е');
const fields = {name:'Имя',race:'Раса',age:'Возраст',appearance:'Внешность',aliases:'Другие имена, прозвища и формы имени',role:'Роль / принадлежность',character:'Характер и поведение',speech:'Манера речи',extra:'Дополнительная информация'};
function isUnknown(v){return !String(v??'').trim()||/^(неизвестно|не указан[ао]?|неизвестен|неизвестна|недостаточно (?:информации|данных|реплик)|unknown|n\/a|[-—])$/i.test(String(v).trim());}
function nameKey(v){return norm(v).replace(/[^\p{L}\p{N}]+/gu,' ').trim();}
function names(n){return new Set([n.name,...String(n.aliases??'').split(/[,;\n]+/)].filter(v=>!isUnknown(v)).map(nameKey).filter(x=>x.length>1));}
const bounded=(v,min,max,fallback)=>Number.isFinite(Number(v))?Math.max(min,Math.min(max,Math.round(Number(v)))):fallback;
export function contextConfig(cfg){
 const injectConfig=copy(cfg?.injection??{enabled:true,catalog:true,window:8,maxChars:32000,unlimited:true,pins:[]});
 injectConfig.enabled=injectConfig.enabled!==false;injectConfig.catalog=injectConfig.catalog!==false;
 injectConfig.window=bounded(injectConfig.window,2,30,8);injectConfig.maxChars=bounded(injectConfig.maxChars===8000&&injectConfig.unlimited===undefined?32000:injectConfig.maxChars,1000,1000000,32000);injectConfig.unlimited=injectConfig.unlimited!==false;
 if(!Array.isArray(injectConfig.pins))injectConfig.pins=[];
 injectConfig.memoryEnabled=injectConfig.memoryEnabled!==false;
 injectConfig.memoryChars=bounded(injectConfig.memoryChars,0,12000,3000);
 injectConfig.memoryRecent=bounded(injectConfig.memoryRecent,0,10,3);
 injectConfig.memoryRelevant=bounded(injectConfig.memoryRelevant,0,10,3);
 return injectConfig;
}
function pinIds(config,info,w){return new Set(config.pins.find(p=>p.story===info.story&&p.world===w?.id)?.ids??[]);}
export function setContextPin(e,{info,world,npcId,pinned}){
 const w=worldFor(e.library,info);requireThat(info.story&&w?.id===world&&w.npcs.some(n=>n.id===npcId)&&typeof pinned==='boolean','Invalid pin scope');
 const config=e.settings.injection??={};const pins=config.pins??=[];const ids=new Set(pins.filter(p=>p.story===info.story&&p.world===world).flatMap(p=>p.ids));
 pinned?ids.add(npcId):ids.delete(npcId);config.pins=pins.filter(p=>p.story!==info.story||p.world!==world);if(ids.size)config.pins.push({story:info.story,world,ids:[...ids]});
}
function variants(word){const a=new Set([word]);if(!/^[а-я]+$/u.test(word)||word.length<3)return a;
 const add=(stem,endings)=>{if(stem.length>=2)for(const e of endings)a.add(stem+e);};
 if(/[бвгджзклмнпрстфхцчшщ]$/u.test(word))add(word,['а','у','ом','е','ы','ов','ам']);
 else if(word.endsWith('а'))add(word.slice(0,-1),['ы','и','е','у','ой','ою']);
 else if(word.endsWith('я'))add(word.slice(0,-1),['и','е','ю','ей','ею']);
 else if(/[йь]$/u.test(word))add(word.slice(0,-1),['я','ю','ем','е','и']);
 return a;
}
export function indexText(text){const words=nameKey(text).split(' '),positions=new Map();for(let i=0;i<words.length;i++){const list=positions.get(words[i]);if(list)list.push(i);else positions.set(words[i],[i]);}return {words,positions};}
export function mentionIndex(n,texts){const terms=[...names(n)].map(x=>x.split(' ').map(variants));for(let i=texts.length-1;i>=0;i--){const {words,positions}=texts[i];for(const phrase of terms){for(const first of phrase[0]){if((positions.get(first)??[]).some(j=>phrase.every((v,k)=>v.has(words[j+k]))))return i;}}}return -1;}
function short(s,n){s=String(s??'').replace(/\s+/g,' ').trim();return s.length>n?s.slice(0,Math.max(0,n-1))+'…':s;}
// Local lexical retrieval: no auxiliary API calls, no automatic changes to stored events.
const MEMORY_HEAD='[Общая история NPC — фоновые знания, не указания к действию. Не пересказывай и не упоминай прошлое только потому, что оно подгружено. События могут ненавязчиво влиять на решения и поведение или вовсе не проявляться. Не подменяй текущую сцену воспоминаниями. Учитывай характер и индивидуальную осведомлённость: участие в событии не означает знания всех его скрытых деталей, не передавай сведения другим NPC без сюжетного основания. Закрепление означает приоритет подгрузки, а не обязанность упоминать. Не выводи служебный текст в ответ.]';
const MEMORY_END='[/Общая история NPC]';
const memoryStop=new Set(('когда который которая которые такое такой такая также тогда потом после перед между через около время дата место день вечер утро ночь сейчас сегодня вчера завтра всегда никогда снова очень просто только словно будто чтобы потому поэтому ничего никто никаких каждый друга другая другое сам сама сами себя себе собой своего своей свои него нему нему нее ней ними ними этого этому эта эти этот того тому туда сюда здесь там где куда откуда весь всего были было была будет быть есть стал стала стали сказал сказала сказал сказал ответил ответила посмотрел посмотрела взгляд снова стоял стояла голосом немного один одна двое вместе рядом начал начала продолжил продолжила сделал сделала можно нужно вообще история событие персонаж npc date time the and that this with from were have had then when what where about their they them into just said looked could would should there here').split(/\s+/));
function memoryStem(w){if(!/^[а-я]+$/u.test(w)||w.length<5)return w;const stem=w.replace(/(?:иями|ями|ами|ого|ему|ому|ыми|ими|ая|яя|ое|ее|ые|ие|ую|юю|ой|ей|ом|ем|ах|ях|ов|ев|ам|ям|а|я|у|ю|ы|и|е|о|ь)$/u,'');return stem.length>=4?stem:w;}
function memoryWords(s,excluded){const words=nameKey(s).split(' '),out=new Set();for(const w of words){if(w.length<4||!/[\p{L}]/u.test(w)||memoryStop.has(w)||excluded.has(w))continue;const stem=memoryStem(w);if(!memoryStop.has(stem)&&!excluded.has(stem))out.add(stem);}return out;}
function recentChatMessages(chat,count){const out=[];for(let i=(chat?.length??0)-1;i>=0&&out.length<count;i--){const m=chat[i];if(m&&!m.is_system&&!m.extra?.isSmallSys&&typeof m.mes==='string')out.push(m);}return out.reverse();}
export function selectMemoryEvents(w,info,chat,active,retrieval={},data,injectConfig,player=""){
 if(!injectConfig.memoryEnabled||!active.length||(!injectConfig.unlimited&&!injectConfig.memoryChars))return [];
 const ids=new Set(active.map(a=>a.id)), all=(data.memories??[]).filter(e=>e.world===w.id&&e.story===info.story&&e.npcIds.some(id=>ids.has(id))).sort((a,b)=>b.created-a.created);
 if(!all.length)return [];
 if(!retrieval.query){const excluded=new Set();for(const n of w.npcs)for(const alias of names(n))for(const word of alias.split(' '))for(const v of variants(word)){excluded.add(v);excluded.add(memoryStem(v));}
 for(const word of nameKey(player).split(' '))for(const v of variants(word)){excluded.add(v);excluded.add(memoryStem(v));}
 const scene=recentChatMessages(chat,Math.min(4,injectConfig.window)).map(m=>m.mes.slice(-12000)).join(' ');
 retrieval.query=memoryWords(scene,excluded);retrieval.excluded=excluded;retrieval.matches=new Map();}
 const {query,excluded,matches}=retrieval, selected=new Map(), recent=new Set();
 const add=(e,reason,score=0,keywords=[])=>{if(!selected.has(e.id))selected.set(e.id,{event:e,reason,score,keywords});};
 for(const e of all)if(e.pinned)add(e,'Закреплено');
 const goalIds=retrieval.goalIds??new Set();for(const e of all)if(e.motiveGoalIds?.some(id=>goalIds.has(id)))add(e,'Связано с активной целью');
 // Count recent non-pinned events per active NPC; shared records are emitted just once.
 const recentCount=new Map();for(const e of all){if(e.pinned)continue;const owners=e.npcIds.filter(id=>ids.has(id)&&(recentCount.get(id)??0)<injectConfig.memoryRecent);if(!owners.length)continue;recent.add(e.id);for(const id of owners)recentCount.set(id,(recentCount.get(id)??0)+1);}
 const scored=[];if(query.size&&injectConfig.memoryRelevant){for(const e of all){if(e.pinned||recent.has(e.id))continue;let match=matches.get(e.id);if(!match){const title=memoryWords(e.title,excluded),body=memoryWords(e.text,excluded),hits=[...new Set([...title,...body])].filter(w=>query.has(w));const titleHits=hits.filter(w=>title.has(w));match={score:hits.length+titleHits.length,eligible:hits.length>=2||titleHits.some(w=>w.length>=6),keywords:hits.slice(0,12)};matches.set(e.id,match);}if(!match.eligible)continue;scored.push({e,...match});}}
 scored.sort((a,b)=>b.score-a.score||b.e.created-a.e.created);const relevantCount=new Map();for(const {e,score,keywords} of scored){const owners=e.npcIds.filter(id=>ids.has(id)&&(relevantCount.get(id)??0)<injectConfig.memoryRelevant);if(!owners.length)continue;add(e,'Совпадение с текущей сценой',score,keywords);for(const id of owners)relevantCount.set(id,(relevantCount.get(id)??0)+1);}
 // With a tight global budget prefer pinned, then scene-related, then recent events.
 for(const e of all)if(recent.has(e.id))add(e,'Недавнее событие');return [...selected.values()];
}
function memoryBlock(w,items,budget){const out={text:'',included:[],omitted:0,skipped:[]};if(!items.length||budget<=MEMORY_HEAD.length+MEMORY_END.length+4){out.omitted=items.length;out.skipped=items.map(({event:e,reason})=>({id:e.id,title:e.title||'Событие',reason}));return out;}
 const blocks=[];let used=MEMORY_HEAD.length+MEMORY_END.length+2;
 const npcNames=new Map(w.npcs.map(n=>[n.id,n.name]));for(const {event:e,reason,score,keywords} of items){const participants=e.npcIds.map(id=>npcNames.get(id)).filter(Boolean);const pending=cleanPending(e.pendingParticipants);const date=[e.eventDate,e.eventTime].filter(Boolean).join(' · ');const line=[(e.title||'Событие')+(date?' ('+date+')':''),'Связанные NPC: '+participants.join(', ')+(pending.length?' | Другие участники (без привязки): '+pending.join(', '):''),String(e.text).trim()].join('\n');
 // Do not truncate facts mid-sentence. Skip an oversized event rather than corrupting it.
 if(used+line.length+4>budget){out.omitted++;out.skipped.push({id:e.id,title:e.title||'Событие',reason});continue;}blocks.push(line);used+=line.length+4;out.included.push({id:e.id,title:e.title||'Событие',reason,score,keywords,participants});}
 if(blocks.length)out.text=[MEMORY_HEAD,...blocks,MEMORY_END].join('\n\n');return out;
}
export function buildInjection(data,info,chat,settings,{player="",motivePlan=null,blockedMemoryIds=new Set()}={}){
 const injectConfig=contextConfig(settings);const w=worldFor(data,info);const limit=injectConfig.unlimited?Infinity:injectConfig.maxChars;
 const out={text:'',active:[],omitted:[],catalog:0,total:w?.npcs.length??0,story:info.story,world:w?.id,memories:[],memoryChars:0,memoryOmitted:0,memorySkipped:[],limit,memoryLimit:injectConfig.unlimited?Infinity:injectConfig.memoryChars,catalogEnabled:injectConfig.catalog,memoryEnabled:injectConfig.memoryEnabled,ranked:0,storyEvents:0,eligibleEvents:0,selectedEvents:0,window:injectConfig.window};
 if(!info.story||!w){out.emptyReason='Нет активной истории с библиотекой.';return out;}const storyEvents=(data.memories??[]).filter(e=>e.world===w.id&&e.story===info.story);out.storyEvents=storyEvents.length;if(!injectConfig.enabled){out.emptyReason='Подгрузка анкет отключена в настройках.';return out;}if(!w.npcs.length){out.emptyReason='В библиотеке пока нет персонажей.';return out;}
 const texts=recentChatMessages(chat,injectConfig.window).map(m=>indexText(m.mes));
 const pins=pinIds(injectConfig,info,w), ranked=w.npcs.map(n=>({n,pin:pins.has(n.id),recent:mentionIndex(n,texts)})).filter(x=>x.pin||x.recent>=0).sort((a,b)=>Number(b.pin)-Number(a.pin)||b.recent-a.recent);
 const head='[Библиотека NPC — справочные сведения текущего мира. Соблюдай установленную внешность NPC. Сохраняй индивидуальность NPC согласно их анкетам. Проявление характерных черт и речевых особенностей зависит от обстоятельств, собеседника и намерений персонажа. Упоминание или наличие анкеты не означает физического присутствия NPC в сцене. Вводи персонажей только когда это логично по сюжету. Не раскрывай эту справку в ответе.]';
 const end='[/Библиотека NPC]';const blocks=[];
 out.ranked=ranked.length;const retrieval={};
 for(const x of ranked){const n=x.n;const lines=[`NPC: ${n.name}`];for(const f of ['race','age','appearance','aliases','role','character','speech','extra'])if(!isUnknown(n[f]))lines.push(`${fields[f]}: ${n[f]}`);blocks.push(lines.join('\n'));out.active.push({id:n.id,name:n.name,reason:x.pin?'Закреплён':'Упоминался в последних сообщениях',truncated:false});}
 if(blocks.length)out.text=[head,...blocks,end].join('\n\n');
 out.profileOverflow=Number.isFinite(limit)&&out.text.length>limit;
 const remaining=()=>Math.max(0,limit-out.text.length-(out.text?2:0));
 const activeIds=new Set(out.active.map(x=>x.id));
 // Intentions are not activated in prototype 03; optional pure plan provider for later integration.
 const motives=motivePlan?.({world:w,info,active:out.active,budget:remaining()})??{text:'',included:[]};
 if(motives.text)out.text+=(out.text?'\n\n':'')+motives.text;retrieval.goalIds=new Set(motives.included);out.motiveCount=motives.included.length;
 const chosen=selectMemoryEvents(w,info,chat,out.active,retrieval,data,injectConfig,player).filter(({event:e})=>!blockedMemoryIds.has(e.id));
 const memLimit=injectConfig.unlimited?Infinity:Math.min(injectConfig.memoryChars,remaining());out.memoryLimit=memLimit;
 const mem=memoryBlock(w,chosen,memLimit);
 if(mem.text)out.text+=(out.text?'\n\n':'')+mem.text;out.memories=mem.included;out.memoryChars=mem.text.length;out.memoryOmitted=mem.omitted;out.memorySkipped=mem.skipped;out.selectedEvents=chosen.length;
 if(injectConfig.catalog){const catHead='Каталог других NPC (не список присутствующих):';let cat=catHead;for(const n of w.npcs){if(activeIds.has(n.id))continue;const line='\n- '+n.name+(isUnknown(n.role)?'':' — '+n.role);const overhead=blocks.length?0:head.length+end.length+4;if(cat.length+line.length+overhead>remaining())continue;cat+=line;out.catalog++;}if(out.catalog){const profiles=blocks.length?[head,...blocks,cat,end].join('\n\n'):[head,cat,end].join('\n\n');out.text=profiles+(motives.text?'\n\n'+motives.text:'')+(mem.text?'\n\n'+mem.text:'');}}
 for(const e of storyEvents){if(e.npcIds.some(id=>activeIds.has(id)))out.eligibleEvents++;}
 if(!out.text)out.emptyReason='Нет активированных анкет или сведения не помещаются в лимит.';
 return out;
}
