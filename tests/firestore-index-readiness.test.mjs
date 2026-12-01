import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureIndexes } from '../scripts/ensure-firestore-indexes.mjs';
const index = { collectionGroup: 'orders', queryScope: 'COLLECTION', fields: [{ fieldPath: 'orgId', order: 'ASCENDING' }, { fieldPath: 'createdAt', order: 'DESCENDING' }] };
test('index readiness creates only missing reviewed indexes and waits for READY', async () => {
    let requests = 0; let elapsed = 0; const writes = [];
    const client = { async request(input) {
        if (input.method === 'POST') { writes.push(input); return { data: { name: 'operation' } }; }
        assert.equal(input.params?.pageSize, undefined, 'Firestore index listing must use the server default page size');
        requests += 1;
        return { data: { indexes: requests > 1 ? [{ ...index, fields: [...index.fields,{fieldPath:'__name__',order:'DESCENDING'}], state: requests > 2 ? 'READY' : 'CREATING' }] : [] } };
    } };
    const result = await ensureIndexes({client,projectId:'demo-ordenai',indexes:[index],createMissing:true,now:()=>elapsed,sleep:async duration=>{elapsed+=duration;},report:()=>{}});
    assert.deepEqual(result,{ready:1,created:1}); assert.equal(writes.length,1); assert.equal(requests,3);
    assert.equal(writes[0].method,'POST'); assert.deepEqual(writes[0].data.fields,index.fields);
});
test('index readiness follows server pagination without requesting an unsupported page size', async () => {
    const requests = [];
    const client = { async request(input) {
        assert.notEqual(input.method, 'POST');
        assert.equal(input.params?.pageSize, undefined);
        requests.push(input.params?.pageToken || '');
        return input.params?.pageToken === 'next-page'
            ? { data: { indexes: [{ ...index, state: 'READY' }] } }
            : { data: { indexes: [], nextPageToken: 'next-page' } };
    } };
    const result = await ensureIndexes({ client, projectId: 'demo-ordenai', indexes: [index], report: () => {} });
    assert.deepEqual(result, { ready: 1, created: 0 });
    assert.deepEqual(requests, ['', 'next-page']);
});
test('read-only index verification never mutates and fails missing or broken indexes', async () => {
    for (const state of [null,'NEEDS_REPAIR']) {
        const client={async request(input){assert.notEqual(input.method,'POST');return{data:{indexes:state?[{...index,state}]:[]}};}};
        await assert.rejects(ensureIndexes({client,projectId:'demo-ordenai',indexes:[index],report:()=>{}}));
    }
});
