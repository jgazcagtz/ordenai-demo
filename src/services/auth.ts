import { auth, db } from './firebase';
import {
    createUserWithEmailAndPassword,
    signInWithEmailAndPassword,
    signOut,
    updateProfile
} from 'firebase/auth';
import { doc, setDoc, getDoc } from 'firebase/firestore';
import { type User, type UserRole } from '../types';

export const registerUser = async (email: string, pass: string, name: string, role: UserRole) => {
    if (!email || !pass || pass.length < 6) {
        throw new Error('Invalid registration data');
    }
    const cred = await createUserWithEmailAndPassword(auth, email, pass);
    await updateProfile(cred.user, { displayName: name });

    const userData: User = {
        uid: cred.user.uid,
        email,
        displayName: name,
        role
    };

    await setDoc(doc(db, 'users', cred.user.uid), userData);
    return userData;
};

export const loginUser = async (email: string, pass: string) => {
    const cred = await signInWithEmailAndPassword(auth, email, pass);
    try {
        const userDoc = await getDoc(doc(db, 'users', cred.user.uid));
        if (userDoc.exists()) {
            return userDoc.data() as User;
        }
    } catch (err) {
        console.error('Error fetching user profile, defaulting to client role:', err);
    }
    return {
        uid: cred.user.uid,
        email: cred.user.email!,
        role: 'client',
        displayName: cred.user.displayName || ''
    } as User;
};

export const logoutUser = () => signOut(auth);
