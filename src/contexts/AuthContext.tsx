'use client';

import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import {
  User, signInWithEmailAndPassword, signOut as firebaseSignOut,
  onIdTokenChanged, sendPasswordResetEmail, confirmPasswordReset,
  verifyPasswordResetCode, getIdTokenResult,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import * as Sentry from '@sentry/nextjs';
import { auth, db } from '@/lib/firebase';
import { ToastProvider } from '@/components/ui/Toast';

interface UserData {
  id: string;
  name: string;
  email: string;
  role: string;
  madrasahId?: string;
  phone?: string;
  photoURL?: string;
  status: string;
}

interface AuthContextType {
  user: User | null;
  userData: UserData | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  hasRole: (...roles: string[]) => boolean;
  sendResetEmail: (email: string) => Promise<void>;
  verifyResetCode: (oobCode: string) => Promise<string>;
  confirmReset: (oobCode: string, newPassword: string) => Promise<void>;
  refreshUserData: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [userData, setUserData] = useState<UserData | null>(null);
  const [loading, setLoading] = useState(true);

  // Blueprint v1.0 R13 — প্রতিটি Sentry error event-এ madrasahId ট্যাগ বাধ্যতামূলক
  useEffect(() => {
    if (userData?.madrasahId) {
      Sentry.setTag('madrasahId', userData.madrasahId);
      Sentry.setUser({ id: userData.id, role: userData.role });
    } else {
      Sentry.setTag('madrasahId', undefined);
      Sentry.setUser(null);
    }
  }, [userData?.madrasahId, userData?.id, userData?.role]);

  const syncClaims = async (uid: string) => {
    // Blueprint R12 — Firestore users.role/madrasahId পরিবর্তনের পর Custom Claims
    // (যা Firestore/Storage Security Rules enforce করে) সবসময় সাথে সাথে sync হতে হবে,
    // নইলে role পরিবর্তন UI-তে দেখা গেলেও প্রকৃত permission পুরনো থেকে যায়।
    try {
      // শূন্য-খরচ Migration — Cloud Function (httpsCallable) বদলে Vercel API Route
      const idToken = await auth.currentUser?.getIdToken();
      await fetch('/api/auth/sync-claims', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({ uid }),
      });
      // claims set হওয়ার পরে token force-refresh করলেই নতুন claims কার্যকর হবে
      const currentUser = auth.currentUser;
      if (currentUser) {
        await currentUser.getIdToken(true);
      }
    } catch (error) {
      console.warn('Could not sync auth claims:', error);
    }
  };

  useEffect(() => {
    const unsubscribe = onIdTokenChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        setUser(firebaseUser);
        
        try {
          const tokenResult = await getIdTokenResult(firebaseUser, false); // Don't force refresh on every change
          const claimsRole = typeof tokenResult.claims.role === 'string' ? tokenResult.claims.role : '';
          const claimsMadrasahId = typeof tokenResult.claims.madrasahId === 'string' ? tokenResult.claims.madrasahId : '';

          try {
            const userDoc = await getDoc(doc(db, 'users', firebaseUser.uid));
            if (userDoc.exists()) {
              const docData = userDoc.data() as Partial<UserData>;
              // Custom Claims (token) হলো single source of truth — Firestore/Storage
              // Security Rules এই claims দিয়েই enforce করে, তাই UI-ও একই role/tenant
              // দেখাবে যা আসলে কার্যকর হবে। Firestore doc শুধু fallback (claims সেট
              // হওয়ার আগে সাময়িক সময়ের জন্য) ও বাকি profile তথ্যের (name, phone) source।
              const resolvedRole = claimsRole || docData.role || 'guest';
              const resolvedMadrasahId = claimsMadrasahId || docData.madrasahId || undefined;
              
              // Check if madrasa is suspended (security check)
              if (resolvedMadrasahId && resolvedRole !== 'super_admin' && resolvedRole !== 'platform_admin') {
                try {
                  const madrasaDoc = await getDoc(doc(db, 'madrasas', resolvedMadrasahId));
                  if (madrasaDoc.exists()) {
                    const madrasaData = madrasaDoc.data();
                    if (madrasaData.status === 'suspended') {
                      console.log('=== AUTH: Madrasa is SUSPENDED, logging out user ===');
                      await firebaseSignOut(auth);
                      setUserData(null);
                      setUser(null);
                      setLoading(false);
                      // Store error message in localStorage for login page to display
                      localStorage.setItem('suspension_error', 'আপনার মাদ্রাসা স্থগিত করা হয়েছে। অনুগ্রহ করে অ্যাডমিনের সাথে যোগাযোগ করুন।');
                      return;
                    }
                  }
                } catch (e) {
                  console.error('Error checking madrasa suspension status:', e);
                }
              }
              
              setUserData({ ...docData, id: firebaseUser.uid, role: resolvedRole, madrasahId: resolvedMadrasahId } as UserData);
            } else if (claimsRole) {
              setUserData({
                id: firebaseUser.uid,
                name: firebaseUser.displayName || firebaseUser.email || 'User',
                email: firebaseUser.email || '',
                role: claimsRole,
                madrasahId: claimsMadrasahId || undefined,
                status: 'active',
              });
            } else {
              setUserData(null);
            }
          } catch (e) {
            console.error('Error fetching user data:', e);
            if (claimsRole) {
              setUserData({
                id: firebaseUser.uid,
                name: firebaseUser.displayName || firebaseUser.email || 'User',
                email: firebaseUser.email || '',
                role: claimsRole,
                madrasahId: claimsMadrasahId || undefined,
                status: 'active',
              });
            } else {
              setUserData(null);
            }
          }
        } catch (e) {
          console.error('Error refreshing auth token:', e);
          // Don't auto-logout on token refresh errors - keep user logged in
          // Only logout if firebaseUser is actually null
        }
      } else {
        setUser(null);
        setUserData(null);
      }
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  const signIn = async (email: string, password: string) => {
    const credentials = await signInWithEmailAndPassword(auth, email, password);
    await credentials.user.getIdToken(true);
    
    // Check suspension using API Route (server-side has full permissions)
    // শূন্য-খরচ Migration — Cloud Function (httpsCallable) বদলে Vercel API Route
    try {
      const idToken = await credentials.user.getIdToken();
      const res = await fetch('/api/auth/check-suspension', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ uid: credentials.user.uid }),
      });
      const result = await res.json().catch(() => ({}));
      if (result?.suspended) {
        await firebaseSignOut(auth);
        throw new Error('আপনার মাদ্রাসা স্থগিত করা হয়েছে। অনুগ্রহ করে অ্যাডমিনের সাথে যোগাযোগ করুন।');
      }
    } catch (e) {
      if (e instanceof Error && e.message.includes('স্থগিত')) {
        throw e;
      }
      // If the route fails, continue with login (graceful degradation)
      console.warn('Suspension check failed, continuing:', e);
    }
    
    await syncClaims(credentials.user.uid);
  };

  const signOut = async () => {
    await firebaseSignOut(auth);
    // Clear local storage on logout (Blueprint §4.3)
    localStorage.removeItem('lang');
  };

  const hasRole = (...roles: string[]) => {
    const normalizedTargetRoles = roles.map(role => role.toLowerCase());
    if (!userData?.role) return false;
    return normalizedTargetRoles.includes(userData.role.toLowerCase());
  };

  // Blueprint Supplement v1.2 §৬.১[D] — Forgot Password Flow ১ (Email Link)
  const sendResetEmail = async (email: string) => {
    await sendPasswordResetEmail(auth, email);
  };

  const verifyResetCode = async (oobCode: string) => {
    // Returns the email associated with the code — also validates it hasn't expired/been used
    return await verifyPasswordResetCode(auth, oobCode);
  };

  const confirmReset = async (oobCode: string, newPassword: string) => {
    await confirmPasswordReset(auth, oobCode, newPassword);
  };

  // প্রোফাইল আপডেট (নাম/মোবাইল/ছবি) করার পরে userData state রিফ্রেশ করতে —
  // পুরো page reload বা token refresh ছাড়াই Firestore থেকে নতুন doc পড়ে
  const refreshUserData = async () => {
    if (!auth.currentUser) return;
    try {
      const userDoc = await getDoc(doc(db, 'users', auth.currentUser.uid));
      if (userDoc.exists()) {
        const docData = userDoc.data() as Partial<UserData>;
        setUserData(prev => prev ? { ...prev, ...docData } as UserData : prev);
      }
    } catch (e) {
      console.warn('Could not refresh user data:', e);
    }
  };

  return (
    <AuthContext.Provider value={{ user, userData, loading, signIn, signOut, hasRole, sendResetEmail, verifyResetCode, confirmReset, refreshUserData }}>
      <ToastProvider>
        {children}
      </ToastProvider>
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
