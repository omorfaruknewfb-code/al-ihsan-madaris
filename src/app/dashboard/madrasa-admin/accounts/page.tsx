'use client';

import { useState, useEffect, useCallback, Suspense } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  collection, getDocs, getDoc, addDoc, doc, updateDoc, query, where, orderBy, limit, startAfter, serverTimestamp,
  runTransaction,
  type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { logAuditEvent } from '@/lib/auditLog';
import { useTranslations } from 'next-intl';
import { getMultipleAggregateSums } from '@/lib/stats';
import { COLLECTIONS } from '@/constants/collections';
import { Plus, TrendingUp, TrendingDown, DollarSign, Ban, RotateCcw, ChevronLeft, ChevronRight, Calculator, Pencil, Lock } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { PasswordInput } from '@/components/ui/PasswordInput';

// Blueprint R04 — Server-side Pagination, সর্বোচ্চ ৫০টি Record per page
const PAGE_SIZE = 50;

interface Transaction {
  id?: string;
  type: 'income' | 'expense';
  amount: number;
  category: string;
  description: string;
  date: string;
  paymentMethod: string;
  voucherNumber?: string;
  madrasahId: string;
  status: string;
  createdAt: unknown;
  // Void/Reversal fields (Blueprint v1.0 R08 / M12 — HARD CONSTRAINT)
  entryKind?: 'normal' | 'reversal';
  originalEntryId?: string; // reversal entry-তে বাধ্যতামূলক — মূল entry-র সাথে link
  isVoided?: boolean;       // মূল entry-তে flag — Delete নয়, Voided চিহ্নিত
  voidReason?: string;
  voidedBy?: string;
  voidedByRole?: string;
  voidedAt?: unknown;
}

// বাগ ফিক্স — Blueprint M14/§৮.২ HARD CONSTRAINT: Donation Income শুধু T30 (donors)
// collection-এ যাবে, এখানে (T27 accounts_income) কখনো নয়। তাই "অনুদান"/"সরকারি অনুদান"
// General Accounts-এর income category তালিকা থেকে সরানো হলো — এই ধরনের আয় এখন থেকে
// শুধু "অনুদান তহবিল (Donation Fund)" পেজ থেকে যোগ করতে হবে।
const INCOME_CATEGORIES = ['ভর্তি ফি', 'মাসিক বেতন', 'পরীক্ষা ফি', 'অন্যান্য আয়'];
const EXPENSE_CATEGORIES = ['বেতন', 'বিদ্যুৎ বিল', 'পানি বিল', 'মেরামত', 'আসবাবপত্র', 'শিক্ষা উপকরণ', 'বাজার', 'পরিষ্কার', 'অন্যান্য ব্যয়'];

// প্রতিটি category-র canonical stored value বাংলা (formData.category === 'বাজার' লজিক ও বিদ্যমান
// Firestore data-র সাথে সামঞ্জস্য রক্ষায়); display label ভাষা অনুযায়ী নিচের function দিয়ে resolve হয়।
const INCOME_CATEGORY_KEYS: Record<string, string> = {
  'ভর্তি ফি': 'admissionFee', 'মাসিক বেতন': 'monthlyFee', 'পরীক্ষা ফি': 'examFee', 'অন্যান্য আয়': 'other',
};
const EXPENSE_CATEGORY_KEYS: Record<string, string> = {
  'বেতন': 'salary', 'বিদ্যুৎ বিল': 'electricity', 'পানি বিল': 'water', 'মেরামত': 'repair',
  'আসবাবপত্র': 'furniture', 'শিক্ষা উপকরণ': 'educationMaterials', 'বাজার': 'bazaar',
  'পরিষ্কার': 'cleaning', 'অন্যান্য ব্যয়': 'other',
};

function getIncomeCategoryLabel(t: (k: string) => string, bnCategory: string): string {
  const key = INCOME_CATEGORY_KEYS[bnCategory];
  return key ? t(`incomeCategories.${key}`) : bnCategory;
}
function getExpenseCategoryLabel(t: (k: string) => string, bnCategory: string): string {
  const key = EXPENSE_CATEGORY_KEYS[bnCategory];
  return key ? t(`expenseCategories.${key}`) : bnCategory;
}
function getCategoryLabel(t: (k: string) => string, type: 'income' | 'expense', bnCategory: string): string {
  return type === 'income' ? getIncomeCategoryLabel(t, bnCategory) : getExpenseCategoryLabel(t, bnCategory);
}

function AccountsPageInner() {
  const { user, userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { showToast } = useToast();
  const t = useTranslations('accounts');
  const tc = useTranslations('common');
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [fetching, setFetching] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(true);
  // 'all' — সাম্প্রতিক ১০০টি (আয়+ব্যয় merged, pagination নেই — দুটি ভিন্ন Collection
  // একসাথে cursor-paginate করা সম্ভব নয়)। নির্দিষ্ট 'income'/'expense' বেছে নিলে
  // সেই Collection-এর উপর সম্পূর্ণ cursor-based pagination কাজ করবে (R04)।
  // Dashboard-এর Quick Entry shortcut থেকে ?type=income/expense দিয়ে সরাসরি
  // ট্যাব pre-select করা যায় (AccountantDashboard.tsx দেখুন)।
  const initialType = searchParams.get('type');
  const [filterType, setFilterType] = useState<'all' | 'income' | 'expense'>(
    initialType === 'income' || initialType === 'expense' ? initialType : 'all'
  );
  const [formData, setFormData] = useState({
    type: 'income' as 'income' | 'expense',
    amount: '',
    category: '',
    description: '',
    date: new Date().toISOString().split('T')[0],
    paymentMethod: 'cash',
  });
  // M12 — General বাজার Entry-এ sub-category, T06 settings.generalBazaarCategories থেকে
  // (Batch 3+ audit: এই field আগে define করা থাকলেও কোথাও পড়া/ব্যবহার হতো না)
  const [bazaarSubCategory, setBazaarSubCategory] = useState('');
  const [generalBazaarCategories, setGeneralBazaarCategories] = useState<string[]>([]);

  // Void/Reversal (Blueprint v1.0 R08, M12 — HARD CONSTRAINT: Delete নিষিদ্ধ, Counter-entry বাধ্যতামূলক)
  const canVoid = hasRole('madrasa_admin') || hasRole('principal'); // Accountant Void করতে পারবেন না
  const [voidTarget, setVoidTarget] = useState<Transaction | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidPassword, setVoidPassword] = useState('');
  const [voiding, setVoiding] = useState(true);

  // Edit Entry (Blueprint v1.0 M11 — Cash Closing-এর পরে Edit-এ কারণ+Approver বাধ্যতামূলক)
  // firestore.rules-এ accounts_income/expense-এর update শুধু Admin/Principal-এর জন্য — Void-এর মতো একই role
  const canEdit = canVoid;
  const [editTarget, setEditTarget] = useState<Transaction | null>(null);
  const [editForm, setEditForm] = useState({ amount: '', category: '', description: '', date: '', paymentMethod: 'cash' });
  const [originalDate, setOriginalDate] = useState('');
  const [checkedFor, setCheckedFor] = useState(''); // সর্বশেষ resolved check-এর key
  const [closingGuard, setClosingGuard] = useState(false); // originalDate বা নতুন date-এ active closing থাকলে true
  const [editReason, setEditReason] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [savingEdit, setSavingEdit] = useState(true);

  // Pagination — Blueprint R04 (শুধু filterType='income'/'expense' নির্দিষ্ট থাকলে সক্রিয়)
  const [pageCursors, setPageCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);

  // মোট আয়/ব্যয়/ব্যালেন্স ও প্রতিটির Document সংখ্যা — Server-side Aggregation Query
  // (sum + count) — pagination-এর দ্বারা প্রভাবিত হয় না, সবসময় সম্পূর্ণ Collection-এর
  // উপর সঠিক টোটাল দেয় (R04)
  const [aggTotals, setAggTotals] = useState({ totalIncome: 0, totalExpense: 0, incomeCount: 0, expenseCount: 0 });

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin') && !hasRole('principal') && !hasRole('accountant')) {
      router.push('/dashboard');
    }
  }, [loading, hasRole, router]);

  // M12 — General বাজার sub-category তালিকা (T06 settings.generalBazaarCategories)
  useEffect(() => {
    const mid = userData?.madrasahId;
    if (!mid) return;
    (async () => {
      try {
        const snap = await getDoc(doc(db, 'settings', mid));
        if (snap.exists()) setGeneralBazaarCategories(snap.data().generalBazaarCategories || []);
      } catch (e) { console.error(e); }
    })();
  }, [userData?.madrasahId]);

  // সম্পূর্ণ Collection-এর উপর aggregate sum — pagination পরিবর্তন হলেও পরিবর্তন হয় না
  useEffect(() => {
    const mid = userData?.madrasahId;
    if (!mid) return;
    (async () => {
      try {
        const [inc, exp] = await getMultipleAggregateSums(db, [
          { collectionName: 'accounts_income', madrasahId: mid, sumField: 'amount' },
          { collectionName: 'accounts_expense', madrasahId: mid, sumField: 'amount' },
        ]);
        setAggTotals({ totalIncome: inc.total, totalExpense: exp.total, incomeCount: inc.docCount, expenseCount: exp.docCount });
      } catch (e) { console.error('Aggregate fetch failed', e); }
    })();
  }, [userData?.madrasahId, pageIndex, filterType]);

  const fetchData = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = pageCursors, type: 'all' | 'income' | 'expense' = filterType) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;

      if (type === 'all') {
        // সাম্প্রতিক প্রিভিউ — pagination নেই, সর্বোচ্চ ১০০টি (৫০+৫০) merged ও sorted
        const [incSnap, expSnap] = await Promise.all([
          getDocs(query(collection(db, 'accounts_income'), where('madrasahId', '==', mid), where('status', '==', 'active'), orderBy('date', 'desc'), limit(PAGE_SIZE))),
          getDocs(query(collection(db, 'accounts_expense'), where('madrasahId', '==', mid), where('status', '==', 'active'), orderBy('date', 'desc'), limit(PAGE_SIZE))),
        ]);
        const inc = incSnap.docs.map(d => ({ id: d.id, type: 'income' as const, ...d.data() }));
        const exp = expSnap.docs.map(d => ({ id: d.id, type: 'expense' as const, ...d.data() }));
        const all = [...inc, ...exp].sort((a, b) => ((b as Record<string, string>).date || '').localeCompare(((a as Record<string, string>).date || '')));
        setTransactions(all as Transaction[]);
        setHasNextPage(false);
        setPageIndex(0);
      } else {
        const collectionName = type === 'income' ? 'accounts_income' : 'accounts_expense';
        const cursor = cursors[targetPageIndex] || null;
        const baseQuery = [
          collection(db, collectionName),
          where('madrasahId', '==', mid),
          where('status', '==', 'active'),
          orderBy('date', 'desc'),
        ] as const;
        const q = cursor ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE)) : query(...baseQuery, limit(PAGE_SIZE));
        const snap = await getDocs(q);
        setTransactions(snap.docs.map(d => ({ id: d.id, type, ...d.data() })) as Transaction[]);
        setHasNextPage(snap.docs.length === PAGE_SIZE);
        const lastDoc = snap.docs[snap.docs.length - 1] || null;
        setPageCursors(prev => {
          const next = [...prev];
          next[targetPageIndex + 1] = lastDoc;
          return next;
        });
        setPageIndex(targetPageIndex);
      }
    } finally { setFetching(false); }
  }, [userData?.madrasahId, filterType, pageCursors]);

  useEffect(() => {
    if (userData?.madrasahId) fetchData(0, [null], filterType).catch(e => { console.error(e); showToast('error', t('loadFailed')); });
  }, [userData?.madrasahId, filterType]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToNextPage = () => hasNextPage && fetchData(pageIndex + 1, pageCursors, filterType).catch(e => { console.error(e); showToast('error', t('loadFailed')); });
  const goToPrevPage = () => pageIndex > 0 && fetchData(pageIndex - 1, pageCursors, filterType).catch(e => { console.error(e); showToast('error', t('loadFailed')); });
  const changeFilter = (ft: 'all' | 'income' | 'expense') => {
    setFilterType(ft);
    setPageCursors([null]);
    setPageIndex(0);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.madrasahId) return;
    try {
      const collectionName = formData.type === 'income' ? 'accounts_income' : 'accounts_expense';
      const voucherNumber = `VCH-${Date.now().toString().slice(-8)}`;
      const isGeneralBazaar = formData.type === 'expense' && formData.category === 'বাজার';
      await addDoc(collection(db, collectionName), {
        ...formData,
        amount: parseFloat(formData.amount) || 0,
        voucherNumber,
        madrasahId: userData.madrasahId,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: userData.id,
        updatedBy: userData.id,
        // Blueprint M12: General বাজার Entry-এ expenseCategory:'bazaar' + sub-category T06 থেকে
        ...(isGeneralBazaar ? { expenseCategory: 'bazaar', bazaarSubCategory: bazaarSubCategory || null } : {}),
      });
      showToast('success', `${formData.type === 'income' ? t('income') : t('expense')} ${t('entrySaved')} (${t('voucher')}: ${voucherNumber})`);
      setShowForm(false);
      setFormData(prev => ({ ...prev, amount: '', description: '', category: '' }));
      setBazaarSubCategory('');
      fetchData();
    } catch { showToast('error', t('saveFailed')); }
    finally { setSaving(false); }
  };

  // Void/Reversal — ভুল Entry Delete নয়, লাল Counter-entry তৈরি হবে (originalEntryId সহ)
  // Financial Data Security (v1.1 §4.7): Void/Reversal-এ approver-এর password re-confirm বাধ্যতামূলক
  const handleVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget?.id || !userData?.madrasahId || !user?.email) return;
    if (!voidReason.trim()) { showToast('error', t('voidReason')); return; }
    try {
      // Password re-confirm — Firebase reauthentication
      const credential = EmailAuthProvider.credential(user.email, voidPassword);
      await reauthenticateWithCredential(user, credential);

      const collectionName = voidTarget.type === 'income' ? 'accounts_income' : 'accounts_expense';
      const reversalVoucher = `REV-${Date.now().toString().slice(-8)}`;
      const originalRef = doc(db, collectionName, voidTarget.id);
      const reversalRef = doc(collection(db, collectionName)); // client-side ID আগে থেকে generate — transaction-এ addDoc চলে না

      // Atomic: reversal entry তৈরি + মূল entry-তে isVoided flag — দুটোই সফল বা দুটোই বাতিল
      // Transaction-এর ভেতরে read দিয়ে guard করা হয়েছে — একই entry দুইবার void হওয়া (race condition) রোধে
      await runTransaction(db, async (tx) => {
        const originalSnap = await tx.get(originalRef);
        if (!originalSnap.exists()) {
          throw new Error('original-not-found');
        }
        if (originalSnap.data()?.isVoided) {
          throw new Error('already-voided');
        }

        // ১. লাল Counter-entry তৈরি — originalEntryId বাধ্যতামূলক (ঋণাত্মক amount)
        tx.set(reversalRef, {
          type: voidTarget.type,
          entryKind: 'reversal',
          originalEntryId: voidTarget.id,
          amount: -Math.abs(voidTarget.amount || 0),
          category: voidTarget.category,
          description: `বাতিল/রিভার্সাল — মূল কারণ: ${voidReason.trim()}`,
          date: new Date().toISOString().split('T')[0],
          paymentMethod: voidTarget.paymentMethod,
          voucherNumber: reversalVoucher,
          madrasahId: userData.madrasahId,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdBy: userData.id,
          updatedBy: userData.id,
        });

        // ২. মূল entry-তে isVoided flag — Delete নয়, শুধু চিহ্নিত করা
        tx.update(originalRef, {
          isVoided: true,
          voidReason: voidReason.trim(),
          voidedBy: userData.id,
          voidedByRole: userData.role,
          voidedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          updatedBy: userData.id,
        });
      });

      // ৩. Audit Log — T38 (কখনো Delete করা যাবে না)
      await logAuditEvent({
        madrasahId: userData.madrasahId,
        action: 'transaction_voided',
        severity: 'warning',
        performedBy: userData.id,
        targetCollection: collectionName,
        targetId: voidTarget.id,
        details: {
          reason: voidReason.trim(),
          amount: voidTarget.amount,
          reversalVoucher,
          approvedByRole: userData.role,
        },
      });

      showToast('success', `এন্ট্রি বাতিল হয়েছে — রিভার্সাল ভাউচার: ${reversalVoucher}`);
      setVoidTarget(null);
      setVoidReason('');
      setVoidPassword('');
      fetchData();
    } catch (err) {
      const code = (err as { code?: string })?.code;
      const msg = (err as { message?: string })?.message;
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        showToast('error', t('errorWrongPassword'));
      } else if (msg === 'already-voided') {
        showToast('error', t('errorAlreadyVoided'));
        setVoidTarget(null);
        fetchData();
      } else if (msg === 'original-not-found') {
        showToast('error', t('errorOriginalNotFound'));
        setVoidTarget(null);
        fetchData();
      } else {
        showToast('error', t('errorVoidFailed'));
      }
    } finally {
      setVoiding(false);
    }
  };

  // একটি নির্দিষ্ট তারিখে active cash closing (T29) আছে কিনা check — থাকলে Edit-এ guard লাগবে
  const checkClosingForDate = useCallback(async (date: string): Promise<boolean> => {
    if (!userData?.madrasahId || !date) return false;
    const snap = await getDocs(query(
      collection(db, COLLECTIONS.CASH_CLOSINGS),
      where('madrasahId', '==', userData.madrasahId),
      where('status', '==', 'active'),
      where('date', '==', date),
      limit(1)
    ));
    return !snap.empty;
  }, [userData?.madrasahId]);

  // checkingClosing derive করা হয় checkKey vs checkedFor তুলনা করে —
  // effect-এর সিঙ্ক্রোনাস অংশে সরাসরি setState এড়াতে (react-hooks/set-state-in-effect)
  const checkKey = editTarget ? `${editTarget.id}:${editForm.date}` : '';
  const checkingClosing = !!checkKey && checkKey !== checkedFor;

  const openEdit = (tx: Transaction) => {
    setEditTarget(tx);
    setEditForm({
      amount: String(tx.amount ?? ''),
      category: tx.category || '',
      description: tx.description || '',
      date: tx.date || '',
      paymentMethod: tx.paymentMethod || 'cash',
    });
    setOriginalDate(tx.date || '');
    setEditReason('');
    setEditPassword('');
    setClosingGuard(false);
    // Closing check নিচের effect-এ checkKey বদলানোর মাধ্যমে স্বয়ংক্রিয়ভাবে হবে
  };

  // editTarget খোলা হলে বা edit form-এ তারিখ বদলালে closing check (মূল তারিখের সাথে OR)
  const runClosingCheck = useCallback(async () => {
    if (!editTarget || !editForm.date) return;
    const key = `${editTarget.id}:${editForm.date}`;
    try {
      if (editForm.date === originalDate) {
        setClosingGuard(await checkClosingForDate(editForm.date));
      } else {
        const [newDateClosed, origClosed] = await Promise.all([
          checkClosingForDate(editForm.date),
          checkClosingForDate(originalDate),
        ]);
        setClosingGuard(newDateClosed || origClosed);
      }
    } finally {
      setCheckedFor(key);
    }
  }, [editTarget, editForm.date, originalDate, checkClosingForDate]);

  useEffect(() => {
    runClosingCheck().catch(e => console.error(e));
  }, [runClosingCheck]);

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget?.id || !userData?.madrasahId) return;
    if (closingGuard && !editReason.trim()) { showToast('error', t('editReasonLabel')); return; }
    if (closingGuard && (!user?.email || !editPassword)) { showToast('error', t('editPasswordConfirm')); return; }

    try {
      if (closingGuard && user?.email) {
        const credential = EmailAuthProvider.credential(user.email, editPassword);
        await reauthenticateWithCredential(user, credential);
      }

      const collectionName = editTarget.type === 'income' ? 'accounts_income' : 'accounts_expense';
      const newAmount = parseFloat(editForm.amount) || 0;
      const updatePayload: Record<string, unknown> = {
        amount: newAmount,
        category: editForm.category,
        description: editForm.description,
        date: editForm.date,
        paymentMethod: editForm.paymentMethod,
        updatedAt: serverTimestamp(),
        updatedBy: userData.id,
      };
      if (closingGuard) {
        updatePayload.lastEditReason = editReason.trim();
        updatePayload.lastEditApprovedBy = userData.id;
        updatePayload.lastEditApprovedByRole = userData.role;
        updatePayload.lastEditAt = serverTimestamp();
      }

      await updateDoc(doc(db, collectionName, editTarget.id), updatePayload);

      await logAuditEvent({
        madrasahId: userData.madrasahId,
        action: closingGuard ? 'entry_edited_after_closing' : 'entry_edited',
        severity: closingGuard ? 'warning' : 'info',
        performedBy: userData.id,
        targetCollection: collectionName,
        targetId: editTarget.id,
        details: {
          before: { amount: editTarget.amount, category: editTarget.category, description: editTarget.description, date: editTarget.date, paymentMethod: editTarget.paymentMethod },
          after: { amount: newAmount, category: editForm.category, description: editForm.description, date: editForm.date, paymentMethod: editForm.paymentMethod },
          reason: closingGuard ? editReason.trim() : null,
          approvedByRole: closingGuard ? userData.role : null,
        },
      });

      showToast('success', t('editSaved'));
      setEditTarget(null);
      setEditReason('');
      setEditPassword('');
      fetchData();
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        showToast('error', t('errorWrongPassword'));
      } else {
        showToast('error', t('editFailed'));
      }
    } finally {
      setSavingEdit(false);
    }
  };

  const balance = aggTotals.totalIncome - aggTotals.totalExpense;
  const filtered = transactions; // ইতিমধ্যে filterType অনুযায়ী query-তে filter হয়েছে (all-এর ক্ষেত্রে merged preview)

  if (loading || fetching) return <DashboardLayout><div className="space-y-4">{[...Array(5)].map((_, i) => <div key={i} className="h-14 skeleton rounded-xl" />)}</div></DashboardLayout>;

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div><h1 className="text-2xl font-bold text-gray-900">{t('title')}</h1><p className="text-sm text-gray-500 mt-1">{t('subtitle')}</p></div>
          <div className="flex items-center gap-2">
            <button onClick={() => router.push('/dashboard/madrasa-admin/accounts/cash-closing')} className="flex items-center gap-2 border border-gray-300 px-4 py-2 rounded-lg text-sm text-gray-700 hover:bg-gray-50">
              <Calculator size={16} /> {t('cashClosing')}
            </button>
            <button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-[#1B4F72] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#154066]">
              <Plus size={16} /> {t('addEntryBtn')}
            </button>
          </div>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-green-100 rounded-lg flex items-center justify-center"><TrendingUp size={20} className="text-green-600" /></div>
              <div><p className="text-xs text-gray-500">{t('totalIncome')}</p><p className="text-xl font-bold text-green-700">৳{aggTotals.totalIncome.toLocaleString()}</p></div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-red-100 rounded-lg flex items-center justify-center"><TrendingDown size={20} className="text-red-600" /></div>
              <div><p className="text-xs text-gray-500">{t('totalExpense')}</p><p className="text-xl font-bold text-red-700">৳{aggTotals.totalExpense.toLocaleString()}</p></div>
            </div>
          </div>
          <div className={`bg-white rounded-xl p-4 shadow-sm border ${balance >= 0 ? 'border-green-200' : 'border-red-200'}`}>
            <div className="flex items-center gap-3">
              <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${balance >= 0 ? 'bg-blue-100' : 'bg-red-100'}`}><DollarSign size={20} className={balance >= 0 ? 'text-blue-600' : 'text-red-600'} /></div>
              <div><p className="text-xs text-gray-500">{t('balance')}</p><p className={`text-xl font-bold ${balance >= 0 ? 'text-blue-700' : 'text-red-700'}`}>৳{Math.abs(balance).toLocaleString()}</p></div>
            </div>
          </div>
        </div>

        {/* Filter */}
        <div className="flex items-center gap-2 flex-wrap">
          {(['all', 'income', 'expense'] as const).map(f => (
            <button key={f} onClick={() => changeFilter(f)} className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${filterType === f ? 'bg-[#1B4F72] text-white' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-50'}`}>
              {f === 'all' ? t('allRecent') : f === 'income' ? t('income') : t('expense')}
            </button>
          ))}
          {filterType === 'all' && (
            <span className="text-xs text-gray-400">{t('recentPreviewNote')}</span>
          )}
        </div>

        {/* Table */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-100">
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-gray-50">{tc('date')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700">{tc('description')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('category')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('voucher')}</th>
                  <th className="text-center px-4 py-3 font-semibold text-gray-700">{t('entryType')}</th>
                  <th className="text-right px-4 py-3 font-semibold text-gray-700">{tc('amount')}</th>
                  {canVoid && <th className="text-center px-4 py-3 font-semibold text-gray-700">{tc('actions')}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {filtered.length === 0 ? (
                  <tr><td colSpan={7}><EmptyState icon={DollarSign} title={t('noRecords')} compact /></td></tr>
                ) : filtered.map(tx => (
                  <tr key={tx.id} className={`hover:bg-gray-50 group ${tx.isVoided ? 'opacity-60' : ''}`}>
                    <td className="px-4 py-3 text-gray-600 text-xs sticky left-0 z-10 bg-white group-hover:bg-gray-50">{tx.date}</td>
                    <td className="px-4 py-3 font-medium text-gray-900">
                      {tx.description || '—'}
                      {tx.entryKind === 'reversal' && (
                        <span className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-orange-100 text-orange-700"><RotateCcw size={10} /> {t('reversalBadge')}</span>
                      )}
                      {tx.isVoided && (
                        <span className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-gray-200 text-gray-600"><Ban size={10} /> {t('voidedBadge')}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-gray-600 hidden sm:table-cell">{getCategoryLabel(t, tx.type, tx.category)}</td>
                    <td className="px-4 py-3 text-gray-400 text-xs hidden md:table-cell">{(tx as Transaction & { voucherNumber?: string }).voucherNumber || '—'}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${tx.type === 'income' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                        {tx.type === 'income' ? t('income') : t('expense')}
                      </span>
                    </td>
                    <td className={`px-4 py-3 text-right font-semibold ${(tx.amount || 0) < 0 ? 'text-orange-600' : tx.type === 'income' ? 'text-green-700' : 'text-red-700'}`}>
                      {(tx.amount || 0) < 0 ? '' : tx.type === 'income' ? '+' : '-'}৳{Math.abs(tx.amount || 0).toLocaleString()}
                    </td>
                    {canVoid && (
                      <td className="px-4 py-3 text-center">
                        {!tx.isVoided && tx.entryKind !== 'reversal' && (
                          <div className="flex items-center justify-center gap-3">
                            {canEdit && (
                              <button onClick={() => openEdit(tx)} className="text-xs text-[#1B4F72] hover:text-[#154066] font-medium inline-flex items-center gap-1">
                                <Pencil size={12} /> {tc('edit')}
                              </button>
                            )}
                            <button onClick={() => setVoidTarget(tx)} className="text-xs text-red-600 hover:text-red-800 font-medium inline-flex items-center gap-1">
                              <Ban size={12} /> {t('voidBtn')}
                            </button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filterType !== 'all' && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 text-sm">
              <span className="text-gray-500">
                {t('page')} {pageIndex + 1} — {transactions.length}{t('showing')} ({t('of')} {filterType === 'income' ? aggTotals.incomeCount : aggTotals.expenseCount})
              </span>
              <div className="flex items-center gap-2">
                <button onClick={goToPrevPage} disabled={pageIndex === 0 || fetching} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                  <ChevronLeft size={14} /> {tc('previous')}
                </button>
                <button onClick={goToNextPage} disabled={!hasNextPage || fetching} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                  {tc('next')} <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Add Entry Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowForm(false)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-md">
            <div className="p-5 border-b border-gray-100"><h2 className="text-lg font-semibold text-gray-900">{t('newEntryModalTitle')}</h2></div>
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div className="flex gap-2">
                {(['income', 'expense'] as const).map(entryType => (
                  <button key={entryType} type="button" onClick={() => setFormData(p => ({ ...p, type: entryType, category: '' }))}
                    className={`flex-1 py-2 rounded-lg text-sm font-medium border transition-colors ${formData.type === entryType ? (entryType === 'income' ? 'bg-green-600 text-white border-green-600' : 'bg-red-600 text-white border-red-600') : 'bg-white text-gray-600 border-gray-300'}`}>
                    {entryType === 'income' ? t('income') : t('expense')}
                  </button>
                ))}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('categoryFieldLabel')}</label>
                <select required value={formData.category} onChange={e => { setFormData(p => ({ ...p, category: e.target.value })); setBazaarSubCategory(''); }} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                  <option value="">{t('selectCategoryPlaceholder')}</option>
                  {(formData.type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES).map(c => <option key={c} value={c}>{getCategoryLabel(t, formData.type, c)}</option>)}
                </select>
              </div>
              {formData.type === 'expense' && formData.category === 'বাজার' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('bazaarSubCategoryLabel')}</label>
                  {generalBazaarCategories.length === 0 ? (
                    <p className="text-xs text-amber-600">
                      {t('noBazaarCategoriesNote')}
                    </p>
                  ) : (
                    <select value={bazaarSubCategory} onChange={e => setBazaarSubCategory(e.target.value)} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                      <option value="">{t('selectBazaarSubCategoryPlaceholder')}</option>
                      {generalBazaarCategories.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  )}
                </div>
              )}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{tc('description')}</label>
                <input value={formData.description} onChange={e => setFormData(p => ({ ...p, description: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" placeholder={t('descriptionPlaceholder')} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('amountTakaRequired')}</label>
                  <input type="number" required min="0" value={formData.amount} onChange={e => setFormData(p => ({ ...p, amount: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{tc('date')}</label>
                  <input type="date" value={formData.date} onChange={e => setFormData(p => ({ ...p, date: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('paymentMethod')}</label>
                <select value={formData.paymentMethod} onChange={e => setFormData(p => ({ ...p, paymentMethod: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                  <option value="cash">{t('methods.cash')}</option>
                  <option value="bkash">{t('methods.bkash')}</option>
                  <option value="nagad">{t('methods.nagad')}</option>
                  <option value="bank">{t('methods.bank')}</option>
                </select>
              </div>
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setShowForm(false)} className="flex-1 py-2 border border-gray-300 rounded-lg text-sm">{tc('cancel')}</button>
                <button type="submit" disabled={saving} className="flex-1 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium disabled:opacity-50">
                  {saving ? tc('saving') : tc('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Entry Modal — Blueprint v1.0 M11 (Cash Closing-এর পরে Edit-এ reason+approver বাধ্যতামূলক) */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => !savingEdit && setEditTarget(null)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-md">
            <div className="p-5 border-b border-gray-100">
              <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2"><Pencil size={18} className="text-[#1B4F72]" /> {t('editEntry')}</h2>
              {checkingClosing ? (
                <p className="text-xs text-gray-400 mt-1">{t('checkingClosing')}</p>
              ) : closingGuard ? (
                <p className="text-xs text-orange-600 mt-1 flex items-center gap-1"><Lock size={12} /> {t('closingGuardNote')}</p>
              ) : null}
            </div>
            <form onSubmit={handleEditSubmit} className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('category')} *</label>
                <select required value={editForm.category} onChange={e => setEditForm(p => ({ ...p, category: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                  <option value="">{t('selectCategoryPlaceholder')}</option>
                  {(editTarget.type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES).map(c => <option key={c} value={c}>{getCategoryLabel(t, editTarget.type, c)}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{tc('description')}</label>
                <input value={editForm.description} onChange={e => setEditForm(p => ({ ...p, description: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('amountTakaRequired')}</label>
                  <input type="number" required min="0" value={editForm.amount} onChange={e => setEditForm(p => ({ ...p, amount: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{tc('date')}</label>
                  <input type="date" value={editForm.date} onChange={e => setEditForm(p => ({ ...p, date: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('paymentMethod')}</label>
                <select value={editForm.paymentMethod} onChange={e => setEditForm(p => ({ ...p, paymentMethod: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                  <option value="cash">{t('methods.cash')}</option>
                  <option value="bkash">{t('methods.bkash')}</option>
                  <option value="nagad">{t('methods.nagad')}</option>
                  <option value="bank">{t('methods.bank')}</option>
                </select>
              </div>

              {closingGuard && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('editReasonLabel')}</label>
                    <textarea required value={editReason} onChange={e => setEditReason(e.target.value)} rows={2} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F39C12]/30 focus:border-[#F39C12]" placeholder={t('editReasonPlaceholder')} />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('editPasswordConfirm')}</label>
                    <PasswordInput required value={editPassword} onChange={setEditPassword} inputClassName="w-full border border-gray-300 rounded-lg px-3 py-2 pr-11 text-sm focus:outline-none focus:ring-2 focus:ring-[#F39C12]/30 focus:border-[#F39C12]" />
                  </div>
                </>
              )}

              <div className="flex gap-3 pt-2">
                <button type="button" disabled={savingEdit} onClick={() => setEditTarget(null)} className="flex-1 py-2 border border-gray-300 rounded-lg text-sm">{tc('cancel')}</button>
                <button type="submit" disabled={savingEdit || checkingClosing} className="flex-1 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium disabled:opacity-50">
                  {savingEdit ? tc('saving') : tc('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Void/Reversal Modal — Blueprint v1.0 R08 / v1.1 §4.7 */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => !voiding && setVoidTarget(null)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-md">
            <div className="p-5 border-b border-gray-100">
              <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2"><Ban size={18} className="text-red-600" /> {t('voidModalTitle')}</h2>
              <p className="text-xs text-gray-500 mt-1">{t('voidModalNote')}</p>
            </div>
            <form onSubmit={handleVoid} className="p-5 space-y-4">
              <div className="bg-gray-50 rounded-lg p-3 text-sm">
                <p className="text-gray-700"><span className="font-medium">{voidTarget.description || getCategoryLabel(t, voidTarget.type, voidTarget.category)}</span></p>
                <p className={`font-semibold ${voidTarget.type === 'income' ? 'text-green-700' : 'text-red-700'}`}>৳{(voidTarget.amount || 0).toLocaleString()}</p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('voidReasonFieldLabel')}</label>
                <textarea required value={voidReason} onChange={e => setVoidReason(e.target.value)} rows={2} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#E74C3C]/30 focus:border-[#E74C3C]" placeholder={t('voidReasonPlaceholder')} />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('voidPasswordFieldLabel')}</label>
                <PasswordInput required value={voidPassword} onChange={setVoidPassword} inputClassName="w-full border border-gray-300 rounded-lg px-3 py-2 pr-11 text-sm focus:outline-none focus:ring-2 focus:ring-[#E74C3C]/30 focus:border-[#E74C3C]" />
              </div>
              <div className="flex gap-3 pt-2">
                <button type="button" disabled={voiding} onClick={() => setVoidTarget(null)} className="flex-1 py-2 border border-gray-300 rounded-lg text-sm">{tc('cancel')}</button>
                <button type="submit" disabled={voiding} className="flex-1 py-2 bg-red-600 text-white rounded-lg text-sm font-medium disabled:opacity-50">
                  {voiding ? t('voidProcessing') : t('voidConfirmBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}

// useSearchParams() ব্যবহার করলে Next.js App Router-এ Suspense boundary বাধ্যতামূলক
// (নইলে পুরো route static rendering থেকে বাদ পড়ে build warning দেয়)
export default function AccountsPage() {
  return (
    <Suspense fallback={null}>
      <AccountsPageInner />
    </Suspense>
  );
}
