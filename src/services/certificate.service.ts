// M09 Certificate Service
// Blueprint v1.0 M09, R01-R02

import {
  collection, doc, getDocs, getDoc, addDoc, updateDoc, runTransaction,
  query, where, orderBy, limit, startAfter,
  serverTimestamp, QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';
import type { CertificateTemplate, IssuedCertificate, CertificateType } from '@/types/certificate.types';

// ─── Templates ────────────────────────────────────────────────────────────────

export async function getCertificateTemplates(madrasahId: string): Promise<CertificateTemplate[]> {
  const q = query(
    collection(db, COLLECTIONS.CERTIFICATE_TEMPLATES),
    where('madrasahId', '==', madrasahId),
    where('status', '==', 'active'),
    orderBy('createdAt', 'asc')
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }) as CertificateTemplate);
}

export async function getCertificateTemplateById(id: string): Promise<CertificateTemplate | null> {
  const snap = await getDoc(doc(db, COLLECTIONS.CERTIFICATE_TEMPLATES, id));
  if (!snap.exists()) return null;
  return { id: snap.id, ...snap.data() } as CertificateTemplate;
}

export async function createCertificateTemplate(
  madrasahId: string,
  userId: string,
  data: Omit<CertificateTemplate, 'id' | 'madrasahId' | 'status' | 'createdAt' | 'updatedAt' | 'createdBy' | 'updatedBy'>
): Promise<string> {
  const ref = await addDoc(collection(db, COLLECTIONS.CERTIFICATE_TEMPLATES), {
    ...data,
    madrasahId,
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    createdBy: userId,
    updatedBy: userId,
  });
  return ref.id;
}

// Soft Delete — Blueprint R02
export async function deleteCertificateTemplate(id: string, userId: string): Promise<void> {
  await updateDoc(doc(db, COLLECTIONS.CERTIFICATE_TEMPLATES, id), {
    status: 'deleted',
    updatedAt: serverTimestamp(),
    updatedBy: userId,
  });
}

// ─── Issued Certificates ──────────────────────────────────────────────────────

// বাগ ফিক্স — আগে generateCertNumber() একটা query (snap.size) থেকে serial বের করত,
// কোনো lock ছাড়াই। দুইজন Admin/Principal একসাথে certificate issue করলে দুইজনেই
// একই snap.size পড়ে একই serial number পেতে পারতেন (race condition, duplicate
// certificate number)। এখন transaction-safe counter document ব্যবহার করা হচ্ছে —
// counter read + increment + certificate create সব একই runTransaction-এ atomic।
function certCounterId(madrasahId: string, type: CertificateType, year: number): string {
  return `${madrasahId}_${type}_${year}`;
}

export async function issueNewCertificate(
  madrasahId: string,
  userId: string,
  issuedByName: string,
  issuedByRole: 'madrasa_admin' | 'principal',
  data: Omit<IssuedCertificate, 'id' | 'madrasahId' | 'certificateNumber' | 'issuedBy' | 'issuedByName' | 'issuedByRole' | 'status' | 'createdAt' | 'updatedAt' | 'createdBy' | 'updatedBy'>
): Promise<string> {
  const prefix = data.templateType === 'tc' ? 'TC' : 'CERT';
  const year = new Date().getFullYear();
  const counterRef = doc(db, COLLECTIONS.CERTIFICATE_COUNTERS, certCounterId(madrasahId, data.templateType, year));
  const certRef = doc(collection(db, COLLECTIONS.ISSUED_CERTIFICATES));

  await runTransaction(db, async (transaction) => {
    const counterSnap = await transaction.get(counterRef);
    const nextSerial = counterSnap.exists() ? (counterSnap.data().count || 0) + 1 : 1;
    const certificateNumber = `${prefix}-${year}-${String(nextSerial).padStart(4, '0')}`;

    transaction.set(counterRef, {
      madrasahId,
      count: nextSerial,
      updatedAt: serverTimestamp(),
    }, { merge: true });

    transaction.set(certRef, {
      ...data,
      madrasahId,
      certificateNumber,
      issuedBy: userId,
      issuedByName,
      issuedByRole,
      status: 'active',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: userId,
      updatedBy: userId,
    });
  });

  return certRef.id;
}

export async function getIssuedCertificates(
  madrasahId: string,
  pageSize = 50,
  lastDoc?: QueryDocumentSnapshot
): Promise<{ certificates: IssuedCertificate[]; lastDoc: QueryDocumentSnapshot | null }> {
  let q = query(
    collection(db, COLLECTIONS.ISSUED_CERTIFICATES),
    where('madrasahId', '==', madrasahId),
    where('status', '==', 'active'),
    orderBy('createdAt', 'desc'),
    limit(pageSize)
  );
  if (lastDoc) q = query(q, startAfter(lastDoc));
  const snap = await getDocs(q);
  return {
    certificates: snap.docs.map(d => ({ id: d.id, ...d.data() }) as IssuedCertificate),
    lastDoc: snap.docs[snap.docs.length - 1] ?? null,
  };
}

export async function getIssuedCertificatesByStudent(madrasahId: string, studentId: string): Promise<IssuedCertificate[]> {
  const q = query(
    collection(db, COLLECTIONS.ISSUED_CERTIFICATES),
    where('madrasahId', '==', madrasahId),
    where('studentId', '==', studentId),
    where('status', '==', 'active'),
    orderBy('createdAt', 'desc')
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }) as IssuedCertificate);
}

export async function getIssuedCertificateById(id: string): Promise<IssuedCertificate | null> {
  const snap = await getDoc(doc(db, COLLECTIONS.ISSUED_CERTIFICATES, id));
  if (!snap.exists()) return null;
  return { id: snap.id, ...snap.data() } as IssuedCertificate;
}

// Soft Delete — Blueprint R02
export async function revokeIssuedCertificate(id: string, userId: string): Promise<void> {
  await updateDoc(doc(db, COLLECTIONS.ISSUED_CERTIFICATES, id), {
    status: 'deleted',
    updatedAt: serverTimestamp(),
    updatedBy: userId,
  });
}
