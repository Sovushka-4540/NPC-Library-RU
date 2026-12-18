import {createStore,webLockProvider} from '../core/store.mjs';
import {freshSettings} from '../modules/settings.mjs';
import {legacyKey} from './tavern.mjs';
import {requireThat,plain} from '../core/util.mjs';

const previous='Не удалось связать прежнюю библиотеку с профилем. Проверь адрес Таверны и профиль браузера. Данные сохранены.';

// The profile id lives in Tavern. The library lives in the browser.
// An existing id always goes through normal migration, never fresh initialization.
export async function resolveProfile(c,storage,active){
 const settings=c.extensionSettings;
 requireThat(plain(settings),'Настройки Таверны недоступны.');
 if(Object.hasOwn(settings,legacyKey)){
  const id=settings[legacyKey]?.profileId;
  requireThat(typeof id==='string' && id.trim(),previous);
  return id;
 }
 requireThat(typeof c.saveSettingsDebounced==='function' && storage?.createInstance,'Хранилище Таверны недоступно.');
 const lock=webLockProvider();
 return lock('npc_library_ru_v2:first-run',async()=>{
  const db=storage.createInstance({name:'npc-library-ru',storeName:'libraries'});
  const keys=await db.keys();
  requireThat(Array.isArray(keys)&&keys.length===0&&!Object.hasOwn(settings,legacyKey),previous);
  requireThat(active(),'Подключение отменено.');
  const id=crypto.randomUUID();
  const store=createStore({db,profile:id,lock});
  await store.initializeFresh(true);
  requireThat(!Object.hasOwn(settings,legacyKey),previous);
  settings[legacyKey]=freshSettings(id);
  c.saveSettingsDebounced();
  return id;
 });
}