import {requireThat} from '../core/util.mjs';
import {worldFor} from '../host/tavern.mjs';
const uid=()=>globalThis.crypto.randomUUID();
function put(l,key,worldId){const x=l.find(x=>x.key===key);if(x)x.worldId=worldId;else l.push({key,worldId});}
export function createWorld(e,{name,id=uid()}){const l=e.library;requireThat(typeof name==='string'&&name.trim()&&name.trim().length<=200&&typeof id==='string'&&id&&!l.worlds.some(w=>w.id===id)&&l.worlds.length<200,'Invalid new world');const w={id,name:name.trim(),npcs:[]};l.worlds.push(w);return w;}
export function syncWorld(e,info,idFactory=uid){if(!info.owner)return null;const l=e.library;let w=worldFor(l,info);if(!w){w=createWorld(e,{name:info.name||'Рассказчик',id:idFactory()});put(l.cardLinks??=[],info.owner,w.id);}l.selected=w.id;return w.id;}
export function chooseWorld(e,{info,id,scope}){const l=e.library;requireThat(l.worlds.some(w=>w.id===id),'World missing');requireThat(['story','card','local'].includes(scope),'Invalid world scope');if(scope==='story'){requireThat(info.story&&info.owner,'No active story');put(l.chatLinks??=[],info.story,id);}else if(scope==='card'){requireThat(info.owner,'No active owner');put(l.cardLinks??=[],info.owner,id);if(info.story)put(l.chatLinks??=[],info.story,null);}else requireThat(!info.owner,'Local selection only outside chat');l.selected=id;return id;}
export function renameWorld(e,{id,name,base}){const w=e.library.worlds.find(w=>w.id===id);requireThat(w&&w.name===base&&typeof name==='string'&&name.trim()&&name.trim().length<=200,'World changed or invalid name');w.name=name.trim();}
// Destructive world operations wait for the UI confirmation and motives lifecycle module.
