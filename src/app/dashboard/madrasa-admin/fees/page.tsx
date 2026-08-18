'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, query, where, orderBy, limit, startAfter, startAt, endAt,
  serverTimestamp, doc, getCountFromServer, runTransaction,
  type QueryConstraint, type QueryDocumentSnapshot, type DocumentData
} from 'firebase/firestore';
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { Plus, Search, Receipt, CheckCircle, Clock, AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { PasswordInput } from '@/components/ui/PasswordInput';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { offlineQueue } from '@/lib/offlineQueue';
import { logAuditEvent } from '@/lib/auditLog';

// Blueprint R04 — Server-side Pagination, সর্বোচ্চ ৫০টি Record per page, cursor-based
const PAGE_SIZE = 50;

interface FeeRecord {
  id?: string;
  studentId: string;
  studentName: string;
  studentClass: string;
  feeMonth: string;
  feeYear: string;
  totalAmount: number;
  paidAmount: number;
  dueAmount: number;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
  paymentMethod: 'cash' | 'bkash' | 'nagad' | 'bank';
  receiptNumber?: string;
  paymentDate?: string;
  madrasahId: string;
  status: string;
  createdAt: unknown;
  updatedAt: unknown;
  // Void/Reversal fields (বাগ ফিক্স — Blueprint R08 HARD CONSTRAINT: Delete নিষিদ্ধ,
  // Counter-entry বাধ্যতামূলক। আগে এখানে status:'deleted' সেট করে entry disappear
  // করানো হতো, যা কার্যত hard-delete ছিল এবং সব report/query থেকে চিরতরে হারিয়ে যেত।)
  entryKind?: 'normal' | 'reversal';
  originalEntryId?: string; // reversal entry-তে বাধ্যতামূলক — মূল entry-র সাথে link
  isVoided?: boolean;       // মূল entry-তে flag — Delete নয়, Voided চিহ্নিত
  voidReason?: string;
  voidedBy?: string;
  voidedByRole?: string;
  voidedAt?: unknown;
}

export default function FeesPage() {
  const { user, userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();
  const { effectivelyOnline } = useOnlineStatus(); // v1.3 offline support
  const t = useTranslations('fees');
  const tc = useTranslations('common');
  const [fees, setFees] = useState<FeeRecord[]>([]);
  const [students, setStudents] = useState<Array<{ id: string; name: string; nameBangla?: string; class?: string }>>([]);
  const [fetching, setFetching] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState<'all' | 'paid' | 'partial' | 'unpaid'>('all');
  const [searchResults, setSearchResults] = useState<FeeRecord[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchCapped, setSearchCapped] = useState(false);
  const [confirmVoid, setConfirmVoid] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidPassword, setVoidPassword] = useState('');
  const [printFee, setPrintFee] = useState<FeeRecord | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchTerm.trim()), 400);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  // Pagination — Blueprint R04
  const [pageCursors, setPageCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [totalCount, setTotalCount] = useState(0);

  // canonical stored value বাংলা থাকে (feeMonth field হিসেবে Firestore-এ সংরক্ষিত ও fee-history
  // report-এ পড়া হয়); dropdown-এ display-র জন্য নিচে t('months.mN') দিয়ে ভাষা-অনুযায়ী label দেখানো হয়
  const months = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
  const getMonthLabel = (bnMonth: string) => {
    const idx = months.indexOf(bnMonth);
    return idx >= 0 ? t(`months.m${idx + 1}`) : bnMonth;
  };

  const [formData, setFormData] = useState({
    studentId: '',
    feeMonth: months[new Date().getMonth()],
    feeYear: new Date().getFullYear().toString(),
    totalAmount: '',
    paidAmount: '',
    paymentMethod: 'cash' as const,
    paymentDate: new Date().toISOString().split('T')[0],
  });

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin') && !hasRole('principal') && !hasRole('accountant')) {
      router.push('/dashboard');
    }
  }, [userData, loading, hasRole, router]);

  const fetchData = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = pageCursors, status: 'all' | 'paid' | 'partial' | 'unpaid' = filterStatus) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;

      const countConstraints: QueryConstraint[] = [
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
      ];
      if (status !== 'all') countConstraints.push(where('paymentStatus', '==', status));

      const baseConstraints: QueryConstraint[] = [...countConstraints, orderBy('paymentDate', 'desc')];

      const pageConstraints = [...baseConstraints];
      if (cursor) pageConstraints.push(startAfter(cursor));
      pageConstraints.push(limit(PAGE_SIZE));

      const [feesSnap, studSnap, countSnap] = await Promise.all([
        getDocs(query(collection(db, 'student_fees'), ...pageConstraints)),
        getDocs(query(collection(db, 'students'), where('madrasahId', '==', mid), where('status', '==', 'active'))),
        getCountFromServer(query(collection(db, 'student_fees'), ...countConstraints)),
      ]);
      setFees(feesSnap.docs.map(d => ({ id: d.id, ...d.data() })) as FeeRecord[]);
      setStudents(studSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Array<{ id: string; name: string; nameBangla?: string; class?: string }>);
      setTotalCount(countSnap.data().count);
      setHasNextPage(feesSnap.docs.length === PAGE_SIZE);

      const lastDoc = feesSnap.docs[feesSnap.docs.length - 1] || null;
      setPageCursors(prev => {
        const next = [...prev];
        next[targetPageIndex + 1] = lastDoc;
        return next;
      });
      setPageIndex(targetPageIndex);
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, filterStatus, showToast, t]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (userData?.madrasahId) fetchData(0, [null]).catch(e => { console.error(e); showToast('error', t('errorLoadFailed')); });
  }, [userData?.madrasahId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ফিল্টার (paid/partial/unpaid) বদলালে server-side query আবার চালাও, pagination প্রথম পাতায় reset
  const isFirstStatusRender = useRef(true);
  useEffect(() => {
    if (isFirstStatusRender.current) { isFirstStatusRender.current = false; return; }
    if (userData?.madrasahId) fetchData(0, [null], filterStatus).catch(e => { console.error(e); showToast('error', t('errorLoadFailed')); });
  }, [filterStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Server-side Search — পুরো মাদ্রাসার সব ফি রেকর্ডের মধ্যে খোঁজে (শুধু বর্তমান পাতায় নয়) ──
  // ছাত্রের নাম (studentName) ও Receipt Number — দুটোতে আলাদা prefix-range query
  useEffect(() => {
    const runSearch = async () => {
      if (!userData?.madrasahId || !debouncedSearch) {
        setSearchResults(null);
        setSearchCapped(false);
        return;
      }
      setSearching(true);
      try {
        const mid = userData.madrasahId;
        const term = debouncedSearch;
        const SEARCH_LIMIT = 30;

        const buildConstraints = (field: 'studentName' | 'receiptNumber'): QueryConstraint[] => {
          const c: QueryConstraint[] = [where('madrasahId', '==', mid), where('status', '==', 'active')];
          if (filterStatus !== 'all') c.push(where('paymentStatus', '==', filterStatus));
          c.push(orderBy(field), startAt(term), endAt(term + '\uf8ff'), limit(SEARCH_LIMIT));
          return c;
        };

        const [nameSnap, receiptSnap] = await Promise.all([
          getDocs(query(collection(db, 'student_fees'), ...buildConstraints('studentName'))),
          getDocs(query(collection(db, 'student_fees'), ...buildConstraints('receiptNumber'))),
        ]);

        const merged = new Map<string, FeeRecord>();
        let cappedAny = false;
        for (const snap of [nameSnap, receiptSnap]) {
          if (snap.docs.length === SEARCH_LIMIT) cappedAny = true;
          for (const d of snap.docs) merged.set(d.id, { id: d.id, ...d.data() } as FeeRecord);
        }
        const list = Array.from(merged.values()).sort((a, b) => (b.paymentDate || '').localeCompare(a.paymentDate || ''));
        setSearchResults(list);
        setSearchCapped(cappedAny);
      } catch (e) {
        console.error(e);
        showToast('error', t('errorLoadFailed'));
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    };
    runSearch();
  }, [debouncedSearch, filterStatus, userData?.madrasahId]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToNextPage = () => { if (hasNextPage) fetchData(pageIndex + 1).catch(e => console.error(e)); };
  const goToPrevPage = () => { if (pageIndex > 0) fetchData(pageIndex - 1).catch(e => console.error(e)); };
  const refreshCurrentPage = () => fetchData(pageIndex).catch(e => console.error(e));

  // সব পৃষ্ঠার সামগ্রিক আদায়/বকেয়া — Server-side aggregate (sum) query, pagination-এর দ্বারা প্রভাবিত নয়
  const [aggTotals, setAggTotals] = useState({ collected: 0, due: 0 });
  useEffect(() => {
    if (!userData?.madrasahId) return;
    (async () => {
      try {
        const { getAggregateFromServer, sum } = await import('firebase/firestore');
        const mid = userData.madrasahId;
        const baseWhere = [where('madrasahId', '==', mid), where('status', '==', 'active')] as const;
        const agg = await getAggregateFromServer(
          query(collection(db, 'student_fees'), ...baseWhere),
          { collected: sum('paidAmount'), due: sum('dueAmount') }
        );
        setAggTotals({ collected: agg.data().collected || 0, due: agg.data().due || 0 });
      } catch (e) { console.error('Aggregate fetch failed', e); }
    })();
  }, [userData?.madrasahId, pageIndex]); // পৃষ্ঠা পরিবর্তনেও refresh (নতুন এন্ট্রি যোগ হতে পারে)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.id || !userData?.madrasahId) {
      showToast('error', t('errorNotLoggedIn'));
      return;
    }
    if (!formData.studentId) { showToast('error', t('errorSelectStudent')); return; }

    const total = parseFloat(formData.totalAmount) || 0;
    const paid = parseFloat(formData.paidAmount) || 0;

    // বাগ ফিক্স #৪ — paidAmount কখনো totalAmount-এর বেশি হতে পারবে না (negative due রোধ)
    if (total <= 0) { showToast('error', t('errorTotalMustBePositive')); return; }
    if (paid < 0) { showToast('error', t('errorPaidNegative')); return; }
    if (paid > total) { showToast('error', t('errorPaidExceedsTotal')); return; }

    try {
      const student = students.find(s => s.id === formData.studentId);
      const total = parseFloat(formData.totalAmount) || 0;
      const paid = parseFloat(formData.paidAmount) || 0;
      const due = total - paid;
      const paymentStatus = paid >= total ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
      // বাগ ফিক্স #৬ — Date.now().slice(-8) collision-প্রবণ; crypto random suffix দিয়ে
      // globally-unique রসিদ নম্বর তৈরি করা হচ্ছে
      const uniqueSuffix = (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
      const receiptNumber = effectivelyOnline
        ? `RCP-${uniqueSuffix}`
        : `OFFLINE-${userData.madrasahId.slice(-4)}-${uniqueSuffix}`;

      const feeData = {
        studentId: formData.studentId,
        studentName: student?.nameBangla || student?.name || '',
        studentClass: student?.class || '',
        feeMonth: formData.feeMonth,
        feeYear: formData.feeYear,
        totalAmount: total,
        paidAmount: paid,
        dueAmount: due,
        paymentStatus,
        paymentMethod: formData.paymentMethod,
        paymentDate: formData.paymentDate,
        receiptNumber,
        madrasahId: userData.madrasahId,
        status: 'active',
        createdBy: userData.id,
        updatedBy: userData.id,
      };

      if (effectivelyOnline) {
        // বাগ ফিক্স #১ ও #৮ — একই ছাত্রের একই মাস/বছরের জন্য Deterministic Document ID
        // (studentId_feeYear_feeMonth) ব্যবহার করে Firestore Transaction-এর ভেতরে
        // duplicate-check ও create একসাথে atomically করা হচ্ছে — race condition বন্ধ
        const monthIndex = months.indexOf(formData.feeMonth);
        const safeMonthIndex = monthIndex >= 0 ? monthIndex : 0;
        const feeDocId = `FEE_${formData.studentId}_${formData.feeYear}_${safeMonthIndex}`;
        const feeRef = doc(db, 'student_fees', feeDocId);

        await runTransaction(db, async (transaction) => {
          const existing = await transaction.get(feeRef);
          if (existing.exists() && existing.data().status === 'active') {
            throw new Error('DUPLICATE_FEE_ENTRY');
          }
          transaction.set(feeRef, {
            ...feeData,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        });
        showToast('success', t('successSaved', { receiptNumber }));
        refreshCurrentPage();
      } else {
        // Offline: queue-এ রাখো — v1.3 §8.2
        await offlineQueue.addToQueue({
          madrasahId: userData.madrasahId,
          type: 'fee_collection',
          action: 'create',
          collectionPath: 'student_fees',
          data: feeData,
        });
        showToast('success', t('successOfflineSaved', { receiptNumber }));
      }

      setShowForm(false);
      setFormData(prev => ({ ...prev, studentId: '', totalAmount: '', paidAmount: '' }));
    } catch (e) {
      console.error(e);
      if (e instanceof Error && e.message === 'DUPLICATE_FEE_ENTRY') {
        showToast('error', t('errorDuplicateFeeEntry', { month: formData.feeMonth, year: formData.feeYear }));
      } else {
        showToast('error', t('errorSaveFailed'));
      }
    } finally {
      setSaving(false);
    }
  };

  // Void/Reversal — Blueprint R08 HARD CONSTRAINT: ভুল Entry Delete নয়, লাল
  // Counter-entry তৈরি হবে (originalEntryId সহ)। আগে এখানে status:'deleted' সেট
  // হতো যা কার্যত hard-delete ছিল — এন্ট্রি সব report/query থেকে চিরতরে হারিয়ে
  // যেত এবং financial trail নষ্ট হতো। এখন accounts/page.tsx-এর মতোই reversal
  // counter-entry pattern ব্যবহার করা হলো, এবং password re-confirm যোগ হলো
  // (Supplement v1.1 §৪.৭ — Void/Reversal-এ approver-এর password re-confirm বাধ্যতামূলক)।
  const handleVoid = async (id: string) => {
    if (!confirmVoid) return;
    if (!userData?.id || !userData?.madrasahId || !user?.email) {
      showToast('error', t('errorNotLoggedIn'));
      return;
    }
    // Blueprint §৩.৬ Permission Matrix — Void/বাতিল শুধু Admin/Principal করতে পারবেন, Accountant নয়
    if (!hasRole('madrasa_admin') && !hasRole('principal')) {
      showToast('error', t('errorVoidPermissionDenied'));
      setConfirmVoid(null);
      return;
    }
    if (!voidReason.trim()) {
      showToast('error', t('errorVoidReasonRequired'));
      return;
    }
    try {
      // Password re-confirm — Firebase reauthentication (Supplement v1.1 §৪.৭)
      const credential = EmailAuthProvider.credential(user.email, voidPassword);
      await reauthenticateWithCredential(user, credential);

      // মূল entry-র সম্পূর্ণ তথ্য দরকার reversal তৈরির জন্য — বর্তমান তালিকা থেকে খুঁজে নেওয়া হলো
      const source = isSearchMode ? (searchResults || []) : fees;
      const original = source.find(f => f.id === id);
      if (!original) {
        showToast('error', t('errorOriginalNotFound'));
        setConfirmVoid(null);
        return;
      }

      const feeRef = doc(db, 'student_fees', id);
      const reversalRef = doc(collection(db, 'student_fees')); // transaction-এ addDoc চলে না, তাই আগে থেকে ID generate

      // Atomic: reversal entry তৈরি + মূল entry-তে isVoided flag — দুটোই সফল বা দুটোই বাতিল
      // Transaction-এর ভেতরে read guard — একই entry দুইবার void হওয়া (race condition) রোধে
      await runTransaction(db, async (transaction) => {
        const existing = await transaction.get(feeRef);
        if (!existing.exists()) {
          throw new Error('FEE_NOT_FOUND');
        }
        if (existing.data()?.isVoided) {
          throw new Error('ALREADY_VOIDED');
        }

        // ১. লাল Counter-entry — originalEntryId বাধ্যতামূলক, ঋণাত্মক amount —
        //    রিপোর্টে sum করলে মূল + reversal মিলে নেট শূন্য হয়ে যাবে
        transaction.set(reversalRef, {
          studentId: original.studentId,
          studentName: original.studentName,
          studentClass: original.studentClass,
          feeMonth: original.feeMonth,
          feeYear: original.feeYear,
          totalAmount: -Math.abs(original.totalAmount || 0),
          paidAmount: -Math.abs(original.paidAmount || 0),
          dueAmount: -Math.abs(original.dueAmount || 0),
          paymentStatus: original.paymentStatus,
          paymentMethod: original.paymentMethod,
          paymentDate: new Date().toISOString().split('T')[0],
          entryKind: 'reversal',
          originalEntryId: id,
          madrasahId: userData.madrasahId,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        // ২. মূল entry-তে isVoided flag — Delete নয়, status অপরিবর্তিত থাকে
        transaction.update(feeRef, {
          isVoided: true,
          voidReason: voidReason.trim(),
          voidedBy: userData.id,
          voidedByRole: userData.role,
          voidedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      await logAuditEvent({
        madrasahId: userData.madrasahId,
        action: 'fee_voided',
        severity: 'warning',
        performedBy: userData.id,
        targetCollection: 'student_fees',
        targetId: id,
        details: { reason: voidReason.trim(), approvedByRole: userData.role },
      });
      showToast('success', t('successVoided'));
      setConfirmVoid(null);
      setVoidReason('');
      setVoidPassword('');
      refreshCurrentPage();
    } catch (e) {
      const code = (e as { code?: string })?.code;
      const msg = (e as { message?: string })?.message;
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        // ভুল পাসওয়ার্ড — মোডাল খোলা রাখা হলো, শুধু password field খালি করে আবার চেষ্টা করতে দেওয়া হলো
        showToast('error', t('errorWrongPassword'));
        setVoidPassword('');
        return;
      }
      if (msg === 'ALREADY_VOIDED') {
        showToast('error', t('errorFeeAlreadyVoided'));
      } else if (msg === 'FEE_NOT_FOUND') {
        showToast('error', t('errorOriginalNotFound'));
      } else {
        showToast('error', t('errorVoidFailed'));
      }
      setConfirmVoid(null);
      setVoidReason('');
      setVoidPassword('');
    }
  };

  const isSearchMode = debouncedSearch.length > 0;
  const filtered = isSearchMode ? (searchResults || []) : fees;

  // মোট আদায়/বকেয়া — aggTotals থেকে (সব পৃষ্ঠা জুড়ে সঠিক, pagination-এ প্রভাবিত নয়)

  const statusBadge = (status: string) => {
    const map: Record<string, string> = {
      paid: 'bg-green-100 text-green-700',
      partial: 'bg-yellow-100 text-yellow-700',
      unpaid: 'bg-red-100 text-red-700',
    };
    const labels: Record<string, string> = { paid: t('paymentStatus.paid'), partial: t('paymentStatus.partial'), unpaid: t('paymentStatus.unpaid') };
    return <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${map[status] || 'bg-gray-100 text-gray-600'}`}>{labels[status] || status}</span>;
  };

  if (loading || fetching) {
    return (
      <DashboardLayout>
        <div className="space-y-4">
          {[...Array(5)].map((_, i) => <div key={i} className="h-14 skeleton rounded-xl" />)}
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="space-y-5">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{t('title')}</h1>
            <p className="text-sm text-gray-500 mt-1">{t('subtitle')}</p>
          </div>
          <button
            onClick={() => setShowForm(true)}
            className="flex items-center gap-2 bg-[#1B4F72] text-white px-4 py-2 rounded-lg hover:bg-[#154066] text-sm font-medium transition-colors"
          >
            <Plus size={16} /> {t('addFeeButton')}
          </button>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-green-100 rounded-lg flex items-center justify-center"><CheckCircle size={20} className="text-green-600" /></div>
              <div>
                <p className="text-xs text-gray-500">{t('statTotalCollected')}</p>
                <p className="text-xl font-bold text-gray-900">৳{aggTotals.collected.toLocaleString()}</p>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-red-100 rounded-lg flex items-center justify-center"><AlertTriangle size={20} className="text-red-600" /></div>
              <div>
                <p className="text-xs text-gray-500">{t('statTotalDue')}</p>
                <p className="text-xl font-bold text-gray-900">৳{aggTotals.due.toLocaleString()}</p>
              </div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center"><Receipt size={20} className="text-blue-600" /></div>
              <div>
                <p className="text-xs text-gray-500">{t('statTotalReceipts')}</p>
                <p className="text-xl font-bold text-gray-900">{totalCount}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Filters */}
        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 flex flex-col sm:flex-row gap-3">
          <div className="flex-1 relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder={t('searchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
            />
            {isSearchMode && searching && (
              <p className="text-xs text-gray-400 mt-1">{tc('loading')}</p>
            )}
            {isSearchMode && searchCapped && (
              <p className="text-xs text-amber-600 mt-1">{t('searchCappedNotice')}</p>
            )}
          </div>
          <div className="flex gap-2">
            {(['all', 'paid', 'partial', 'unpaid'] as const).map(s => (
              <button
                key={s}
                onClick={() => setFilterStatus(s)}
                className={`px-3 py-2 rounded-lg text-xs font-medium transition-colors ${filterStatus === s ? 'bg-[#1B4F72] text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
              >
                {s === 'all' ? tc('all') : t(`paymentStatus.${s}`)}
              </button>
            ))}
          </div>
        </div>

        {/* Table */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-100">
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-gray-50">{t('columnStudent')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('columnMonthYear')}</th>
                  <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('columnTotal')}</th>
                  <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('paidAmount')}</th>
                  <th className="text-right px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('dueAmount')}</th>
                  <th className="text-center px-4 py-3 font-semibold text-gray-700">{t('columnStatus')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden lg:table-cell">{t('receiptNumber')}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {filtered.length === 0 ? (
                  <tr><td colSpan={8}>
                    <EmptyState icon={Clock} title={isSearchMode ? t('noResults') : t('noRecords')} compact />
                  </td></tr>
                ) : filtered.map(fee => (
                  <tr key={fee.id} className={`hover:bg-gray-50 transition-colors group ${fee.isVoided ? 'opacity-60' : ''}`}>
                    <td className="px-4 py-3 font-medium text-gray-900 sticky left-0 z-10 bg-white group-hover:bg-gray-50">
                      {fee.studentName}
                      {fee.entryKind === 'reversal' && (
                        <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-600">{t('voidAction')}</span>
                      )}
                      {fee.isVoided && (
                        <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-gray-200 text-gray-600">{t('errorFeeAlreadyVoided')}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-gray-600 hidden sm:table-cell">{fee.feeMonth} {fee.feeYear}</td>
                    <td className="px-4 py-3 text-right text-gray-900">৳{(fee.totalAmount || 0).toLocaleString()}</td>
                    <td className="px-4 py-3 text-right text-green-700 font-medium">৳{(fee.paidAmount || 0).toLocaleString()}</td>
                    <td className="px-4 py-3 text-right text-red-600 hidden md:table-cell">৳{(fee.dueAmount || 0).toLocaleString()}</td>
                    <td className="px-4 py-3 text-center">{statusBadge(fee.paymentStatus)}</td>
                    <td className="px-4 py-3 text-gray-500 text-xs hidden lg:table-cell">{fee.receiptNumber}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2 justify-end">
                        <button
                          onClick={() => setPrintFee(fee)}
                          className="text-xs text-blue-600 hover:text-blue-800"
                        >{tc('print')}</button>
                        {(hasRole('madrasa_admin') || hasRole('principal')) && !fee.isVoided && fee.entryKind !== 'reversal' && (
                          <button
                            onClick={() => setConfirmVoid(fee.id!)}
                            className="text-xs text-red-500 hover:text-red-700"
                          >{t('voidAction')}</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 text-sm">
            <span className="text-gray-500">
              {isSearchMode
                ? t('filteredResultCount', { count: filtered.length })
                : t('pageShowingCount', { page: pageIndex + 1, shown: fees.length, total: totalCount })}
            </span>
            {!isSearchMode && (
              <div className="flex items-center gap-2">
                <button onClick={goToPrevPage} disabled={pageIndex === 0 || fetching} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                  <ChevronLeft size={14} /> {tc('previous')}
                </button>
                <button onClick={goToNextPage} disabled={!hasNextPage || fetching} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                  {tc('next')} <ChevronRight size={14} />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Add Fee Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowForm(false)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-lg">
            <div className="p-5 border-b border-gray-100">
              <h2 className="text-lg font-semibold text-gray-900">{t('newFeeModalTitle')}</h2>
            </div>
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('selectStudentLabel')} *</label>
                <select
                  required
                  value={formData.studentId}
                  onChange={e => setFormData(p => ({ ...p, studentId: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                >
                  <option value="">{t('selectStudentPlaceholder')}</option>
                  {students.map(s => <option key={s.id} value={s.id}>{s.nameBangla || s.name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('feeMonth')} *</label>
                  <select
                    value={formData.feeMonth}
                    onChange={e => setFormData(p => ({ ...p, feeMonth: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                  >
                    {months.map(m => <option key={m} value={m}>{getMonthLabel(m)}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('feeYear')} *</label>
                  <input
                    type="number"
                    value={formData.feeYear}
                    onChange={e => setFormData(p => ({ ...p, feeYear: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('totalFeeLabel')} *</label>
                  <input
                    type="number"
                    required
                    min="0"
                    value={formData.totalAmount}
                    onChange={e => setFormData(p => ({ ...p, totalAmount: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('paidAmountLabel')} *</label>
                  <input
                    type="number"
                    required
                    min="0"
                    value={formData.paidAmount}
                    onChange={e => setFormData(p => ({ ...p, paidAmount: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('paymentMethodLabel')}</label>
                  <select
                    value={formData.paymentMethod}
                    onChange={e => setFormData(p => ({ ...p, paymentMethod: e.target.value as 'cash' }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                  >
                    <option value="cash">{t('paymentMethod.cash')}</option>
                    <option value="bkash">{t('paymentMethod.bkash')}</option>
                    <option value="nagad">{t('paymentMethod.nagad')}</option>
                    <option value="bank">{t('paymentMethod.bank')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('paymentDate')}</label>
                  <input
                    type="date"
                    value={formData.paymentDate}
                    onChange={e => setFormData(p => ({ ...p, paymentDate: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                  />
                </div>
              </div>
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setShowForm(false)} className="flex-1 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50">{tc('cancel')}</button>
                <button type="submit" disabled={saving} className="flex-1 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154066] disabled:opacity-50">
                  {saving ? tc('saving') : tc('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Void Confirmation Dialog with Reason Input */}
      {confirmVoid && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md">
            <div className="p-6">
              <h3 className="text-lg font-semibold text-gray-900 mb-2">{t('voidConfirmTitle')}</h3>
              <p className="text-sm text-gray-600 mb-1">{t('voidConfirmMessage')}</p>
              <p className="text-xs text-gray-500 mb-4">{t('voidModalNote')}</p>
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('voidReasonFieldLabel')}</label>
                <textarea
                  required
                  value={voidReason}
                  onChange={e => setVoidReason(e.target.value)}
                  rows={2}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#E74C3C]/30 focus:border-[#E74C3C]"
                  placeholder={t('voidReasonPlaceholder')}
                />
              </div>
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('voidPasswordFieldLabel')}</label>
                <PasswordInput
                  required
                  value={voidPassword}
                  onChange={setVoidPassword}
                  inputClassName="w-full border border-gray-300 rounded-lg px-3 py-2 pr-11 text-sm focus:outline-none focus:ring-2 focus:ring-[#E74C3C]/30 focus:border-[#E74C3C]"
                />
              </div>
              <div className="flex gap-3">
                <button
                  onClick={() => { setConfirmVoid(null); setVoidReason(''); setVoidPassword(''); }}
                  className="flex-1 py-2 border border-gray-300 rounded-lg text-sm"
                >
                  {tc('cancel')}
                </button>
                <button
                  onClick={() => confirmVoid && handleVoid(confirmVoid)}
                  disabled={!voidReason.trim() || !voidPassword.trim()}
                  className="flex-1 py-2 bg-red-600 text-white rounded-lg text-sm font-medium disabled:opacity-50 hover:bg-red-700"
                >
                  {t('voidConfirmButton')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Fee Receipt — Print View (Blueprint Supplement v1.1 §2.8) */}
      {printFee && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-sm">
            <div className="p-6" id="fee-receipt-print">
              <div className="print-header text-center mb-4">
                <h2 className="font-bold text-lg">{tc('appName')}</h2>
                <p className="text-xs text-gray-500">{t('receiptTitle')}</p>
              </div>
              <div className="text-sm space-y-1.5 border-t border-b border-gray-200 py-3">
                <div className="flex justify-between"><span className="text-gray-500">{t('receiptNumber')}</span><span className="font-mono font-medium">{printFee.receiptNumber}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">{t('columnStudent')}</span><span className="font-medium">{printFee.studentName}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">{t('receiptClass')}</span><span>{printFee.studentClass}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">{t('columnMonthYear')}</span><span>{printFee.feeMonth} {printFee.feeYear}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">{t('paymentDate')}</span><span>{printFee.paymentDate}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">{t('receiptMethod')}</span><span className="uppercase">{printFee.paymentMethod}</span></div>
              </div>
              <div className="flex justify-between mt-3">
                <span className="text-gray-500">{t('receiptTotalDue')}</span><span>৳{(printFee.dueAmount || 0).toLocaleString()}</span>
              </div>
              <div className="flex justify-between mt-1">
                <span className="font-semibold">{t('paidAmount')}</span>
                <span className="font-bold text-lg text-[#1B4F72]">৳{(printFee.paidAmount || 0).toLocaleString()}</span>
              </div>
              <p className="text-xs text-gray-400 mt-4 text-center">{t('receiptThanks')}</p>
            </div>
            <div className="flex gap-3 p-4 border-t border-gray-100 no-print">
              <button onClick={() => window.print()} className="flex-1 bg-[#1B4F72] text-white py-2 rounded-lg text-sm font-medium">{t('printButton')}</button>
              <button onClick={() => setPrintFee(null)} className="flex-1 border border-gray-300 py-2 rounded-lg text-sm">{tc('close')}</button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
