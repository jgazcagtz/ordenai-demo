import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getAdminDb } from '../api/_firebaseAdmin.js';
import {
    inspectEnterpriseTenancyMigration,
    MIGRATION_MAX_LIMIT,
} from './_enterprise-tenancy-migration.mjs';

export function parseEnterpriseTenancyDryRunArguments(argv) {
    const values = new Map();
    for (const argument of argv) {
        if (argument === '--apply' || argument.startsWith('--apply=')) {
            throw new Error(
                'This command is dry-run only; use the separately confirmed apply command'
            );
        }
        const match = argument.match(
            /^--(owner|limit|organization-name|location-name|slug|home-region|country|timezone|currency|locale)=(.+)$/
        );
        if (!match) throw new Error('Unsupported command-line argument');
        values.set(match[1], match[2]);
    }
    const limit = Number(values.get('limit') || 500);
    if (
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > MIGRATION_MAX_LIMIT
    ) {
        throw new Error(`--limit must be an integer between 1 and ${MIGRATION_MAX_LIMIT}`);
    }
    return {
        ownerUid: String(values.get('owner') || '').trim(),
        limit,
        organizationName: values.get('organization-name') || '',
        locationName: values.get('location-name') || '',
        slug: values.get('slug') || '',
        homeRegion: values.get('home-region') || '',
        country: values.get('country') || '',
        timezone: values.get('timezone') || '',
        currency: values.get('currency') || '',
        locale: values.get('locale') || '',
    };
}

async function discoverLegacyOwners(db, limit) {
    const ownerIds = new Set();
    const [users, configs] = await Promise.all([
        db.collection('users').where('role', '==', 'owner').limit(limit).get(),
        db.collection('chatbotConfigs').limit(limit).get(),
    ]);
    users.docs.forEach((doc) => ownerIds.add(doc.id));
    configs.docs.forEach((doc) => {
        const ownerId = String(doc.data()?.restaurantId || doc.id || '').trim();
        if (ownerId) ownerIds.add(ownerId);
    });
    return [...ownerIds].slice(0, limit);
}

export async function buildEnterpriseTenancyDryRun(input, options = {}) {
    const db = options.db || getAdminDb();
    const ownerIds = input.ownerUid
        ? [input.ownerUid]
        : await discoverLegacyOwners(db, input.limit);
    const owners = [];
    for (const ownerUid of ownerIds) {
        const inspected = await inspectEnterpriseTenancyMigration({
            ...input,
            ownerUid,
        }, { db });
        owners.push(inspected.report);
    }
    return {
        mode: 'dry-run',
        generatedAt: new Date().toISOString(),
        ownerCount: owners.length,
        collectionLimitPerOwner: input.limit,
        writesPerformed: 0,
        nextStep: [
            'Review an apply-ready single-owner report.',
            'Run migrate-enterprise-tenancy-apply.mjs with its exact plan checksum',
            'and confirmation token, then run read-only reconciliation.',
        ].join(' '),
        owners,
    };
}

async function main() {
    const options = parseEnterpriseTenancyDryRunArguments(
        process.argv.slice(2)
    );
    const report = await buildEnterpriseTenancyDryRun(options);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

const isMain = process.argv[1] &&
    pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
    main().catch((error) => {
        process.stderr.write(
            `Enterprise tenancy dry-run failed [${error?.code || error?.name || 'Error'}].\n`
        );
        process.exitCode = 1;
    });
}
