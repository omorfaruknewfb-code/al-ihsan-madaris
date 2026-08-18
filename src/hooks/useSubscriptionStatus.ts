'use client';

import { useState, useEffect } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';

export interface MadrasaSubscription {
  id: string;
  nameBangla?: string;
  name?: string;
  status: string; // pending_approval | active | inactive | deleted
  subscriptionType: string; // trial | basic | premium | custom
  trialEndDate?: string | number | { seconds: number; toDate?: () => Date }; // Firestore Timestamp, ISO string, or epoch
  trialStatus?: 'active' | 'expired' | 'converted';
  subscriptionExpiry?: string;
}

function parseFirestoreDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  if (typeof value === 'string' || typeof value === 'number') return new Date(value);
  if (typeof value === 'object' && value !== null) {
    const v = value as { toDate?: () => Date; seconds?: number };
    if (typeof v.toDate === 'function') return v.toDate();
    if (typeof v.seconds === 'number') return new Date(v.seconds * 1000);
  }
  return null;
}

export interface PlatformContact {
  contactWhatsApp: string;
  contactPhone: string;
  contactEmail: string;
  contactOfficeHours: string;
  maintenanceMode?: boolean;
}

const DEFAULT_CONTACT: PlatformContact = {
  contactWhatsApp: '+8801752564338',
  contactPhone: '+8801752564338',
  contactEmail: 'omorfaruknewfb@gmail.com',
  contactOfficeHours: 'শনি–বৃহস্পতি: সকাল ৯টা – রাত ৯টা',
};

export function useSubscriptionStatus() {
  const { userData } = useAuth();
  const madrasahId = userData?.madrasahId;
  const [madrasa, setMadrasa] = useState<MadrasaSubscription | null>(null);
  const [contact, setContact] = useState<PlatformContact>(DEFAULT_CONTACT);
  const [loading, setLoading] = useState(true);
  // Live-ticking now — Date.now() কে render-এর মধ্যে সরাসরি কল করা হলে
  // impure হয় (React Compiler purity rule)। তাই interval দিয়ে state-এ রাখা হয়।
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Madrasa subscription/trial doc — T03
  useEffect(() => {
    if (!madrasahId) {
      return;
    }
    const unsub = onSnapshot(
      doc(db, 'madrasas', madrasahId),
      (snap) => {
        if (snap.exists()) {
          setMadrasa({ id: snap.id, ...snap.data() } as MadrasaSubscription);
        }
        setLoading(false);
      },
      () => setLoading(false)
    );
    return () => unsub();
  }, [madrasahId]);

  // Platform contact info — T01 platforms/config (Admin-editable, Supplement v1.2 §4.3)
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'platforms', 'config'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          setContact({
            contactWhatsApp: data.contactWhatsApp || DEFAULT_CONTACT.contactWhatsApp,
            contactPhone: data.contactPhone || DEFAULT_CONTACT.contactPhone,
            contactEmail: data.contactEmail || DEFAULT_CONTACT.contactEmail,
            contactOfficeHours: data.contactOfficeHours || DEFAULT_CONTACT.contactOfficeHours,
            maintenanceMode: !!data.maintenanceMode,
          });
        }
      },
      () => {}
    );
    return () => unsub();
  }, []);

  const isTrial = madrasa?.subscriptionType === 'trial';
  const trialEndDate = parseFirestoreDate(madrasa?.trialEndDate);
  const msRemaining = trialEndDate ? trialEndDate.getTime() - now : 0;
  const isTrialExpired = isTrial && (madrasa?.trialStatus === 'expired' || msRemaining <= 0);
  // madrasahId না থাকলে load করার কিছু নেই — সরাসরি loading: false ধরা হবে
  const effectiveLoading = madrasahId ? loading : false;

  const remaining = msRemaining > 0
    ? {
        days: Math.floor(msRemaining / (1000 * 60 * 60 * 24)),
        hours: Math.floor((msRemaining / (1000 * 60 * 60)) % 24),
        minutes: Math.floor((msRemaining / (1000 * 60)) % 60),
        totalHours: msRemaining / (1000 * 60 * 60),
      }
    : { days: 0, hours: 0, minutes: 0, totalHours: 0 };

  return { madrasa, contact, loading: effectiveLoading, isTrial, isTrialExpired, remaining, madrasahId };
}
