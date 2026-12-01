import { db } from './firebase';
import {
    collection,
    addDoc,
    updateDoc,
    deleteDoc,
    deleteField,
    doc,
    query,
    where,
    getDocs,
    onSnapshot,
    orderBy,
    serverTimestamp,
    writeBatch
} from 'firebase/firestore';
import type { Unsubscribe, UpdateData, DocumentData } from 'firebase/firestore';
import type { Table, TableStatus } from '../types';

const COLLECTION = 'tables';

/**
 * Subscribe to real-time table updates for a restaurant
 */
export const subscribeToTables = (
    restaurantId: string,
    callback: (tables: Table[]) => void,
    onError?: (error: Error) => void
): Unsubscribe => {
    const q = query(
        collection(db, COLLECTION),
        where('restaurantId', '==', restaurantId),
        orderBy('zone'),
        orderBy('number')
    );

    return onSnapshot(q, (snapshot) => {
        const tables = snapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data(),
            createdAt: doc.data().createdAt?.toDate() || new Date()
        } as Table));
        callback(tables);
    }, (error) => {
        console.error('Error subscribing to tables:', error);
        onError?.(error);
    });
};

/**
 * Get all tables for a restaurant
 */
export const getTables = async (restaurantId: string): Promise<Table[]> => {
    const q = query(
        collection(db, COLLECTION),
        where('restaurantId', '==', restaurantId),
        orderBy('zone'),
        orderBy('number')
    );
    const snapshot = await getDocs(q);
    return snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data(),
        createdAt: doc.data().createdAt?.toDate() || new Date()
    } as Table));
};

/**
 * Add a new table
 */
export const addTable = async (table: Omit<Table, 'id'>): Promise<Table> => {
    const docRef = await addDoc(collection(db, COLLECTION), {
        ...table,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
    });
    return { id: docRef.id, ...table };
};

/**
 * Update table
 */
export const updateTable = async (id: string, updates: Partial<Table>): Promise<void> => {
    await updateDoc(doc(db, COLLECTION, id), {
        ...updates,
        updatedAt: serverTimestamp()
    });
};

/**
 * Delete table
 */
export const deleteTable = async (id: string): Promise<void> => {
    await deleteDoc(doc(db, COLLECTION, id));
};

/**
 * Update table status
 */
export const updateTableStatus = async (
    tableId: string,
    status: TableStatus,
    orderId?: string
): Promise<void> => {
    const updates: UpdateData<DocumentData> = { status, updatedAt: serverTimestamp() };
    if (orderId !== undefined) {
        updates.currentOrderId = orderId;
    }
    if (status === 'available') {
        updates.currentOrderId = deleteField();
        updates.currentReservationId = deleteField();
    }
    await updateDoc(doc(db, COLLECTION, tableId), updates);
};

/**
 * Assign an order to a table
 */
export const assignOrderToTable = async (tableId: string, orderId: string): Promise<void> => {
    await updateDoc(doc(db, COLLECTION, tableId), {
        status: 'occupied',
        currentOrderId: orderId,
        updatedAt: serverTimestamp()
    });
};

/**
 * Release a table (mark as available)
 */
export const releaseTable = async (tableId: string): Promise<void> => {
    await updateDoc(doc(db, COLLECTION, tableId), {
        status: 'available',
        currentOrderId: null,
        currentReservationId: null,
        updatedAt: serverTimestamp()
    });
};

/**
 * Create default tables for a restaurant
 */
export const createDefaultTables = async (restaurantId: string): Promise<void> => {
    const batch = writeBatch(db);
    const defaultTables = [
        { number: 1, name: 'Mesa 1', zone: 'Interior', seats: 4 },
        { number: 2, name: 'Mesa 2', zone: 'Interior', seats: 4 },
        { number: 3, name: 'Mesa 3', zone: 'Interior', seats: 2 },
        { number: 4, name: 'Mesa 4', zone: 'Interior', seats: 6 },
        { number: 5, name: 'Mesa 5', zone: 'Terraza', seats: 4 },
        { number: 6, name: 'Mesa 6', zone: 'Terraza', seats: 2 },
        { number: 7, name: 'Barra 1', zone: 'Bar', seats: 2 },
        { number: 8, name: 'Barra 2', zone: 'Bar', seats: 2 },
    ];

    for (const table of defaultTables) {
        const ref = doc(collection(db, COLLECTION));
        batch.set(ref, {
            ...table,
            status: 'available' as TableStatus,
            restaurantId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp()
        });
    }

    await batch.commit();
};
