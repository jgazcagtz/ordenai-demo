import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue as AdminFieldValue, getFirestore } from 'firebase-admin/firestore';

let testAdminDb = null;
let testAdminAuth = null;

function getCredential() {
    if (process.env.FIREBASE_SERVICE_ACCOUNT) {
        const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
        return cert(serviceAccount);
    }

    if (
        process.env.FIREBASE_PROJECT_ID &&
        process.env.FIREBASE_CLIENT_EMAIL &&
        process.env.FIREBASE_PRIVATE_KEY
    ) {
        return cert({
            projectId: process.env.FIREBASE_PROJECT_ID,
            clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
            privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
        });
    }

    throw new Error('Firebase Admin credentials are not configured');
}

function getAdminApp() {
    const existing = getApps()[0];
    return existing || initializeApp({ credential: getCredential() });
}

export function getAdminDb() {
    if (testAdminDb) return testAdminDb;
    return getFirestore(getAdminApp());
}

export function getAdminAuth() {
    if (testAdminAuth) return testAdminAuth;
    return getAuth(getAdminApp());
}

export const FieldValue = AdminFieldValue;

export function __setTestAdminDb(db) {
    testAdminDb = db;
}

export function __setTestAdminAuth(auth) {
    testAdminAuth = auth;
}

export function __clearTestAdmin() {
    testAdminDb = null;
    testAdminAuth = null;
}
