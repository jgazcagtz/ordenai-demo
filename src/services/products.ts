import { db } from './firebase';
import { 
    collection, 
    query, 
    where, 
    getDocs, 
    onSnapshot,
    orderBy
} from 'firebase/firestore';
import type { Unsubscribe } from 'firebase/firestore';
import { type Product } from '../types';

const COLLECTION = 'products';

export const getProducts = async (restaurantId: string): Promise<Product[]> => {
    const q = query(
        collection(db, COLLECTION), 
        where('restaurantId', '==', restaurantId),
        orderBy('createdAt', 'desc')
    );
    const snapshot = await getDocs(q);
    return snapshot.docs.map(doc => ({ 
        id: doc.id, 
        ...doc.data(),
        createdAt: doc.data().createdAt?.toDate() || new Date()
    } as Product));
};

export const getAllProducts = async (): Promise<Product[]> => {
    const q = query(collection(db, COLLECTION), orderBy('createdAt', 'desc'));
    const snapshot = await getDocs(q);
    return snapshot.docs.map(doc => ({ 
        id: doc.id, 
        ...doc.data(),
        createdAt: doc.data().createdAt?.toDate() || new Date()
    } as Product));
};

/**
 * Subscribe to real-time updates for products
 */
export const subscribeToProducts = (
    restaurantId: string,
    callback: (products: Product[]) => void,
    onError?: (error: Error) => void
): Unsubscribe => {
    const q = query(
        collection(db, COLLECTION),
        where('restaurantId', '==', restaurantId),
        orderBy('createdAt', 'desc')
    );
    
    return onSnapshot(q, 
        (snapshot) => {
            const products = snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data(),
                createdAt: doc.data().createdAt?.toDate() || new Date()
            } as Product));
            callback(products);
        },
        (error) => {
            console.error('Error subscribing to products:', error);
            if (onError) {
                onError(error);
            }
            callback([]);
        }
    );
};

/**
 * Subscribe to all products (for admin/public views)
 */
export const subscribeToAllProducts = (
    callback: (products: Product[]) => void
): Unsubscribe => {
    const q = query(collection(db, COLLECTION), orderBy('createdAt', 'desc'));
    
    return onSnapshot(q, (snapshot) => {
        const products = snapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data(),
            createdAt: doc.data().createdAt?.toDate() || new Date()
        } as Product));
        callback(products);
    });
};
