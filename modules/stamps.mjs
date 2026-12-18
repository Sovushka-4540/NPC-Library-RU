const readText=(v,max=Infinity)=>typeof v==='string'?v.slice(0,max):'';
export function storyHeader(raw){
 return String(raw??'').slice(0,12000).replace(/<!--[^]*?-->/g,'').replace(/<(?:style|script)\b[^>]*>[^]*?<\/(?:style|script)>/gi,'').replace(/<br\s*\/?\s*>|<\/(?:div|p|section|header|li|tr|h[1-6])\s*>/gi,'\n').replace(/<[^>]+>/g,tag=>/^<\/?(?:date|time|дата|время|игровая дата|игровое время|дата события|время события)\s*>$/iu.test(tag)?tag:' ').replace(/&(?:nbsp|ensp|emsp|thinsp);|&#(?:160|8239);|&#x(?:a0|202f);/gi,' ').replace(/&middot;|&#183;|&#x[bB]7;/gi,'·').replace(/\*\*|__|`/g,'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean).slice(0,12).join('\n').slice(0,2400);
}
export function parseStoryStamp(raw){
 const header=storyHeader(raw);
 const dateLabel='(?:date|дата|игровая дата|дата события)';
 const timeLabel='(?:time|время|игровое время|время события)';
 const get=(name,other)=>{
  const tag=header.match(new RegExp('<'+name+'\\s*>\\s*([^<>\\r\\n]+?)\\s*</'+name+'\\s*>','iu'));
  if(tag)return tag[1].trim();
  const field=header.match(new RegExp('(?:^|[\\s\\[({|;,>])'+name+'\\s*[:：=]\\s*([^\\r\\n|;\\]<>}]+)','iu'));
  if(!field)return '';
  return field[1].split(new RegExp('(?:\\s*[,–—]\\s*|\\s+)'+other+'\\s*[:：=]','iu'))[0].trim().replace(/\s*\)\s*$/,'');
 };
 let date=get(dateLabel,timeLabel),time=get(timeLabel,dateLabel);
 // Require a recognizable time, and avoid treating narrative text as a timestamp.
 const clock=time.match(/(?:^|\s)([0-2]?\d:[0-5]\d(?::[0-5]\d)?(?:\s*(?:am|pm))?)(?=\s|$|[,.)])/i);
 time=clock?clock[1].trim():'';
 if(!date&&!time){
  const combined=header.match(/^\s*\[\s*(\d{1,4}[./-]\d{1,2}[./-]\d{1,4}(?:\s*,\s*[\p{L}]+)?)\s*[|;,—]\s*([0-2]?\d:[0-5]\d(?::[0-5]\d)?)\s*\]/mu);
  if(combined){date=combined[1];time=combined[2];}
  if(!date&&!time){
   const lines=header.split('\n').slice(0,6);const day='(?:понедельник|вторник|среда|четверг|пятница|суббота|воскресенье|monday|tuesday|wednesday|thursday|friday|saturday|sunday)';
   const clock='((?:[01]?\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d)?)',numeric='(\\d{1,4}[./-]\\d{1,2}[./-]\\d{1,4})';
   const sep='\\s*(?:[·•|,;—–]\\s*)?',weekday='(?:'+day+sep+')?';
   const forward=new RegExp('^'+clock+sep+weekday+numeric+'(?:\\s*'+day+')?$','iu'),reverse=new RegExp('^'+weekday+numeric+sep+clock+'$','iu');
   for(let i=0;i<lines.length;i++){const a=lines[i].replace(/^[\[({]+|[\])}]+$/g,'').trim();const options=[a];if(i+1<lines.length)options.push(a+' '+lines[i+1]);if(i+2<lines.length)options.push(a+' '+lines[i+1]+' '+lines[i+2]);for(const v of options){let m=v.match(forward);if(m){time=m[1];date=m[2];break;}m=v.match(reverse);if(m){date=m[1];time=m[2];break;}}if(date||time)break;}
  }
 }
 return {date:readText(date,160).trim(),time:readText(time,80).trim()};
}
export function sourceStamp(source){
 if(!source)return {date:'',time:'',index:null};
 for(const m of [...source.messages].reverse()){
  const stamp=parseStoryStamp(m.text);
  if(stamp.date||stamp.time)return {...stamp,index:m.index};
 }
 return {date:'',time:'',index:null};
}
