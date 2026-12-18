import {isDeepEqual, plain, requireThat} from './util.mjs';
import {storyMessages} from '../host/tavern.mjs';
import {fingerprints} from '../modules/motives.mjs';

const sameScope=(a,b)=>a.story===b.story && a.world===b.world && a.generation===b.generation;
function matches(job,marks){
    const mark=marks.get(job.anchor?.index);
    return mark && mark.fingerprint===job.anchor.fingerprint && mark.prefix===job.anchor.prefix;
}

// Only compress jobs whose complete source can be reconstructed exactly.
// A changed earlier message or different swipe must start a separate snapshot.
export function packMotiveJobs(jobs){
    const candidates=jobs.filter(j=>j.kind==='motive' && Array.isArray(j.chat) &&
        j.chat.length && j.chat.length===j.anchor?.index+1 && j.chat.every(plain) &&
        typeof j.story==='string' && typeof j.world==='string' && Number.isSafeInteger(j.generation));
    if(candidates.length<2)return null;
    const pools=[],refs=new Map(),latest=new Map();
    for(const j of candidates.sort((a,b)=>b.chat.length-a.chat.length)){
        if(!isDeepEqual(j.source,{offset:0,messages:storyMessages({chat:j.chat})}))continue;
        const key=JSON.stringify([j.story,j.world,j.generation]);
        const branches=latest.get(key)??[];
        let pool=branches.find(p=>matches(j,p.marks)&&j.chat.every((m,i)=>isDeepEqual(m,p.chat[i])));
        if(!pool){
            const marks=fingerprints(j.chat);
            if(!matches(j,marks))continue;
            pool={chat:j.chat,index:pools.length,marks};
            branches.push(pool);
            latest.set(key,branches);
            pools.push({story:j.story,world:j.world,generation:j.generation,chat:j.chat});
        }
        if(matches(j,pool.marks))refs.set(j,pool.index);
    }
    if(refs.size===pools.length)return null;
    return {motiveSources:pools,jobs:jobs.map(j=>refs.has(j)?
        {...j,chat:refs.get(j),source:j.source.messages.length}:j)};
}

// Called on a detached database snapshot only. No references into live Tavern data.
export function restoreMotiveJobs(state){
    const pools=state.motiveSources;
    requireThat(Array.isArray(pools)&&pools.length>0,'Missing motive sources');
    const prepared=new Map();
    for(const j of state.jobs){
        if(j.kind!=='motive')continue;
        if(Array.isArray(j.chat)&&plain(j.source))continue;
        const index=j.chat,pool=pools[index],end=j.anchor?.index;
        requireThat(Number.isSafeInteger(index)&&index>=0&&plain(pool)&&sameScope(j,pool)
            && Array.isArray(pool.chat)&&Number.isSafeInteger(end)&&end>=0&&end<pool.chat.length,
            'Invalid motive reference');
        if(!prepared.has(index)){
            requireThat(pool.chat.every(plain),'Invalid motive history');
            prepared.set(index,{marks:fingerprints(pool.chat),used:0});
        }
        const entry=prepared.get(index);
        requireThat(matches(j,entry.marks),'Motive history changed');
        entry.used=Math.max(entry.used,end+1);
        j.chat=pool.chat.slice(0,end+1);
        const messages=storyMessages(j);
        requireThat(j.source===messages.length,'Invalid motive message count');
        j.source={offset:0,messages};
    }
    requireThat(prepared.size===pools.length && pools.every((p,i)=>prepared.get(i).used===p.chat.length),
        'Unused motive history');
    delete state.motiveSources;
}
