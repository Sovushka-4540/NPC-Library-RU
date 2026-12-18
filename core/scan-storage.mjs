import {copy, isDeepEqual, plain, requireThat} from './util.mjs';

import {packMotiveJobs,restoreMotiveJobs} from './motive-storage.mjs';

// A batch shares one immutable source in memory. Store it once even with a JSON driver.
// Only compact snapshots use schema 2 so older builds reject unresolved references.
export function packScans(state) {
    const indexes = new Map(), scanSources = [];
    let shared = false;
    const jobs = state.jobs.map(job => {
        if (job.kind !== 'scan') return job;
        if (!Array.isArray(job.source?.messages) || !Number.isSafeInteger(job.source.offset)
            || job.source.offset < 0) return job;
        const source = job.source;
        if (!indexes.has(source)) {
            indexes.set(source, scanSources.length);
            scanSources.push(source);
        } else shared = true;
        return {...job, source: indexes.get(source)};
    });
    const compact=packMotiveJobs(jobs);
    if(compact){
        requireThat(!Object.hasOwn(state,'motiveSources')&&!Object.hasOwn(state,'scanSources'),'Reserved storage field');
        return copy({...state,schemaVersion:3,scanSources,...compact});
    }
    if (!shared) return copy(state);
    requireThat(!Object.hasOwn(state,'scanSources'), 'Reserved scan storage field');
    return copy({...state, schemaVersion: 2, jobs, scanSources});
}

export function unpackScans(raw) {
    if (raw.schemaVersion === 2 || raw.schemaVersion === 3) {
        requireThat(Array.isArray(raw.scanSources) && Array.isArray(raw.jobs), 'Missing scan sources');
        const state = copy(raw);
        for (const job of state.jobs) {
            if (job.kind !== 'scan' || plain(job.source)) continue;
            const index = job.source;
            const source = state.scanSources[index];
            requireThat(Number.isSafeInteger(index) && index >= 0 && plain(source)
                && Array.isArray(source.messages) && Number.isSafeInteger(source.offset)
                && source.offset >= 0, 'Invalid scan source');
            job.source = source;
        }
        if(raw.schemaVersion===3)restoreMotiveJobs(state);
        delete state.scanSources;
        state.schemaVersion = 1;
        return state;
    }
    // Old test.1 queues contain separate but identical snapshots. Never merge by offset alone.
    if (raw.schemaVersion !== 1 || !Array.isArray(raw.jobs)) return copy(raw);
    const seen = new Map();
    const jobs = raw.jobs.map(job => {
        if (job?.kind !== 'scan' || !Array.isArray(job.source?.messages)) return job;
        const key = JSON.stringify([job.story, job.world, job.source.offset, job.source.messages.length]);
        const prior = seen.get(key);
        if (prior && isDeepEqual(prior, job.source)) return {...job, source: prior};
        seen.set(key, job.source);
        return job;
    });
    return copy({...raw,jobs});
}

// Keep the initial list of IDs while any portion is outstanding, including failed ones.
export function syncManualRuns(state) {
    const groups = new Map();
    for (const j of state.jobs) {
        if (j.kind !== 'scan' || j.origin !== 'manual' || !j.group) continue;
        if (!groups.has(j.group)) groups.set(j.group, {group:j.group, story:j.story, world:j.world, ids:[]});
        groups.get(j.group).ids.push(j.id);
    }
    const previous = state.manualRuns ?? [];
    if (!groups.size) {
        delete state.manualRuns;
        return;
    }
    state.manualRuns = Array.from(groups.values(), run =>
        previous.find(p => p.group === run.group && p.world === run.world && p.story === run.story) ?? run);
}
