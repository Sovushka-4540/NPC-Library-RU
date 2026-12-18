// Two recent measurements per operation type, scoped to this runtime only.
// No messages, prompts, model responses or errors are retained.
export function createTiming(now=()=>performance.now(),wall=()=>Date.now()){
    const latest=new Map(),lastRequest=new Map();
    function start(job){
        if(!['scan','motive'].includes(job.kind))return null;
        const previous=latest.get(job.kind);
        const group=job.group??job.id;
        const resume=previous?.group===group && previous.story===job.story && previous.world===job.world;
        const m=resume?previous:{
            group,world:job.world,story:job.story,kind:job.kind,start:now(),
            queue:Number.isFinite(job.created)&&job.origin!=='legacy'?Math.max(0,wall()-job.created):null,
            requests:0,chars:0,lastChars:0,api:0,apiStart:null,prep:null
        };
        m.end=null;m.status='Выполняется';
        latest.set(job.kind,m);
        return m;
    }
    async function request(m,p,send){
        if(!m)return send();
        m.apiStart=now();
        m.prep??=m.apiStart-m.start;
        m.requests++;
        m.lastChars=(p.systemPrompt?.length??0)+(p.prompt?.length??0);
        m.chars+=m.lastChars;
        lastRequest.set(m.kind,m);
        try{return await send()}
        finally{m.api+=now()-m.apiStart;m.apiStart=null}
    }
    function finish(m,result){
        if(!m)return;
        m.end=now();
        m.status=result==='done'?'Завершено':result==='failed'?'Ошибка':result==='retry-ready'?'Повтор':result==='host-busy'?'Отложено':'Прервано';
    }
    function read(kind,story,world){
        return [...new Set([latest.get(kind),lastRequest.get(kind)])]
            .filter(m=>m && m.story===story && m.world===world).map(m=>({...m}));
    }
    return {start,request,finish,read};
}
