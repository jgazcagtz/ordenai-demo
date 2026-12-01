import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { GoogleAuth } from 'google-auth-library';

function signature(index, includeName = false) {
    return JSON.stringify({ queryScope: index.queryScope || 'COLLECTION', fields: index.fields.filter(field => includeName || field.fieldPath !== '__name__').map(field => ({ fieldPath: field.fieldPath, ...(field.order ? { order: field.order } : {}), ...(field.arrayConfig ? { arrayConfig: field.arrayConfig } : {}) })) });
}
export async function ensureIndexes({ client, projectId, indexes, createMissing = false, timeoutMs = 20 * 60_000, now = Date.now, sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)), report = console.log }) {
    if (!/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(projectId || '')) throw new Error('Invalid Firebase project identifier');
    const groups = new Map();
    for (const index of indexes) {
        if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(index.collectionGroup) || !Array.isArray(index.fields) || index.fields.length < 2) throw new Error('Invalid reviewed composite index');
        if (!groups.has(index.collectionGroup)) groups.set(index.collectionGroup, []);
        groups.get(index.collectionGroup).push(index);
    }
    const deadline = now() + timeoutMs; const submitted = new Set();
    while (true) {
        let ready = 0; const pending = [];
        for (const [group, expected] of groups) {
            const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/collectionGroups/${group}/indexes`;
            const actual = []; let pageToken = '';
            // Some Firestore backends accept only the default page size. Keep pagination server-directed.
            do { const response = await client.request({ url, ...(pageToken ? { params: { pageToken } } : {}) }); actual.push(...response.data.indexes || []); pageToken = response.data.nextPageToken || ''; } while (pageToken);
            for (const index of expected) {
                const includeName = index.fields.some(field => field.fieldPath === '__name__');
                const key = signature(index, includeName); const operationKey = `${group}:${key}`;
                const match = actual.find(candidate => signature(candidate, includeName) === key);
                if (match?.state === 'READY') { ready += 1; continue; }
                if (match?.state === 'NEEDS_REPAIR') throw new Error(`Index requires repair: ${group}`);
                if (!match && createMissing && !submitted.has(operationKey)) {
                    await client.request({ method: 'POST', url, data: { queryScope: index.queryScope || 'COLLECTION', fields: index.fields } });
                    submitted.add(operationKey);
                }
                pending.push({ collectionGroup: group, state: match?.state || (submitted.has(operationKey) ? 'CREATING' : 'MISSING') });
            }
        }
        report(JSON.stringify({ projectId, required: indexes.length, ready, created: submitted.size, pending }));
        if (!pending.length) return { ready, created: submitted.size };
        if (!createMissing || now() >= deadline) throw new Error('Required Firestore indexes are not ready');
        await sleep(10_000);
    }
}
async function main() {
    const args = process.argv.slice(2); if (args.some(argument => argument !== '--create-missing')) throw new Error('Unsupported index verification argument');
    const raw = String(process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
    const credentials = raw ? JSON.parse(raw) : { project_id: process.env.FIREBASE_PROJECT_ID, client_email: process.env.FIREBASE_CLIENT_EMAIL, private_key: String(process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n') };
    const projectId = String(process.env.VITE_FIREBASE_PROJECT_ID || '').trim();
    if (credentials.project_id !== projectId || !credentials.client_email || !credentials.private_key) throw new Error('Reviewed Firebase credentials do not match the production project');
    const auth = new GoogleAuth({ credentials, scopes: ['https://www.googleapis.com/auth/datastore'] });
    const { indexes } = JSON.parse(await readFile(new URL('../firestore.indexes.json', import.meta.url), 'utf8'));
    await ensureIndexes({ client: await auth.getClient(), projectId, indexes, createMissing: args.includes('--create-missing') });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error instanceof Error ? error.message : 'Index readiness failed'); process.exitCode = 1; });
