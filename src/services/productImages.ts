import { ref, uploadBytes, getDownloadURL, deleteObject } from 'firebase/storage';
import { auth, getStorageInstance } from './firebase';

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];

export class ProductImageError extends Error {
    code: 'too-large' | 'bad-type' | 'upload-failed';
    constructor(code: 'too-large' | 'bad-type' | 'upload-failed', message: string) {
        super(message);
        this.code = code;
    }
}

export async function uploadProductImage(
    orgId: string,
    locationId: string,
    file: File
): Promise<string> {
    if (!ALLOWED_TYPES.includes(file.type)) {
        throw new ProductImageError('bad-type', `Unsupported image type: ${file.type}`);
    }
    if (file.size > MAX_BYTES) {
        throw new ProductImageError('too-large', `Image exceeds 5 MB limit`);
    }
    if (!orgId || !locationId) {
        throw new ProductImageError('upload-failed', 'A business location is required');
    }
    const extensionByType: Record<string, string> = {
        'image/jpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp',
        'image/avif': 'avif',
    };
    const ext = extensionByType[file.type];
    const path =
        `organizations/${orgId}/locations/${locationId}/products/` +
        `${crypto.randomUUID()}.${ext}`;
    const storageRef = ref(getStorageInstance(), path);
    try {
        const currentUser = auth.currentUser;
        if (!currentUser) {
            throw new Error('Authentication is required');
        }
        const snapshot = await uploadBytes(storageRef, file, {
            contentType: file.type,
            cacheControl: 'public,max-age=31536000,immutable',
            customMetadata: {
                orgId,
                locationId,
                assetKind: 'product',
                createdBy: currentUser.uid,
            },
        });
        return await getDownloadURL(snapshot.ref);
    } catch (err) {
        throw new ProductImageError('upload-failed', err instanceof Error ? err.message : 'Upload failed');
    }
}

export async function deleteProductImage(downloadUrl: string): Promise<void> {
    if (!downloadUrl.includes('firebasestorage')) return;
    try {
        const storageRef = ref(getStorageInstance(), downloadUrl);
        await deleteObject(storageRef);
    } catch {
        // Best-effort — if the object is already gone, don't block the UI.
    }
}
