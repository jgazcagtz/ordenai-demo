import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
    after,
    before,
    beforeEach,
    describe,
    test,
} from 'node:test';
import {
    assertFails,
    assertSucceeds,
    initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
    collection,
    doc,
    getDoc,
    getDocs,
    query,
    setDoc,
    updateDoc,
    where,
} from 'firebase/firestore';
import {
    deleteObject,
    getBytes,
    ref,
    uploadBytes,
} from 'firebase/storage';

const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const STORAGE_HOST = process.env.FIREBASE_STORAGE_EMULATOR_HOST;
const EMULATORS_AVAILABLE = Boolean(FIRESTORE_HOST && STORAGE_HOST);
const PROJECT_ID = 'demo-ordenai-rules';

function hostAndPort(value) {
    const normalized = String(value || '').replace(/^https?:\/\//, '');
    const separator = normalized.lastIndexOf(':');
    if (separator < 1) throw new Error(`Invalid emulator host: ${value}`);
    return {
        host: normalized.slice(0, separator),
        port: Number(normalized.slice(separator + 1)),
    };
}

describe('Firebase security rules (emulator)', {
    skip: !EMULATORS_AVAILABLE && 'Run through firebase emulators:exec',
}, () => {
    let environment;

    before(async () => {
        const firestore = hostAndPort(FIRESTORE_HOST);
        const storage = hostAndPort(STORAGE_HOST);
        environment = await initializeTestEnvironment({
            projectId: PROJECT_ID,
            firestore: {
                ...firestore,
                rules: await readFile(new URL('../firestore.rules', import.meta.url), 'utf8'),
            },
            storage: {
                ...storage,
                rules: await readFile(new URL('../storage.rules', import.meta.url), 'utf8'),
            },
        });
    });

    after(async () => {
        await environment?.cleanup();
    });

    beforeEach(async () => {
        await Promise.all([
            environment.clearFirestore(),
            environment.clearStorage(),
        ]);
    });

    async function seedFirestore(callback) {
        await environment.withSecurityRulesDisabled(async (context) => {
            await callback(context.firestore());
        });
    }

    async function seedTenantGraph() {
        await seedFirestore(async (db) => {
            await Promise.all([
                setDoc(doc(db, 'organizations', 'org-a'), {
                    name: 'Tenant A',
                    status: 'active',
                    schemaVersion: 1,
                }),
                setDoc(doc(db, 'organizations', 'org-b'), {
                    name: 'Tenant B',
                    status: 'active',
                    schemaVersion: 1,
                }),
                setDoc(doc(db, 'organizations', 'org-a', 'members', 'alice'), {
                    role: 'org_owner',
                    status: 'active',
                    locationIds: ['*'],
                }),
                setDoc(doc(db, 'organizations', 'org-b', 'members', 'mallory'), {
                    role: 'org_owner',
                    status: 'active',
                    locationIds: ['*'],
                }),
                setDoc(doc(db, 'locations', 'loc-a'), {
                    orgId: 'org-a',
                    name: 'Location A',
                    slug: 'loc-a',
                    publishState: 'published',
                }),
                setDoc(doc(db, 'locations', 'loc-b'), {
                    orgId: 'org-b',
                    name: 'Location B',
                    slug: 'loc-b',
                    publishState: 'published',
                }),
            ]);
        });
    }

    test('anonymous diners can read only published catalog projections', async () => {
        await seedFirestore(async (db) => {
            await Promise.all([
                setDoc(doc(db, 'organizations', 'org-public'), {
                    name: 'Public organization',
                    status: 'active',
                    schemaVersion: 1,
                }),
                setDoc(doc(db, 'organizations', 'org-suspended'), {
                    name: 'Suspended organization',
                    status: 'suspended',
                    schemaVersion: 1,
                }),
                setDoc(doc(db, 'locations', 'loc-public'), {
                    orgId: 'org-public',
                    name: 'Public location',
                    slug: 'published',
                    publishState: 'published',
                }),
                setDoc(doc(db, 'locations', 'loc-suspended'), {
                    orgId: 'org-suspended',
                    name: 'Suspended location',
                    slug: 'suspended',
                    publishState: 'published',
                }),
                setDoc(doc(db, 'publicCatalogs', 'published'), {
                    published: true,
                    orgId: 'org-public',
                    locationId: 'loc-public',
                    locationName: 'Public restaurant',
                    items: [],
                }),
                setDoc(doc(db, 'publicCatalogs', 'draft'), {
                    published: false,
                    orgId: 'org-public',
                    locationId: 'loc-public',
                    locationName: 'Private draft',
                    items: [],
                }),
                setDoc(doc(db, 'publicCatalogs', 'suspended'), {
                    published: true,
                    orgId: 'org-suspended',
                    locationId: 'loc-suspended',
                    locationName: 'Suspended restaurant',
                    items: [],
                }),
                setDoc(doc(db, 'customers', 'private-customer'), {
                    orgId: 'org-a',
                    locationId: 'loc-a',
                    phone: '+15551234567',
                }),
                setDoc(doc(db, 'orders', 'private-order'), {
                    orgId: 'org-a',
                    locationId: 'loc-a',
                    totalMinor: 2500,
                }),
            ]);
        });

        const publicDb = environment.unauthenticatedContext().firestore();
        const catalog = await assertSucceeds(getDoc(doc(publicDb, 'publicCatalogs', 'published')));
        assert.equal(catalog.data().locationName, 'Public restaurant');
        await assertFails(getDoc(doc(publicDb, 'publicCatalogs', 'draft')));
        await assertFails(getDoc(doc(publicDb, 'publicCatalogs', 'suspended')));
        await assertFails(getDoc(doc(publicDb, 'customers', 'private-customer')));
        await assertFails(getDoc(doc(publicDb, 'orders', 'private-order')));
        await assertFails(setDoc(doc(publicDb, 'publicCatalogs', 'forged'), {
            published: true,
        }));
    });

    test('membership grants only the authorized organization and locations', async () => {
        await seedTenantGraph();
        await seedFirestore(async (db) => {
            await Promise.all([
                setDoc(doc(db, 'orders', 'order-a'), {
                    orgId: 'org-a',
                    locationId: 'loc-a',
                    totalMinor: 1000,
                }),
                setDoc(doc(db, 'orders', 'order-b'), {
                    orgId: 'org-b',
                    locationId: 'loc-b',
                    totalMinor: 2000,
                }),
            ]);
        });

        const aliceDb = environment.authenticatedContext('alice', {
            email: 'alice@example.com',
            email_verified: true,
        }).firestore();

        await assertSucceeds(getDoc(doc(aliceDb, 'organizations', 'org-a')));
        await assertSucceeds(getDoc(doc(aliceDb, 'locations', 'loc-a')));
        await assertSucceeds(getDoc(doc(aliceDb, 'orders', 'order-a')));
        await assertFails(getDoc(doc(aliceDb, 'organizations', 'org-b')));
        await assertFails(getDoc(doc(aliceDb, 'locations', 'loc-b')));
        await assertFails(getDoc(doc(aliceDb, 'orders', 'order-b')));
        await assertFails(getDocs(query(
            collection(aliceDb, 'orders'),
            where('orgId', '==', 'org-b')
        )));

        const platformDb = environment.authenticatedContext('platform-admin', {
            platformAdmin: true,
        }).firestore();
        await assertSucceeds(getDoc(doc(platformDb, 'orders', 'order-b')));
    });

    test('every operational role receives only its location-scoped capabilities', async () => {
        await seedTenantGraph();
        const roleUsers = {
            owner: 'org_owner',
            admin: 'org_admin',
            manager: 'location_manager',
            cashier: 'cashier',
            server: 'server',
            kitchen: 'kitchen',
            analyst: 'analyst',
        };
        await seedFirestore(async (db) => {
            await Promise.all([
                ...Object.entries(roleUsers).map(([userId, role]) => setDoc(
                    doc(db, 'organizations', 'org-a', 'members', userId),
                    {
                        role,
                        status: 'active',
                        locationIds: ['loc-a'],
                    }
                )),
                setDoc(doc(db, 'orders', 'role-order-a'), {
                    orgId: 'org-a',
                    locationId: 'loc-a',
                    totalMinor: 1000,
                }),
                setDoc(doc(db, 'orders', 'role-order-b'), {
                    orgId: 'org-b',
                    locationId: 'loc-b',
                    totalMinor: 2000,
                }),
                setDoc(doc(db, 'products', 'role-product'), {
                    restaurantId: 'loc-a',
                    name: 'Role test',
                    price: 10,
                    stockQuantity: 2,
                }),
                setDoc(doc(db, 'tables', 'role-table'), {
                    restaurantId: 'loc-a',
                    name: 'Table 1',
                    status: 'available',
                }),
                setDoc(doc(db, 'expenses', 'role-expense'), {
                    restaurantId: 'loc-a',
                    amountMinor: 500,
                }),
                setDoc(doc(db, 'customers', 'role-customer'), {
                    orgId: 'org-a',
                    locationId: 'loc-a',
                    name: 'Private customer',
                    phone: '+15551234567',
                }),
                setDoc(doc(db, 'channelConversations', 'role-conversation'), {
                    orgId: 'org-a',
                    locationId: 'loc-a',
                    restaurantId: 'loc-a',
                    customerPhone: '+15551234567',
                }),
                setDoc(
                    doc(
                        db,
                        'channelConversations',
                        'role-conversation',
                        'messages',
                        'message-1'
                    ),
                    {
                        content: 'Private transcript',
                    }
                ),
            ]);
        });

        const contexts = Object.fromEntries(Object.keys(roleUsers).map((userId) => [
            userId,
            environment.authenticatedContext(userId, {
                email: `${userId}@example.com`,
                email_verified: true,
            }).firestore(),
        ]));

        for (const userId of ['owner', 'admin', 'manager', 'cashier', 'server']) {
            await assertSucceeds(
                getDoc(doc(contexts[userId], 'orders', 'role-order-a')),
                `${userId} should read its assigned location`
            );
        }
        for (const userId of ['kitchen', 'analyst']) {
            await assertFails(
                getDoc(doc(contexts[userId], 'orders', 'role-order-a')),
                `${userId} must use its role-specific server view`
            );
        }
        for (const [userId, db] of Object.entries(contexts)) {
            await assertFails(
                getDoc(doc(db, 'orders', 'role-order-b')),
                `${userId} must not cross tenant boundaries`
            );
        }

        for (const userId of Object.keys(roleUsers)) {
            await assertFails(updateDoc(doc(contexts[userId], 'products', 'role-product'), {
                price: 11,
            }), `${userId} must use the server catalog API for product mutations`);
        }

        for (const userId of ['cashier', 'server']) {
            await assertSucceeds(updateDoc(doc(contexts[userId], 'tables', 'role-table'), {
                status: 'occupied',
            }));
        }
        for (const userId of ['kitchen', 'analyst']) {
            await assertFails(updateDoc(doc(contexts[userId], 'tables', 'role-table'), {
                status: 'available',
            }));
        }

        await assertSucceeds(getDoc(doc(contexts.analyst, 'expenses', 'role-expense')));
        await assertFails(getDoc(doc(contexts.kitchen, 'expenses', 'role-expense')));
        for (const userId of ['owner', 'admin', 'manager']) {
            await assertSucceeds(getDoc(
                doc(contexts[userId], 'customers', 'role-customer')
            ));
        }
        for (const userId of ['cashier', 'server', 'kitchen', 'analyst']) {
            await assertFails(getDoc(
                doc(contexts[userId], 'customers', 'role-customer')
            ));
            await assertFails(getDoc(
                doc(contexts[userId], 'channelConversations', 'role-conversation')
            ));
            await assertFails(getDoc(doc(
                contexts[userId],
                'channelConversations',
                'role-conversation',
                'messages',
                'message-1'
            )));
        }
        for (const userId of ['owner', 'admin', 'manager']) {
            await assertSucceeds(getDoc(
                doc(contexts[userId], 'channelConversations', 'role-conversation')
            ));
            await assertSucceeds(getDoc(doc(
                contexts[userId],
                'channelConversations',
                'role-conversation',
                'messages',
                'message-1'
            )));
        }
    });

    test('cash, credit, deposits and service contacts remain API-only for every client', async () => {
        await seedTenantGraph();
        const collections = ['retailLedger', 'retailOperationReceipts', 'retailCashRegisters', 'retailCashSessions',
            'retailOrderAccounts', 'retailCreditAccounts', 'retailDeposits', 'retailServiceRequests', 'orderAmendments', 'orderAmendmentReceipts'];
        await seedFirestore(async db => {
            await Promise.all(collections.map(name => setDoc(doc(db, name, 'private-record'), {
                orgId: 'org-a', locationId: 'loc-a', amountMinor: 1000, contact: '+15550000000',
            })));
        });
        const contexts = [environment.unauthenticatedContext(),
            environment.authenticatedContext('alice', { email_verified: true }),
            environment.authenticatedContext('mallory', { email_verified: true })];
        for (const context of contexts) {
            for (const name of collections) {
                await assertFails(getDoc(doc(context.firestore(), name, 'private-record')));
                await assertFails(setDoc(doc(context.firestore(), name, 'forged-record'), { orgId: 'org-a', locationId: 'loc-a', amountMinor: 1 }));
            }
        }
    });

    test('users cannot grant roles, mutate memberships, or forge operations', async () => {
        await seedTenantGraph();
        await seedFirestore(async (db) => {
            await setDoc(doc(db, 'users', 'alice'), {
                uid: 'alice',
                email: 'alice@example.com',
                displayName: 'Alice',
                accountType: 'business',
                pilotStatus: 'pending',
                requiresEmailVerification: true,
                createdAt: 1,
                updatedAt: 1,
            });
        });

        const aliceDb = environment.authenticatedContext('alice', {
            email: 'alice@example.com',
            email_verified: true,
        }).firestore();
        await assertSucceeds(updateDoc(doc(aliceDb, 'users', 'alice'), {
            displayName: 'Alice Updated',
            updatedAt: 2,
        }));
        await assertFails(updateDoc(doc(aliceDb, 'users', 'alice'), {
            pilotStatus: 'approved',
            updatedAt: 3,
        }));
        await assertFails(setDoc(doc(aliceDb, 'organizations', 'org-a', 'members', 'alice'), {
            role: 'org_owner',
            status: 'active',
            locationIds: ['*'],
        }));
        await assertFails(setDoc(doc(aliceDb, 'orders', 'forged-order'), {
            orgId: 'org-a',
            locationId: 'loc-a',
            totalMinor: 0,
        }));

        const bobDb = environment.authenticatedContext('bob', {
            email: 'bob@example.com',
            email_verified: true,
        }).firestore();
        await assertFails(setDoc(doc(bobDb, 'users', 'bob'), {
            uid: 'bob',
            email: 'bob@example.com',
            displayName: 'Bob',
            accountType: 'business',
            pilotStatus: 'pending',
            requiresEmailVerification: true,
            role: 'platformAdmin',
            createdAt: 1,
            updatedAt: 1,
        }));
    });

    test('catalog mutations and stock counters are server-owned', async () => {
        await seedTenantGraph();
        await seedFirestore(async (db) => {
            await setDoc(doc(db, 'products', 'product-a'), {
                restaurantId: 'loc-a',
                name: 'Taco',
                price: 10,
                stockQuantity: 4,
            });
        });

        const aliceDb = environment.authenticatedContext('alice', {
            email: 'alice@example.com',
            email_verified: true,
        }).firestore();
        await assertFails(updateDoc(doc(aliceDb, 'products', 'product-a'), {
            price: 11,
        }));
        await assertFails(updateDoc(doc(aliceDb, 'products', 'product-a'), {
            restaurantId: 'loc-b',
        }));
        await assertFails(updateDoc(doc(aliceDb, 'products', 'product-a'), {
            stockQuantity: 99,
        }));

        const malloryDb = environment.authenticatedContext('mallory', {
            email: 'mallory@example.com',
            email_verified: true,
        }).firestore();
        for (const collectionName of ['products', 'tables']) {
            await assertFails(setDoc(
                doc(malloryDb, collectionName, `forged-${collectionName}`),
                {
                    restaurantId: 'mallory',
                    orgId: 'org-a',
                    locationId: 'loc-a',
                    name: 'Forged victim-scoped record',
                    price: 1,
                    seats: 100,
                    status: 'available',
                }
            ));
        }
        await assertFails(setDoc(doc(malloryDb, 'expenses', 'forged-expense'), {
            restaurantId: 'mallory',
            orgId: 'org-a',
            locationId: 'loc-a',
            amountMinor: 1,
            currency: 'USD',
        }));
    });

    test('raw channel integration credentials remain server-only', async () => {
        await seedTenantGraph();
        await seedFirestore(async (db) => {
            await setDoc(doc(db, 'channelIntegrations', 'legacy-secret'), {
                restaurantId: 'alice',
                orgId: 'org-a',
                locationId: 'loc-a',
                channel: 'telegram',
                credentialsEncrypted: 'ciphertext',
                webhookSecretHash: 'hash',
            });
        });

        const aliceDb = environment.authenticatedContext('alice', {
            email: 'alice@example.com',
            email_verified: true,
        }).firestore();
        await assertFails(getDoc(
            doc(aliceDb, 'channelIntegrations', 'legacy-secret')
        ));
    });

    test('Storage scopes product images to authorized locations and denies anonymous drafts', async () => {
        await seedTenantGraph();
        const ownerStorage = environment.authenticatedContext('alice').storage();
        const otherStorage = environment.authenticatedContext('mallory').storage();
        const publicStorage = environment.unauthenticatedContext().storage();
        const imagePath =
            'organizations/org-a/locations/loc-a/products/' +
            '00000000-0000-4000-8000-000000000001.png';
        const imageBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
        const replacementImageBytes =
            new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]);
        const metadata = {
            contentType: 'image/png',
            customMetadata: {
                orgId: 'org-a',
                locationId: 'loc-a',
                assetKind: 'product',
                createdBy: 'alice',
            },
        };

        await assertSucceeds(uploadBytes(
            ref(ownerStorage, imagePath),
            imageBytes,
            metadata
        ));
        const downloaded = await assertSucceeds(getBytes(ref(ownerStorage, imagePath)));
        assert.deepEqual(new Uint8Array(downloaded), imageBytes);
        await assertFails(getBytes(ref(publicStorage, imagePath)));
        await assertFails(getBytes(ref(otherStorage, imagePath)));

        await assertFails(uploadBytes(
            ref(publicStorage,
                'organizations/org-a/locations/loc-a/products/' +
                '00000000-0000-4000-8000-000000000002.png'),
            imageBytes,
            metadata
        ));
        await assertFails(uploadBytes(
            ref(ownerStorage,
                'organizations/org-a/locations/loc-a/products/' +
                '00000000-0000-4000-8000-000000000003.png'),
            imageBytes,
            {
                ...metadata,
                customMetadata: {
                    ...metadata.customMetadata,
                    locationId: 'loc-b',
                },
            }
        ));
        await assertFails(uploadBytes(
            ref(ownerStorage,
                'organizations/org-a/locations/loc-a/products/' +
                '00000000-0000-4000-8000-000000000004.txt'),
            imageBytes,
            { ...metadata, contentType: 'text/plain' }
        ));
        await assertFails(uploadBytes(
            ref(ownerStorage, imagePath),
            replacementImageBytes,
            metadata
        ));
        const originalAfterDeniedOverwrite = await assertSucceeds(
            getBytes(ref(ownerStorage, imagePath))
        );
        assert.deepEqual(new Uint8Array(originalAfterDeniedOverwrite), imageBytes);
        await assertSucceeds(deleteObject(ref(ownerStorage, imagePath)));

        const legacyPath = 'restaurants/loc-a/products/legacy-menu.png';
        await environment.withSecurityRulesDisabled(async (context) => {
            await uploadBytes(
                ref(context.storage(), legacyPath),
                imageBytes,
                { contentType: 'image/png' }
            );
        });
        await assertFails(getBytes(ref(publicStorage, legacyPath)));
        await assertFails(getBytes(ref(otherStorage, legacyPath)));
        await assertSucceeds(getBytes(ref(ownerStorage, legacyPath)));
        await seedFirestore(async (db) => {
            await setDoc(
                doc(db, 'organizations', 'org-a', 'members', 'alice'),
                {
                    role: 'org_owner',
                    status: 'inactive',
                    locationIds: ['*'],
                }
            );
        });
        await assertFails(getBytes(ref(ownerStorage, legacyPath)));
        await assertFails(deleteObject(ref(ownerStorage, legacyPath)));
    });
});
