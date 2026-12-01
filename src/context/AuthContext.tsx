import React, { useEffect, useRef, useState } from 'react';
import {
    onAuthStateChanged,
    signOut as firebaseSignOut,
    createUserWithEmailAndPassword,
    deleteUser,
    signInWithEmailAndPassword,
    getIdTokenResult,
    sendEmailVerification,
    type User
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db, firebaseReady } from '../services/firebase';
import { AuthContext, type UserRole } from './authContextCore';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [user, setUser] = useState<User | null>(null);
    const [role, setRole] = useState<UserRole>(null);
    const [loading, setLoading] = useState(firebaseReady);
    const authVersionRef = useRef(0);

    useEffect(() => {
        if (!firebaseReady) {
            return;
        }

        const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
            const thisVersion = ++authVersionRef.current;

            setUser(currentUser);
            setLoading(true);

            if (currentUser) {
                try {
                    const [tokenResult, userDoc] = await Promise.all([
                        getIdTokenResult(currentUser),
                        getDoc(doc(db, 'users', currentUser.uid)),
                    ]);
                    if (thisVersion !== authVersionRef.current) return;

                    // Platform authority is server-issued only. Never trust the
                    // user-editable profile document for elevated privileges.
                    if (
                        tokenResult.claims.platformAdmin === true ||
                        tokenResult.claims.superadmin === true
                    ) {
                        setRole('superadmin');
                    } else if (userDoc.exists()) {
                        const userData = userDoc.data();
                        if (userData.accountType === 'client' || userData.role === 'client') {
                            setRole('client');
                        } else {
                            setRole('owner');
                        }
                    } else {
                        setRole('owner');
                    }
                } catch (error) {
                    if (thisVersion !== authVersionRef.current) return;
                    console.error('Error fetching user role:', error);
                    setRole('owner');
                }
            } else {
                setRole(null);
            }

            if (thisVersion !== authVersionRef.current) return;
            setLoading(false);
        });

        return () => unsubscribe();
    }, []);

    const signIn = (email: string, password: string) => {
        return signInWithEmailAndPassword(auth, email, password);
    };

    const signUp = async (email: string, password: string) => {
        const cred = await createUserWithEmailAndPassword(auth, email, password);
        try {
            // Send verification before any optional profile work. Previously a
            // Firestore failure here stranded a valid Auth account without a
            // verification email, so retrying only produced email-already-in-use.
            // The verified bootstrap endpoint now provisions the profile in the
            // same server-side transaction as the workspace.
            await sendEmailVerification(cred.user, {
                url: `${window.location.origin}/login?verified=1`,
            });
        } catch (verificationError) {
            // A just-created password user has a recent credential, so rollback
            // is normally permitted. Never leave an unusable account behind when
            // the configured Auth domain/continue URL rejects verification.
            try {
                await deleteUser(cred.user);
            } catch (cleanupError) {
                console.error('Could not roll back incomplete Firebase Auth signup:', cleanupError);
                await firebaseSignOut(auth).catch(() => undefined);
            }
            throw verificationError;
        }
        authVersionRef.current++;
        setUser(cred.user);
        setRole('owner');
        setLoading(false);
        return cred;
    };

    const signOut = async () => {
        await firebaseSignOut(auth);
    };

    return (
        <AuthContext.Provider value={{ user, role, loading, signIn, signUp, signOut }}>
            {children}
        </AuthContext.Provider>
    );
};
