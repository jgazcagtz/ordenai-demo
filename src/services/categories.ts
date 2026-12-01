import { db } from './firebase';
import { 
    collection, 
    addDoc, 
    updateDoc, 
    deleteDoc, 
    doc, 
    query, 
    where, 
    getDocs, 
    orderBy,
    onSnapshot,
    serverTimestamp,
    writeBatch
} from 'firebase/firestore';
import type { Unsubscribe } from 'firebase/firestore';
import type { Category } from '../types';
import { getErrorMessage } from '../utils/errors';

// Re-export Category type for backward compatibility
export type { Category } from '../types';

const COLLECTION = 'categories';

/**
 * Create default categories for a new restaurant
 */
export const createDefaultCategories = async (restaurantId: string): Promise<void> => {
    const existingCategories = await getCategories(restaurantId);
    
    // Only create if no categories exist
    if (existingCategories.length > 0) {
        return;
    }
    
    const defaultCategories = [
        { name: 'Entradas', description: 'Aperitivos y entradas', order: 1 },
        { name: 'Platos Principales', description: 'Platos principales', order: 2 },
        { name: 'Bebidas', description: 'Bebidas y refrescos', order: 3 },
        { name: 'Postres', description: 'Postres y dulces', order: 4 },
    ];
    
    try {
        for (const category of defaultCategories) {
            await addCategory({
                ...category,
                restaurantId
            });
        }
    } catch (error) {
        console.error('Error creating default categories:', error);
        // Don't throw - this is not critical
    }
};

export const addCategory = async (category: Omit<Category, 'id' | 'createdAt'>): Promise<Category> => {
    const docRef = await addDoc(collection(db, COLLECTION), {
        ...category,
        createdAt: serverTimestamp(),
    });
    return { id: docRef.id, ...category, createdAt: new Date() };
};

export const updateCategory = async (id: string, updates: Partial<Category>) => {
    await updateDoc(doc(db, COLLECTION, id), {
        ...updates,
        updatedAt: serverTimestamp(),
    });
};

export const deleteCategory = async (id: string) => {
    await deleteDoc(doc(db, COLLECTION, id));
};

/**
 * Bulk delete categories using batch writes for atomicity
 */
export const bulkDeleteCategories = async (categoryIds: string[]): Promise<{ success: number; failed: number; errors: string[] }> => {
    const errors: string[] = [];
    let success = 0;
    let failed = 0;

    try {
        const batchSize = 500;
        for (let i = 0; i < categoryIds.length; i += batchSize) {
            const batchIds = categoryIds.slice(i, i + batchSize);
            const batch = writeBatch(db);

            for (const id of batchIds) {
                batch.delete(doc(db, COLLECTION, id));
            }

            try {
                await batch.commit();
                success += batchIds.length;
            } catch (error: unknown) {
                failed += batchIds.length;
                errors.push(`Batch delete error: ${getErrorMessage(error)}`);
            }
        }
    } catch (error: unknown) {
        errors.push(`Batch delete error: ${getErrorMessage(error)}`);
    }

    return { success, failed, errors };
};

/**
 * Bulk update categories
 */
export const bulkUpdateCategories = async (
    categoryIds: string[], 
    updates: Partial<Category>
): Promise<{ success: number; failed: number; errors: string[] }> => {
    const errors: string[] = [];
    let success = 0;
    let failed = 0;

    try {
        for (const id of categoryIds) {
            try {
                await updateDoc(doc(db, COLLECTION, id), {
                    ...updates,
                    updatedAt: serverTimestamp(),
                });
                success++;
            } catch (error: unknown) {
                failed++;
                errors.push(`Failed to update category "${id}": ${getErrorMessage(error)}`);
            }
        }
    } catch (error: unknown) {
        errors.push(`Batch update error: ${getErrorMessage(error)}`);
    }

    return { success, failed, errors };
};

export const getCategories = async (restaurantId: string): Promise<Category[]> => {
    try {
        // Try query with orderBy (requires composite index)
        const q = query(
            collection(db, COLLECTION),
            where('restaurantId', '==', restaurantId),
            orderBy('order', 'asc')
        );
        const snapshot = await getDocs(q);
        
        return snapshot.docs.map(doc => ({ 
            id: doc.id, 
            ...doc.data(),
            createdAt: doc.data().createdAt?.toDate() || new Date()
        } as Category));
    } catch {
        // Fallback: Query without orderBy and sort in memory
        try {
            const qFallback = query(
                collection(db, COLLECTION),
                where('restaurantId', '==', restaurantId)
            );
            const snapshot = await getDocs(qFallback);
            
            const categories = snapshot.docs.map(doc => ({ 
                id: doc.id, 
                ...doc.data(),
                createdAt: doc.data().createdAt?.toDate() || new Date()
            } as Category));
            
            // Sort in memory by order field
            return categories.sort((a, b) => (a.order || 0) - (b.order || 0));
        } catch (fallbackError) {
            console.error('Categories query failed:', fallbackError);
            return [];
        }
    }
};

/**
 * Subscribe to real-time updates for categories
 * Uses a ref-based pattern to ensure the fallback listener is properly cleaned up
 */
export const subscribeToCategories = (
    restaurantId: string,
    callback: (categories: Category[]) => void,
    onError?: (error: Error) => void
): Unsubscribe => {
    // Track all active unsubscribe functions for proper cleanup
    const activeListeners: Unsubscribe[] = [];

    // Try with orderBy first (requires composite index)
    const q = query(
        collection(db, COLLECTION),
        where('restaurantId', '==', restaurantId),
        orderBy('order', 'asc')
    );
    
    try {
        const primaryUnsubscribe = onSnapshot(q, 
            (snapshot) => {
                const categories = snapshot.docs.map(doc => ({
                    id: doc.id,
                    ...doc.data(),
                    createdAt: doc.data().createdAt?.toDate() || new Date()
                } as Category));
                callback(categories);
            },
            (error) => {
                console.warn('Categories subscription with orderBy failed, trying fallback:', error.message);
                
                // Fallback: Subscribe without orderBy
                const qFallback = query(
                    collection(db, COLLECTION),
                    where('restaurantId', '==', restaurantId)
                );
                
                const fallbackUnsubscribe = onSnapshot(qFallback,
                    (snapshot) => {
                        const categories = snapshot.docs.map(doc => ({
                            id: doc.id,
                            ...doc.data(),
                            createdAt: doc.data().createdAt?.toDate() || new Date()
                        } as Category));
                        
                        // Sort in memory by order field
                        const sorted = categories.sort((a, b) => (a.order || 0) - (b.order || 0));
                        callback(sorted);
                    },
                    (fallbackError) => {
                        console.error('Categories fallback subscription failed:', fallbackError);
                        if (onError) {
                            onError(fallbackError);
                        }
                        callback([]);
                    }
                );
                
                // Track fallback listener for cleanup
                activeListeners.push(fallbackUnsubscribe);
            }
        );
        
        activeListeners.push(primaryUnsubscribe);
        
        // Cleanup function that tears down ALL listeners
        return () => {
            activeListeners.forEach(unsub => unsub());
        };
    } catch (error: unknown) {
        console.error('Error setting up categories subscription:', error);
        if (onError) {
            onError(error instanceof Error ? error : new Error(getErrorMessage(error)));
        }
        callback([]);
        return () => {}; // Return no-op unsubscribe
    }
};
