import { FieldValue, getAdminDb } from '../api/_firebaseAdmin.js';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const APPLY_CONFIRMATION = 'ACTIVATE_PENDING_ORGANIZATIONS';

function argumentsMap(argv) {
    return new Map(argv.map((argument) => {
        const [key, ...rest] = argument.split('=');
        return [key, rest.join('=') || true];
    }));
}

export async function migratePendingOrganizations({
    db = getAdminDb(),
    apply = false,
    confirmation = '',
} = {}) {
    if (apply && confirmation !== APPLY_CONFIRMATION) {
        throw new Error(
            `Apply mode requires --confirm=${APPLY_CONFIRMATION}`
        );
    }
    let scanned = 0;
    let migrated = 0;
    const ids = [];
    do {
        const snapshot = await db.collection('organizations')
            .where('status', '==', 'pilot_pending')
            .limit(200)
            .get();
        scanned += snapshot.docs.length;
        ids.push(...snapshot.docs.map((doc) => doc.id));
        if (!apply || snapshot.empty) break;
        const batch = db.batch();
        const timestamp = FieldValue.serverTimestamp();
        for (const document of snapshot.docs) {
            batch.update(document.ref, {
                status: 'active',
                updatedAt: timestamp,
                statusMigratedAt: timestamp,
                statusMigration: 'self_service_activation_v1',
            });
            batch.set(db.collection('auditEvents').doc(), {
                orgId: document.id,
                type: 'organization.status_migrated',
                previousStatus: 'pilot_pending',
                nextStatus: 'active',
                actorUid: 'migration:self_service_activation_v1',
                createdAt: timestamp,
                schemaVersion: 1,
            });
        }
        await batch.commit();
        migrated += snapshot.docs.length;
    } while (apply);
    return {
        mode: apply ? 'apply' : 'dry-run',
        scanned,
        migrated,
        organizationIds: ids.slice(0, 500),
        confirmation: apply ? APPLY_CONFIRMATION : null,
    };
}

const isMain = process.argv[1] &&
    pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
    try {
        const args = argumentsMap(process.argv.slice(2));
        const result = await migratePendingOrganizations({
            apply: args.has('--apply'),
            confirmation: String(args.get('--confirm') || ''),
        });
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } catch (error) {
        process.stderr.write(`Organization status migration failed: ${error instanceof Error ? error.message : 'unknown error'}\n`);
        process.exitCode = 1;
    }
}

export const __test__ = { APPLY_CONFIRMATION, argumentsMap };
