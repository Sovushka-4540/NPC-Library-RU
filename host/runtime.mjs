// Explicitly invoked bridge. No manifest or self-activation in this prototype.
import {connectPrototype} from '../core/integration.mjs';
import {createStore,webLockProvider} from '../core/store.mjs';
import {mountView} from '../ui/view.mjs';
import {copy,requireThat} from '../core/util.mjs';
import {legacyKey} from './tavern.mjs';
export async function connectRuntime({context,storage,lock,doc=globalThis.document,confirmMigration=false,exclusiveSession=false,freshProfile=false,onError=()=>{},onDownload,confirmAction,shouldRun=()=>true}={}){
 requireThat(confirmMigration===true,'Подключение прототипа требует явного подтверждения.');
 requireThat(doc&&!doc.querySelector('#npc-lib-panel')&&!doc.querySelector('#npc-lib-launch'),'Отключи предыдущую версию библиотеки.');
 requireThat(typeof context==='function'&&typeof storage?.createInstance==='function','API SillyTavern недоступен.');
 const c=context(),settings=copy(c.extensionSettings?.[legacyKey]);requireThat(settings?.profileId,'Профиль библиотеки не найден.');
 const db=storage.createInstance({name:'npc-library-ru',storeName:'libraries'}),locked=lock??webLockProvider();
 const domBusy=()=>{if(!shouldRun())return true;const stop=doc.getElementById('mes_stop');return doc.body.dataset.generating==='true'||!!(stop&&!stop.hidden&&doc.defaultView.getComputedStyle(stop).display!=='none');};
 if(freshProfile){const store=createStore({db,profile:settings.profileId,lock:locked});await store.initializeFresh(true);}
 let app,view,stopped=false;
 try{app=await connectPrototype({db,lock:locked,exclusiveSession,settings,context,domBusy,onError,enableMotivePrototype:true});requireThat(shouldRun(),'Подключение отменено.');view=mountView({app,context,doc,confirmAction,onDownload,notify:onError});}catch(e){app?.stop();throw e;}
 const events=c.eventSource,type=(c.eventTypes??c.event_types)?.CHAT_CHANGED;const changed=()=>view.refreshHost();if(type)events.on(type,changed);
 return {app,view,async inject(chat,_contextSize,_abort,type='normal'){if(!stopped)return app.inject(chat,type,_contextSize);},stop(){if(stopped)return;stopped=true;if(type)(events.off??events.removeListener).call(events,type,changed);view.destroy();app.stop();}};
}
