import {extractModelObject} from './profiles.mjs';

// Only fixed diagnoses may reach the UI or a follow-up request.
const reasons=new Map([
 ['Пустой ответ ИИ.','Сразу начни ответ с символа { и закончи символом }.'],
 ['Нет полного объекта JSON.','Верни объект, без текста, списка, Markdown и комментариев.'],
 ['В ответе только рассуждения.','Пропусти объяснения и верни итоговый объект.'],
 ['Незавершённый JSON.','Сократи формулировки и закрой все скобки.'],
 ['Некорректный или неоднозначный JSON.','Только один объект. Экранируй кавычки внутри строк.'],
 ['Повторяющееся поле JSON.','Укажи каждое поле ровно один раз.'],
 ['Некорректная структура JSON.','Обязательное поле updates — массив, даже при отсутствии изменений.'],
 ['Несколько вариантов ответа или неверная обёртка.','Верни один итоговый объект без массива вариантов.']
]);
export function motiveDiagnosis(message){return reasons.has(message)?message:'';}
export function formatRule(previous){
 const reason=motiveDiagnosis(previous);
 return (reason?' Повтор проверки. '+reason+' '+reasons.get(reason):'')+
 ' Ответ — ровно один JSON-объект. Первое поле "updates" всегда массив. Если нет изменений, верни {"updates":[]} с дополнительными полями, запрошенными выше. Никаких пояснений за пределами JSON.';
}
function invalid(msg){throw new SyntaxError(msg);}
export function parseMotive(raw,prepared){
 let body=String(raw??'').trim();
 if(!body)invalid('Пустой ответ ИИ.');
 if(/^<think>/i.test(body)){
  if(!/<\/think>/i.test(body))invalid('В ответе только рассуждения.');
  body=body.replace(/^<think>[\s\S]*?<\/think>/i,'').trim();
  if(!body)invalid('В ответе только рассуждения.');
 }
 // Unwrap one complete JSON string, never unescape fragments of prose.
 if(body.startsWith('"')){
  try{body=JSON.parse(body).trim();}catch{invalid('Некорректный или неоднозначный JSON.');}
 }
 const fence=body.match(/^(`{3}|~~~)(?:json)?\s*([\s\S]*?)\s*\1$/i);
 if(fence)body=fence[2].trim();
 const normalized=body.replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g,(t,i)=>{
  if(t!==',')return t;
  let prev=i-1;while(prev>=0&&/\s/.test(body[prev]))prev--;
  return prev>=0&&/["}\]0-9el]/.test(body[prev])?'':t;
 });
 let text=normalized;
 if(text.startsWith('[')){
  let array;
  try{array=JSON.parse(text);}catch{invalid('Некорректный или неоднозначный JSON.');}
  if(array.length!==1||!array[0]||Array.isArray(array[0])||typeof array[0]!=='object')
   invalid('Несколько вариантов ответа или неверная обёртка.');
  // Keep original spelling for duplicate-key detection.
  text=text.slice(1,-1);
 }
 const obj=extractModelObject(text,()=>true);
 if(!Object.hasOwn(obj,'updates')&&prepared?.candidates?.length===0){
  const goal=obj.newGoal;
  const discovery=prepared.discovery?.length&&(goal===null||
   (goal&&['npcId','basis','evidence','text'].every(k=>typeof goal[k]==='string'&&goal[k].trim())));
  const review=prepared.review&&typeof obj.keepDelayedGoal==='boolean';
  if((discovery||review)&&Object.keys(obj).every(k=>['newGoal','keepDelayedGoal','propensities','offscreen'].includes(k)))obj.updates=[];
 }
 if(!Array.isArray(obj.updates))invalid('Некорректная структура JSON.');
 return obj;
}
