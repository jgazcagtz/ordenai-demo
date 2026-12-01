import { createContext } from 'react';
import type { User, UserCredential } from 'firebase/auth';

export type UserRole = 'superadmin' | 'owner' | 'client' | null;

export interface AuthContextType {
    user: User | null;
    role: UserRole;
    loading: boolean;
    signIn: (email: string, password: string) => Promise<UserCredential>;
    signUp: (email: string, password: string) => Promise<UserCredential>;
    signOut: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);
