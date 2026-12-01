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
import type { Reservation } from '../types';

const COLLECTION = 'reservations';

/**
 * Subscribe to real-time reservation updates
 */
export const subscribeToReservations = (
    restaurantId: string,
    callback: (reservations: Reservation[]) => void,
    onError?: (error: Error) => void
): Unsubscribe => {
    const q = query(
        collection(db, COLLECTION),
        where('restaurantId', '==', restaurantId),
        orderBy('date', 'desc')
    );

    return onSnapshot(q, (snapshot) => {
        const reservations = snapshot.docs.map(doc => ({
            id: doc.id,
            ...doc.data(),
            createdAt: doc.data().createdAt?.toDate() || new Date()
        } as Reservation));
        callback(reservations);
    }, (error) => {
        console.error('Error subscribing to reservations:', error);
        onError?.(error);
    });
};

/**
 * Get reservations for a specific date
 */
export const getReservationsByDate = async (
    restaurantId: string,
    date: string
): Promise<Reservation[]> => {
    const q = query(
        collection(db, COLLECTION),
        where('restaurantId', '==', restaurantId),
        where('date', '==', date)
    );
    const snapshot = await getDocs(q);
    return snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data(),
        createdAt: doc.data().createdAt?.toDate() || new Date()
    } as Reservation));
};

/**
 * Check for conflicting reservations
 */
export const checkReservationConflicts = async (
    restaurantId: string,
    date: string,
    time: string,
    tableId: string,
    excludeId?: string
): Promise<Reservation[]> => {
    const q = query(
        collection(db, COLLECTION),
        where('restaurantId', '==', restaurantId),
        where('date', '==', date),
        where('tableId', '==', tableId)
    );
    const snapshot = await getDocs(q);
    const reservations = snapshot.docs
        .map(doc => ({ id: doc.id, ...doc.data() } as Reservation))
        .filter(r => r.id !== excludeId && r.status !== 'cancelled' && r.status !== 'no-show');

    // Check time overlap (within 2 hour window)
    return reservations.filter(r => {
        const existingMinutes = timeToMinutes(r.time);
        const newMinutes = timeToMinutes(time);
        return Math.abs(existingMinutes - newMinutes) < 120;
    });
};

function timeToMinutes(time: string): number {
    const [hours, minutes] = time.split(':').map(Number);
    return hours * 60 + minutes;
}
