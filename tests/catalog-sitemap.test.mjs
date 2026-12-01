import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/sitemaps/menus.js';
import { __setTestAdminDb, __clearTestAdmin } from '../api/_firebaseAdmin.js';
import { TransactionStore } from './helpers/transaction-store.mjs';

test('merchant sitemap excludes suspended, mismatched and unpublished locations', async () => {
    const db = new TransactionStore({
        'organizations/active': { status: 'active' }, 'organizations/suspended': { status: 'suspended' },
        'locations/shop': { orgId: 'active', slug: 'shop', publishState: 'published' },
        'locations/paused': { orgId: 'active', slug: 'paused', publishState: 'draft' },
        'locations/wrong': { orgId: 'other', slug: 'wrong', publishState: 'published' },
        'locations/blocked': { orgId: 'suspended', slug: 'blocked', publishState: 'published' },
        'publicCatalogs/shop': { published: true, orgId: 'active', locationId: 'shop' },
        'publicCatalogs/paused': { published: true, orgId: 'active', locationId: 'paused' },
        'publicCatalogs/wrong': { published: true, orgId: 'active', locationId: 'wrong' },
        'publicCatalogs/blocked': { published: true, orgId: 'suspended', locationId: 'blocked' },
        'publicCatalogs/deleted': { published: true, orgId: 'active', locationId: 'deleted' },
    });
    const result = { statusCode: 0, body: '', setHeader() {}, end(body) { this.body = body; } };
    try {
        __setTestAdminDb(db); await handler({ method: 'GET' }, result);
        assert.equal(result.statusCode, 200); assert.match(result.body, /\/menu\/shop<\/loc>/);
        assert.equal((result.body.match(/<url>/g) || []).length, 1);
    } finally { __clearTestAdmin(); }
});
