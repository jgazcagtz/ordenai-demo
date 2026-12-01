import { db } from './firebase';
import {
    collection, 
    query,
    where,
    getDocs,
    orderBy
} from 'firebase/firestore';
import type { Order } from '../types';

const COLLECTION = 'orders';

/**
 * Get all orders for a restaurant
 */
export const getOrders = async (restaurantId: string): Promise<Order[]> => {
    try {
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
        } as Order));
    } catch (error) {
        console.error('Error fetching orders:', error);
        return [];
    }
};
