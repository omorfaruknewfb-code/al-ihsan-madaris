'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, addDoc, doc, updateDoc, runTransaction, writeBatch,
  query, where, serverTimestamp, orderBy, limit, startAfter,
  type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import { getAggregateSum, getAggregateCount } from '@/lib/stats';
import {
  Library, Plus, Search, BookOpen, RotateCcw,
  AlertTriangle, CheckCircle, Clock, Edit2, Trash2, ChevronLeft, ChevronRight, Wallet
} from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';

// ============================================================
// M18 — লাইব্রেরি ব্যবস্থাপনা
// Blueprint v1.0 §M18, T35 (Book Catalog), T36 (Issue/Return)
// Fine = Overdue দিন × M03-এ নির্ধারিত হার
// Issue/Return: Library Manager অথবা Accountant
//
// Blueprint R04 — Server-side Pagination (৫০/page) + Aggregation Query:
// "মোট বই" ও "উপলব্ধ কপি"-এর মতো Total আগে পুরো Collection fetch করে reduce()
// দিয়ে ভুলভাবে হতো — Pagination বসানোর পর সেটা ভুল হয়ে যেত (শুধু বর্তমান
// পৃষ্ঠার উপর reduce() চলত)। এখন getAggregateSum/getAggregateCount ব্যবহার
// করে সম্পূর্ণ Collection-এর উপর সরাসরি Server-side sum/count বের করা হয়।
// Catalog / Issue / Overdue — প্রতিটি Tab-এর জন্য আলাদা cursor pagination।
// ============================================================

const PAGE_SIZE = 50;

type TabType = 'catalog' | 'issue' | 'overdue' | 'fines';

interface Book {
  id?: string;
  title: string;
  titleBangla?: string;
  author: string;
  authorBangla?: string;
  subject: string;
  isbn?: string;
  totalCopies: number;
  availableCopies: number;
  publisher?: string;
  publishYear?: string;
  madrasahId: string;
  status: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  createdBy?: string;
  updatedBy?: string;
}

interface IssueRecord {
  id?: string;
  bookId: string;
  bookTitle?: string;
  borrowerId: string;
  borrowerName: string;
  borrowerType: 'student' | 'teacher' | 'staff';
  issueDate: string;
  dueDate: string;
  returnDate?: string;
  fineAmount?: number;
  finePaid?: boolean;
  finePaidAt?: unknown;
  paidBy?: string;
  issueStatus: 'issued' | 'returned' | 'overdue';
  madrasahId: string;
  status: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  createdBy?: string;
  updatedBy?: string;
}

const SUBJECTS = ['কুরআন', 'হাদীস', 'ফিকহ', 'আরবি', 'বাংলা', 'গণিত', 'ইংরেজি', 'বিজ্ঞান', 'ইতিহাস', 'ভূগোল', 'অন্যান্য'];
// canonical stored value বাংলা থাকে (books document-এ subject field); dropdown-এ display-র জন্য
// নিচের function দিয়ে ভাষা-অনুযায়ী label দেখানো হয়
const SUBJECT_KEYS: Record<string, string> = {
  'কুরআন': 'quran', 'হাদীস': 'hadith', 'ফিকহ': 'fiqh', 'আরবি': 'arabic', 'বাংলা': 'bangla',
  'গণিত': 'math', 'ইংরেজি': 'english', 'বিজ্ঞান': 'science', 'ইতিহাস': 'history',
  'ভূগোল': 'geography', 'অন্যান্য': 'other',
};
function getSubjectLabel(t: (k: string) => string, bnSubject: string): string {
  const key = SUBJECT_KEYS[bnSubject];
  return key ? t(`subjects.${key}`) : bnSubject;
}
const DEFAULT_FINE_RATE = 2; // ৳২ per day default

type Cursors = Array<QueryDocumentSnapshot<DocumentData> | null>;

export default function LibraryPage() {
  const t = useTranslations('library');
  const tc = useTranslations('common');
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<TabType>('catalog');
  const [books, setBooks] = useState<Book[]>([]); // catalog tab — বর্তমান page
  const [allBooksForDropdown, setAllBooksForDropdown] = useState<Book[]>([]); // Issue ফর্মের dropdown — সম্পূর্ণ তালিকা
  const [issues, setIssues] = useState<IssueRecord[]>([]); // issue tab — বর্তমান page (issueStatus='issued', overdue হলে locally flag)
  const [overdueIssues, setOverdueIssues] = useState<IssueRecord[]>([]); // overdue tab — বর্তমান page
  const [students, setStudents] = useState<Array<{ id: string; name: string; nameBangla?: string; classId?: string }>>([]);
  const [teachers, setTeachers] = useState<Array<{ id: string; name: string; nameBangla?: string }>>([]);
  const [fineRate, setFineRate] = useState(DEFAULT_FINE_RATE);
  const [fetching, setFetching] = useState(true);
  const [saving, setSaving] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);

  // Book form
  const [showBookForm, setShowBookForm] = useState(false);
  const [editingBook, setEditingBook] = useState<Book | null>(null);
  const [bookForm, setBookForm] = useState({
    title: '', titleBangla: '', author: '', authorBangla: '',
    subject: '', isbn: '', totalCopies: 1, publisher: '', publishYear: '',
  });

  // Issue form
  const [showIssueForm, setShowIssueForm] = useState(false);
  const [issueForm, setIssueForm] = useState({
    bookId: '', borrowerId: '', borrowerName: '',
    borrowerType: 'student' as 'student' | 'teacher' | 'staff',
    issueDate: new Date().toISOString().split('T')[0],
    dueDate: '',
  });

  // Return modal
  const [returningId, setReturningId] = useState<string | null>(null);
  const [returnDate, setReturnDate] = useState(new Date().toISOString().split('T')[0]);
  const [collectFineNow, setCollectFineNow] = useState(true);

  // Server-side Aggregation — সম্পূর্ণ Collection-এর উপর সঠিক টোটাল, pagination-নিরপেক্ষ (R04)
  const [aggTotals, setAggTotals] = useState({ totalBooks: 0, availableBooks: 0, bookTitleCount: 0, activeIssues: 0, overdueIssuesCount: 0 });

  // Pagination — প্রতিটি Tab-এর জন্য আলাদা cursor (R04)
  const [catalogCursors, setCatalogCursors] = useState<Cursors>([null]);
  const [catalogPageIndex, setCatalogPageIndex] = useState(0);
  const [catalogHasNext, setCatalogHasNext] = useState(false);

  const [issueCursors, setIssueCursors] = useState<Cursors>([null]);
  const [issuePageIndex, setIssuePageIndex] = useState(0);
  const [issueHasNext, setIssueHasNext] = useState(false);

  const [overdueCursors, setOverdueCursors] = useState<Cursors>([null]);
  const [overduePageIndex, setOverduePageIndex] = useState(0);
  const [overdueHasNext, setOverdueHasNext] = useState(false);

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin', 'principal', 'library_manager', 'accountant')) {
      router.push('/dashboard');
    }
  }, [loading, hasRole, router]);

  const [staticDataLoaded, setStaticDataLoaded] = useState(false);

  const [aggLoaded, setAggLoaded] = useState(false);

  // সম্পূর্ণ Collection-এর উপর aggregate sum/count — pagination-এর দ্বারা প্রভাবিত হয় না (R04)
  const fetchAggregates = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const today = new Date().toISOString().split('T')[0];
      const [totalCopies, availableCopies, activeCount, overdueCount] = await Promise.all([
        getAggregateSum(db, 'library_books', mid, 'totalCopies'),
        getAggregateSum(db, 'library_books', mid, 'availableCopies'),
        getAggregateCount(db, 'library_issues', mid, [where('issueStatus', '==', 'issued')]),
        getAggregateCount(db, 'library_issues', mid, [where('issueStatus', '==', 'issued'), where('dueDate', '<', today)]),
      ]);
      setAggTotals({
        totalBooks: totalCopies.total,
        availableBooks: availableCopies.total,
        bookTitleCount: totalCopies.docCount,
        activeIssues: activeCount,
        overdueIssuesCount: overdueCount,
      });
    } finally {
      setAggLoaded(true);
    }
  }, [userData]);

  const [dropdownLoaded, setDropdownLoaded] = useState(false);

  // Issue ফর্মের বই Dropdown-এর জন্য সম্পূর্ণ Active বই তালিকা (pagination থেকে স্বাধীন)
  const fetchAllBooksForDropdown = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const snap = await getDocs(query(collection(db, 'library_books'), where('madrasahId', '==', userData.madrasahId), where('status', '==', 'active')));
      setAllBooksForDropdown(snap.docs.map(d => ({ id: d.id, ...d.data() })) as Book[]);
    } finally {
      setDropdownLoaded(true);
    }
  }, [userData]);

  // একবার — Students, Teachers (borrower dropdown) ও Settings (fine rate)
  const fetchStaticData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    const mid = userData.madrasahId;
    try {
      const [studentsSnap, teachersSnap, settingsSnap] = await Promise.all([
        getDocs(query(collection(db, 'students'), where('madrasahId', '==', mid), where('status', '==', 'active'))),
        getDocs(query(collection(db, 'teachers'), where('madrasahId', '==', mid), where('status', '==', 'active'))),
        getDocs(query(collection(db, 'settings'), where('madrasahId', '==', mid))),
      ]);
      setStudents(studentsSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Array<{ id: string; name: string; nameBangla?: string; classId?: string }>);
      setTeachers(teachersSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Array<{ id: string; name: string; nameBangla?: string }>);
      if (!settingsSnap.empty) {
        const s = settingsSnap.docs[0].data();
        setFineRate(s.libraryFineRate || DEFAULT_FINE_RATE);
      }
    } finally {
      setStaticDataLoaded(true);
    }
  }, [userData]);

  // Catalog Tab — cursor pagination, titleBangla ধরে সাজানো
  const fetchCatalog = useCallback(async (targetPageIndex: number = 0, cursors: Cursors = catalogCursors) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;
      const baseQuery = [
        collection(db, 'library_books'),
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
        orderBy('titleBangla', 'asc'),
      ] as const;
      const q = cursor ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE)) : query(...baseQuery, limit(PAGE_SIZE));
      const snap = await getDocs(q);
      setBooks(snap.docs.map(d => ({ id: d.id, ...d.data() })) as Book[]);
      setCatalogHasNext(snap.docs.length === PAGE_SIZE);
      const lastDoc = snap.docs[snap.docs.length - 1] || null;
      setCatalogCursors(prev => { const next = [...prev]; next[targetPageIndex + 1] = lastDoc; return next; });
      setCatalogPageIndex(targetPageIndex);
    } finally { setFetching(false); }
  }, [userData?.madrasahId, catalogCursors]);

  // Issue Tab — issueStatus='issued' (dueDate পার হলে locally 'overdue' flag), issueDate desc
  const fetchIssueTab = useCallback(async (targetPageIndex: number = 0, cursors: Cursors = issueCursors) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;
      const today = new Date().toISOString().split('T')[0];
      const baseQuery = [
        collection(db, 'library_issues'),
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
        where('issueStatus', '==', 'issued'),
        orderBy('issueDate', 'desc'),
      ] as const;
      const q = cursor ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE)) : query(...baseQuery, limit(PAGE_SIZE));
      const snap = await getDocs(q);
      const list = snap.docs.map(d => {
        const data = d.data() as IssueRecord;
        const isOverdue = data.dueDate < today;
        return { id: d.id, ...data, issueStatus: isOverdue ? 'overdue' as const : data.issueStatus };
      });
      setIssues(list);
      setIssueHasNext(snap.docs.length === PAGE_SIZE);
      const lastDoc = snap.docs[snap.docs.length - 1] || null;
      setIssueCursors(prev => { const next = [...prev]; next[targetPageIndex + 1] = lastDoc; return next; });
      setIssuePageIndex(targetPageIndex);
    } finally { setFetching(false); }
  }, [userData?.madrasahId, issueCursors]);

  // Overdue Tab — issueStatus='issued' AND dueDate < today, dueDate ধরে সাজানো (cursor field-এর সাথে orderBy মিলতে হবে)
  const fetchOverdueTab = useCallback(async (targetPageIndex: number = 0, cursors: Cursors = overdueCursors) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;
      const today = new Date().toISOString().split('T')[0];
      const baseQuery = [
        collection(db, 'library_issues'),
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
        where('issueStatus', '==', 'issued'),
        where('dueDate', '<', today),
        orderBy('dueDate', 'asc'),
      ] as const;
      const q = cursor ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE)) : query(...baseQuery, limit(PAGE_SIZE));
      const snap = await getDocs(q);
      setOverdueIssues(snap.docs.map(d => ({ id: d.id, ...d.data() })) as IssueRecord[]);
      setOverdueHasNext(snap.docs.length === PAGE_SIZE);
      const lastDoc = snap.docs[snap.docs.length - 1] || null;
      setOverdueCursors(prev => { const next = [...prev]; next[targetPageIndex + 1] = lastDoc; return next; });
      setOverduePageIndex(targetPageIndex);
    } finally { setFetching(false); }
  }, [userData?.madrasahId, overdueCursors]);

  // Fines Tab — ফেরত দেওয়া হয়েছে কিন্তু জরিমানা এখনো আদায় হয়নি এমন সব issue।
  // Pagination নেই — এই list স্বাভাবিকভাবেই ছোট থাকার কথা (শুধু বকেয়া জরিমানা, সম্পূর্ণ history নয়)
  const [unpaidFines, setUnpaidFines] = useState<IssueRecord[]>([]);
  const [finesLoaded, setFinesLoaded] = useState(false);
  const fetchUnpaidFines = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const snap = await getDocs(query(
        collection(db, 'library_issues'),
        where('madrasahId', '==', mid),
        where('issueStatus', '==', 'returned'),
        where('finePaid', '==', false),
        where('fineAmount', '>', 0),
        orderBy('fineAmount', 'asc'),
      ));
      setUnpaidFines(snap.docs.map(d => ({ id: d.id, ...d.data() })) as IssueRecord[]);
    } finally { setFinesLoaded(true); }
  }, [userData?.madrasahId]);

  const handleFetchError = useCallback((e: unknown) => { console.error(e); showToast('error', t('loadError')); }, [showToast, t]);

  const fetchActiveTab = useCallback((tab: TabType) => {
    if (tab === 'catalog') fetchCatalog(0, [null]).catch(handleFetchError);
    else if (tab === 'issue') fetchIssueTab(0, [null]).catch(handleFetchError);
    else if (tab === 'overdue') fetchOverdueTab(0, [null]).catch(handleFetchError);
    else fetchUnpaidFines().catch(handleFetchError);
  }, [fetchCatalog, fetchIssueTab, fetchOverdueTab, fetchUnpaidFines, handleFetchError]);

  useEffect(() => {
    if (userData?.madrasahId) {
      fetchStaticData().catch(e => console.error(e));
      fetchAllBooksForDropdown().catch(e => console.error(e));
      fetchAggregates().catch(e => console.error('Aggregate fetch failed', e));
    }
  }, [userData?.madrasahId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (userData?.madrasahId) fetchActiveTab(activeTab);
  }, [userData?.madrasahId, activeTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const changeTab = (t: TabType) => setActiveTab(t);

  const goToNextPage = () => {
    if (activeTab === 'catalog' && catalogHasNext) fetchCatalog(catalogPageIndex + 1, catalogCursors).catch(handleFetchError);
    else if (activeTab === 'issue' && issueHasNext) fetchIssueTab(issuePageIndex + 1, issueCursors).catch(handleFetchError);
    else if (activeTab === 'overdue' && overdueHasNext) fetchOverdueTab(overduePageIndex + 1, overdueCursors).catch(handleFetchError);
  };
  const goToPrevPage = () => {
    if (activeTab === 'catalog' && catalogPageIndex > 0) fetchCatalog(catalogPageIndex - 1, catalogCursors).catch(handleFetchError);
    else if (activeTab === 'issue' && issuePageIndex > 0) fetchIssueTab(issuePageIndex - 1, issueCursors).catch(handleFetchError);
    else if (activeTab === 'overdue' && overduePageIndex > 0) fetchOverdueTab(overduePageIndex - 1, overdueCursors).catch(handleFetchError);
  };

  const currentPageIndex = activeTab === 'catalog' ? catalogPageIndex : activeTab === 'issue' ? issuePageIndex : overduePageIndex;
  const currentHasNext = activeTab === 'catalog' ? catalogHasNext : activeTab === 'issue' ? issueHasNext : overdueHasNext;
  const currentPageCount = activeTab === 'catalog' ? books.length : activeTab === 'issue' ? issues.length : overdueIssues.length;

  // মুছার পর সব প্রাসঙ্গিক তথ্য রিফ্রেশ — বর্তমান Tab-এর পৃষ্ঠা ধরে রাখা, Dropdown ও Aggregate সবসময় রিফ্রেশ
  const refreshAfterMutation = () => {
    fetchAggregates().catch(e => console.error('Aggregate fetch failed', e));
    fetchAllBooksForDropdown().catch(e => console.error(e));
    if (activeTab === 'catalog') fetchCatalog(catalogPageIndex, catalogCursors).catch(handleFetchError);
    else if (activeTab === 'issue') fetchIssueTab(issuePageIndex, issueCursors).catch(handleFetchError);
    else if (activeTab === 'overdue') fetchOverdueTab(overduePageIndex, overdueCursors).catch(handleFetchError);
    else fetchUnpaidFines().catch(handleFetchError);
  };

  // Save Book (T35)
  const saveBook = async () => {
    if (!bookForm.title.trim() || !bookForm.author.trim()) {
      showToast('error', t('nameAuthorRequired'));
      return;
    }
    if (!userData?.madrasahId) return;
    try {
      const data = {
        ...bookForm,
        availableCopies: editingBook ? editingBook.availableCopies : bookForm.totalCopies,
        madrasahId: userData.madrasahId,
        status: 'active',
        updatedAt: serverTimestamp(),
        updatedBy: userData.id,
      };
      if (editingBook?.id) {
        await updateDoc(doc(db, 'library_books', editingBook.id), data);
        showToast('success', t('bookUpdated'));
      } else {
        await addDoc(collection(db, 'library_books'), {
          ...data, createdAt: serverTimestamp(), createdBy: userData.id
        });
        showToast('success', t('bookAdded'));
      }
      setShowBookForm(false);
      setEditingBook(null);
      setBookForm({ title: '', titleBangla: '', author: '', authorBangla: '', subject: '', isbn: '', totalCopies: 1, publisher: '', publishYear: '' });
      fetchAggregates();
      fetchAllBooksForDropdown();
      fetchCatalog(0, [null]);
    } catch (e) { console.error(e); showToast('error', t('saveFailed')); }
    finally { setSaving(false); }
  };

  // Issue Book (T36) — allBooksForDropdown (সম্পূর্ণ তালিকা) থেকে বই বেছে নেওয়া হয়
  const issueBook = async () => {
    if (!issueForm.bookId || !issueForm.borrowerId || !issueForm.dueDate) {
      showToast('error', t('bookBorrowerDueRequired'));
      return;
    }
    if (!userData?.madrasahId) return;

    const selectedBook = allBooksForDropdown.find(b => b.id === issueForm.bookId);
    if (!selectedBook) {
      showToast('error', t('noCopyAvailable'));
      return;
    }

    const bookRef = doc(db, 'library_books', issueForm.bookId);
    const newIssueRef = doc(collection(db, 'library_issues'));

    try {
      // Transaction — availableCopies read+decrement এবং issue-record create একসাথে atomic।
      // দুইজন লাইব্রেরিয়ান একই সময়ে শেষ কপি issue করতে চাইলে race condition এড়াতে
      // (Batch 3 audit finding #2) — book doc fresh read হয় transaction-এর ভেতরেই,
      // dropdown-এর সম্ভাব্য stale availableCopies-এর উপর নির্ভর করা হয় না।
      await runTransaction(db, async (transaction) => {
        const bookSnap = await transaction.get(bookRef);
        if (!bookSnap.exists()) throw new Error('BOOK_NOT_FOUND');
        const currentAvailable = (bookSnap.data() as Book).availableCopies || 0;
        if (currentAvailable <= 0) throw new Error('NO_COPY_AVAILABLE');

        transaction.update(bookRef, {
          availableCopies: currentAvailable - 1,
          updatedAt: serverTimestamp(),
          updatedBy: userData.id,
        });

        transaction.set(newIssueRef, {
          bookId: issueForm.bookId,
          bookTitle: selectedBook.title,
          borrowerId: issueForm.borrowerId,
          borrowerName: issueForm.borrowerName,
          borrowerType: issueForm.borrowerType,
          issueDate: issueForm.issueDate,
          dueDate: issueForm.dueDate,
          returnDate: null,
          fineAmount: 0,
          finePaid: false,
          issueStatus: 'issued',
          madrasahId: userData.madrasahId,
          status: 'active',
          createdAt: serverTimestamp(),
          createdBy: userData.id,
          updatedAt: serverTimestamp(),
          updatedBy: userData.id,
        });
      });

      showToast('success', t('bookIssued'));
      setShowIssueForm(false);
      setIssueForm({ bookId: '', borrowerId: '', borrowerName: '', borrowerType: 'student', issueDate: new Date().toISOString().split('T')[0], dueDate: '' });
      refreshAfterMutation();
    } catch (e) {
      console.error(e);
      showToast('error', e instanceof Error && e.message === 'NO_COPY_AVAILABLE' ? t('noCopyAvailable') : t('issueFailed'));
    }
    finally { setSaving(false); }
  };

  // Return Book — বইটি বর্তমান catalog page-এ নাও থাকতে পারে, তাই সরাসরি doc ref দিয়ে আনা হয়
  const returnBook = async () => {
    if (!returningId) return;
    const issue = [...issues, ...overdueIssues].find(i => i.id === returningId);
    if (!issue) return;
    if (!userData?.madrasahId) return;

    const bookRef = doc(db, 'library_books', issue.bookId);
    const issueRef = doc(db, 'library_issues', returningId);

    try {
      // Fine calculation: Overdue দিন × M03-এ নির্ধারিত হার
      const dueDate = new Date(issue.dueDate);
      const returned = new Date(returnDate);
      const overdueDays = Math.max(0, Math.floor((returned.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24)));
      const fineAmount = overdueDays * fineRate;

      // Transaction — availableCopies পুনরুদ্ধার, issue-record আপডেট, এবং (fine থাকলে ও
      // এখনই আদায় হলে) M12 accounts_income entry — সব একসাথে atomic (Batch 3 audit #2, #3)
      const shouldRecordFineIncome = fineAmount > 0 && collectFineNow;
      const incomeRef = shouldRecordFineIncome ? doc(collection(db, COLLECTIONS.ACCOUNTS_INCOME)) : null;
      const voucherNumber = incomeRef ? `VCH-${incomeRef.id.slice(-8).toUpperCase()}` : '';

      await runTransaction(db, async (transaction) => {
        const bookSnap = await transaction.get(bookRef);
        const currentAvailable = bookSnap.exists() ? ((bookSnap.data() as Book).availableCopies || 0) : 0;

        if (bookSnap.exists()) {
          transaction.update(bookRef, {
            availableCopies: currentAvailable + 1,
            updatedAt: serverTimestamp(),
            updatedBy: userData.id,
          });
        }

        transaction.update(issueRef, {
          returnDate,
          fineAmount,
          issueStatus: 'returned',
          ...(shouldRecordFineIncome ? { finePaid: true, finePaidAt: serverTimestamp(), paidBy: userData.id } : {}),
          updatedAt: serverTimestamp(),
          updatedBy: userData.id,
        });

        // M12 হিসাব মডিউলে Library Fine income entry (T27 accounts_income)
        if (incomeRef) {
          transaction.set(incomeRef, {
            type: 'income',
            category: 'library_fine',
            description: t('fineIncomeDescription', { book: issue.bookTitle || '', borrower: issue.borrowerName }),
            amount: fineAmount,
            date: returnDate,
            paymentMethod: 'cash',
            voucherNumber,
            madrasahId: userData.madrasahId,
            status: 'active',
            createdAt: serverTimestamp(),
            createdBy: userData.id,
            updatedAt: serverTimestamp(),
            updatedBy: userData.id,
          });
        }
      });

      if (fineAmount > 0) {
        showToast('success', t('returnedWithFine', { fine: `৳${fineAmount}`, days: overdueDays, rate: `৳${fineRate}` }));
      } else {
        showToast('success', t('returnedOnTime'));
      }
      setReturningId(null);
      refreshAfterMutation();
    } catch (e) { console.error(e); showToast('error', t('returnFailed')); }
    finally { setSaving(false); }
  };

  // Fines Tab — পরে জরিমানা আদায় হলে (Return-এর সময় "এখনই আদায়" চেক করা হয়নি এমন ক্ষেত্রে)
  const markFinePaidLater = async (fine: IssueRecord) => {
    if (!userData?.madrasahId || !fine.id) return;
    setSaving(true);
    try {
      const issueRef = doc(db, 'library_issues', fine.id);
      const incomeRef = doc(collection(db, COLLECTIONS.ACCOUNTS_INCOME));
      const todayStr = new Date().toISOString().split('T')[0];
      const voucherNumber = `VCH-${incomeRef.id.slice(-8).toUpperCase()}`;
      const batch = writeBatch(db);
      batch.update(issueRef, {
        finePaid: true, finePaidAt: serverTimestamp(), paidBy: userData.id,
        updatedAt: serverTimestamp(), updatedBy: userData.id,
      });
      batch.set(incomeRef, {
        type: 'income',
        category: 'library_fine',
        description: t('fineIncomeDescription', { book: fine.bookTitle || '', borrower: fine.borrowerName }),
        amount: fine.fineAmount || 0,
        date: todayStr,
        paymentMethod: 'cash',
        voucherNumber,
        madrasahId: userData.madrasahId,
        status: 'active',
        createdAt: serverTimestamp(), createdBy: userData.id,
        updatedAt: serverTimestamp(), updatedBy: userData.id,
      });
      await batch.commit();
      showToast('success', t('finePaidSuccess'));
      fetchUnpaidFines().catch(e => console.error(e));
    } catch (e) { console.error(e); showToast('error', t('saveFailed')); }
    finally { setSaving(false); }
  };

  // Soft delete book
  const handleDeleteBook = async () => {
    if (!deleteId) return;
    try {
      await updateDoc(doc(db, 'library_books', deleteId), {
        status: 'deleted', updatedAt: serverTimestamp(), updatedBy: userData?.id
      });
      showToast('success', t('bookDeleted'));
      setDeleteId(null);
      fetchAggregates();
      fetchAllBooksForDropdown();
      fetchCatalog(0, [null]);
    } catch (e) { console.error(e); showToast('error', t('deleteFailed')); }
  };

  // Catalog Search — searchTerm থাকলে সম্পূর্ণ Active বই তালিকা (allBooksForDropdown, ইতিমধ্যে
  // Issue-ফর্মের dropdown-এর জন্য পুরোপুরি লোড করা আছে) থেকে খোঁজা হয়, শুধু বর্তমান
  // পাতার ৫০টি Record নয় — Batch 1/2-এ Student/Fee পেজে পাওয়া client-side-search-on-
  // paginated-data বাগের একই প্যাটার্ন এখানেও ছিল, একই সমাধান (পুরো dataset থেকে search)।
  const searchSource = searchTerm ? allBooksForDropdown : books;
  const filteredBooks = searchSource.filter(b =>
    b.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (b.titleBangla?.includes(searchTerm)) ||
    b.author.toLowerCase().includes(searchTerm.toLowerCase()) ||
    b.subject.includes(searchTerm)
  );

  const today = new Date().toISOString().split('T')[0];

  if (loading) return <DashboardLayout><div className="text-center py-20 text-gray-400">{tc('loading')}</div></DashboardLayout>;

  const tabs: { id: TabType; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: 'catalog', label: t('tabCatalog'), icon: <BookOpen size={16} /> },
    { id: 'issue', label: t('tabIssue'), icon: <RotateCcw size={16} />, badge: aggTotals.activeIssues },
    { id: 'overdue', label: t('tabOverdue'), icon: <AlertTriangle size={16} />, badge: aggTotals.overdueIssuesCount },
    { id: 'fines', label: t('tabFines'), icon: <Wallet size={16} />, badge: unpaidFines.length || undefined },
  ];

  return (
    <DashboardLayout>
      <div className="space-y-5">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-[#1B4F72] rounded-xl flex items-center justify-center">
              <Library size={20} className="text-white" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-gray-900">{t('title')}</h1>
              <p className="text-xs text-gray-500">{t('subtitle')}</p>
            </div>
          </div>
        </div>

        {/* Stats — Server-side Aggregation Query (R04), pagination-নিরপেক্ষ */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: t('statTotalBooks'), value: aggTotals.totalBooks, color: 'bg-blue-500', icon: <BookOpen size={18} /> },
            { label: t('statAvailable'), value: aggTotals.availableBooks, color: 'bg-green-500', icon: <CheckCircle size={18} /> },
            { label: t('statIssued'), value: aggTotals.activeIssues, color: 'bg-orange-500', icon: <Clock size={18} /> },
            { label: t('statOverdue'), value: aggTotals.overdueIssuesCount, color: 'bg-red-500', icon: <AlertTriangle size={18} /> },
          ].map((card, i) => (
            <div key={i} className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
              <div className={`w-9 h-9 ${card.color} rounded-lg flex items-center justify-center text-white mb-2`}>
                {card.icon}
              </div>
              <p className="text-xl font-bold text-gray-900">{aggLoaded ? card.value : '…'}</p>
              <p className="text-xs text-gray-500">{card.label}</p>
            </div>
          ))}
        </div>

        {/* Fine rate info */}
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 flex items-center gap-2">
          <AlertTriangle size={16} className="text-amber-600 flex-shrink-0" />
          <p className="text-xs text-amber-700">
            {t('fineRateInfo', { rate: `৳${fineRate}` })}
          </p>
        </div>

        {/* Tabs */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="flex border-b border-gray-100 overflow-x-auto">
            {tabs.map(tab => (
              <button
                key={tab.id}
                onClick={() => changeTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-3 text-sm font-medium whitespace-nowrap border-b-2 transition-colors relative ${
                  activeTab === tab.id ? 'border-[#1B4F72] text-[#1B4F72]' : 'border-transparent text-gray-500 hover:text-gray-700'
                }`}
              >
                {tab.icon}
                {tab.label}
                {tab.badge !== undefined && tab.badge > 0 && (
                  <span className="bg-red-500 text-white text-xs w-5 h-5 rounded-full flex items-center justify-center font-bold">
                    {tab.badge}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="p-4">
            {/* ===== CATALOG TAB ===== */}
            {activeTab === 'catalog' && (
              <div className="space-y-4">
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                      placeholder={t('searchPlaceholder')}
                      value={searchTerm}
                      onChange={e => setSearchTerm(e.target.value)}
                    />
                  </div>
                  {hasRole('madrasa_admin', 'principal', 'library_manager') && (
                    <button
                      onClick={() => { setEditingBook(null); setBookForm({ title: '', titleBangla: '', author: '', authorBangla: '', subject: '', isbn: '', totalCopies: 1, publisher: '', publishYear: '' }); setShowBookForm(true); }}
                      className="flex items-center gap-2 px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154060]"
                    >
                      <Plus size={16} /> {t('newBook')}
                    </button>
                  )}
                </div>

                {fetching ? (
                  <div className="text-center py-10 text-gray-400">{tc('loading')}</div>
                ) : filteredBooks.length === 0 ? (
                  <EmptyState icon={BookOpen} title={t('noBooks')} description={t('addNewBookHint')} compact />
                ) : (
                  <div className="table-wrapper -mx-4 px-4">
                    <table className="w-full text-sm min-w-[600px]">
                      <thead>
                        <tr className="border-b border-gray-100">
                          <th className="text-left py-3 px-2 font-semibold text-gray-700 sticky left-0 z-10 bg-white">{t('colBookName')}</th>
                          <th className="text-left py-3 px-2 font-semibold text-gray-700">{t('colAuthor')}</th>
                          <th className="text-left py-3 px-2 font-semibold text-gray-700">{t('colSubject')}</th>
                          <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('colTotal')}</th>
                          <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('colAvailable')}</th>
                          <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('colAction')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredBooks.map(book => (
                          <tr key={book.id} className="border-b border-gray-50 hover:bg-gray-50 group">
                            <td className="py-3 px-2 sticky left-0 z-10 bg-white group-hover:bg-gray-50">
                              <p className="font-medium text-gray-900">{book.titleBangla || book.title}</p>
                              {book.titleBangla && <p className="text-xs text-gray-500">{book.title}</p>}
                              {book.isbn && <p className="text-xs text-gray-400">ISBN: {book.isbn}</p>}
                            </td>
                            <td className="py-3 px-2 text-gray-700">{book.authorBangla || book.author}</td>
                            <td className="py-3 px-2">
                              <span className="bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full text-xs">{getSubjectLabel(t, book.subject)}</span>
                            </td>
                            <td className="py-3 px-2 text-center text-gray-700">{book.totalCopies}</td>
                            <td className="py-3 px-2 text-center">
                              <span className={`font-semibold ${book.availableCopies > 0 ? 'text-green-600' : 'text-red-600'}`}>
                                {book.availableCopies}
                              </span>
                            </td>
                            <td className="py-3 px-2 text-center">
                              <div className="flex items-center justify-center gap-1">
                                {book.availableCopies > 0 && (
                                  <button
                                    onClick={() => { setIssueForm(p => ({ ...p, bookId: book.id! })); setShowIssueForm(true); }}
                                    className="text-xs px-2 py-1 bg-green-100 text-green-700 rounded-lg hover:bg-green-200"
                                  >
                                    {t('issueBtn')}
                                  </button>
                                )}
                                <button
                                  onClick={() => { setEditingBook(book); setBookForm({ title: book.title, titleBangla: book.titleBangla || '', author: book.author, authorBangla: book.authorBangla || '', subject: book.subject, isbn: book.isbn || '', totalCopies: book.totalCopies, publisher: book.publisher || '', publishYear: book.publishYear || '' }); setShowBookForm(true); }}
                                  className="p-3.5 text-gray-400 hover:text-blue-600 rounded"
                                 aria-label={tc('edit')}>
                                  <Edit2 size={13} />
                                </button>
                                <button
                                  onClick={() => setDeleteId(book.id!)}
                                  className="p-3.5 text-gray-400 hover:text-red-600 rounded"
                                 aria-label={tc('delete')}>
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* ===== ISSUE / RETURN TAB ===== */}
            {activeTab === 'issue' && (
              <div className="space-y-4">
                <div className="flex justify-between items-center">
                  <h3 className="font-semibold text-gray-800">{t('activeIssueList')}</h3>
                  {hasRole('madrasa_admin', 'principal', 'library_manager', 'accountant') && (
                    <button
                      onClick={() => setShowIssueForm(true)}
                      className="flex items-center gap-2 px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154060]"
                    >
                      <Plus size={16} /> {t('issueBook')}
                    </button>
                  )}
                </div>

                {fetching ? (
                  <div className="text-center py-10 text-gray-400">{tc('loading')}</div>
                ) : issues.length === 0 ? (
                  <EmptyState icon={RotateCcw} title={t('noActiveIssues')} compact />
                ) : (
                  <div className="table-wrapper -mx-4 px-4">
                    <table className="w-full text-sm min-w-[600px]">
                      <thead>
                        <tr className="border-b border-gray-100">
                          <th className="text-left py-3 px-2 font-semibold text-gray-700 sticky left-0 z-10 bg-white">{t('colBookName')}</th>
                          <th className="text-left py-3 px-2 font-semibold text-gray-700">{t('colBorrower')}</th>
                          <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('colIssueDate')}</th>
                          <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('colReturnDate')}</th>
                          <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('colStatus')}</th>
                          <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('colAction')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {issues.map(issue => (
                          <tr key={issue.id} className={`border-b border-gray-50 hover:bg-gray-50 group ${issue.issueStatus === 'overdue' ? 'bg-red-50' : ''}`}>
                            <td className={`py-3 px-2 font-medium text-gray-900 sticky left-0 z-10 group-hover:bg-gray-50 ${issue.issueStatus === 'overdue' ? 'bg-red-50' : 'bg-white'}`}>{issue.bookTitle || '—'}</td>
                            <td className="py-3 px-2 text-gray-700">
                              <p>{issue.borrowerName}</p>
                              <p className="text-xs text-gray-400">{issue.borrowerType === 'student' ? t('borrowerStudent') : issue.borrowerType === 'teacher' ? t('borrowerTeacher') : t('borrowerStaff')}</p>
                            </td>
                            <td className="py-3 px-2 text-center text-gray-600">{issue.issueDate}</td>
                            <td className={`py-3 px-2 text-center font-medium ${issue.dueDate < today && issue.issueStatus !== 'returned' ? 'text-red-600' : 'text-gray-700'}`}>
                              {issue.dueDate}
                            </td>
                            <td className="py-3 px-2 text-center">
                              <span className={`text-xs px-2 py-1 rounded-full font-medium ${
                                issue.issueStatus === 'overdue' ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'
                              }`}>
                                {issue.issueStatus === 'overdue' ? t('statusOverdue') : t('statusIssued')}
                              </span>
                            </td>
                            <td className="py-3 px-2 text-center">
                              <button
                                onClick={() => { setReturningId(issue.id!); setReturnDate(today); setCollectFineNow(true); }}
                                className="text-xs px-3 py-1.5 bg-green-100 text-green-700 rounded-lg hover:bg-green-200 font-medium"
                              >
                                {t('takeReturn')}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* ===== OVERDUE TAB ===== */}
            {activeTab === 'overdue' && (
              <div className="space-y-4">
                {fetching ? (
                  <div className="text-center py-10 text-gray-400">{tc('loading')}</div>
                ) : overdueIssues.length === 0 ? (
                  <div className="text-center py-10 text-gray-400">
                    <CheckCircle size={40} className="mx-auto mb-3 text-green-300" />
                    <p className="text-green-600 font-medium">{t('noOverdue')}</p>
                    <p className="text-xs mt-1">{t('allReturnedOnTime')}</p>
                  </div>
                ) : (
                  <>
                    <div className="bg-red-50 border border-red-200 rounded-xl p-4">
                      <p className="text-sm font-medium text-red-800">
                        {t('overdueSummary', { count: aggTotals.overdueIssuesCount, rate: `৳${fineRate}` })}
                      </p>
                    </div>
                    <div className="table-wrapper -mx-4 px-4">
                      <table className="w-full text-sm min-w-[600px]">
                        <thead>
                          <tr className="border-b border-gray-100">
                            <th className="text-left py-3 px-2 font-semibold text-gray-700 sticky left-0 z-10 bg-white">{t('colBook')}</th>
                            <th className="text-left py-3 px-2 font-semibold text-gray-700">{t('colBorrower')}</th>
                            <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('colWasDue')}</th>
                            <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('colOverdueDays')}</th>
                            <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('colFine')}</th>
                            <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('colAction')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {overdueIssues.map(issue => {
                            const overdueDays = Math.max(0, Math.floor(
                              (new Date(today).getTime() - new Date(issue.dueDate).getTime()) / (1000 * 60 * 60 * 24)
                            ));
                            const fine = overdueDays * fineRate;
                            return (
                              <tr key={issue.id} className="border-b border-red-50 bg-red-50/50 group">
                                <td className="py-3 px-2 font-medium text-gray-900 sticky left-0 z-10 bg-red-50 group-hover:bg-red-100">{issue.bookTitle}</td>
                                <td className="py-3 px-2 text-gray-700">{issue.borrowerName}</td>
                                <td className="py-3 px-2 text-center text-red-600 font-medium">{issue.dueDate}</td>
                                <td className="py-3 px-2 text-center">
                                  <span className="bg-red-100 text-red-700 px-2 py-0.5 rounded-full text-xs font-bold">{overdueDays} {t('daysUnit')}</span>
                                </td>
                                <td className="py-3 px-2 text-center font-bold text-red-700">৳{fine.toLocaleString()}</td>
                                <td className="py-3 px-2 text-center">
                                  <button
                                    onClick={() => { setReturningId(issue.id!); setReturnDate(today); setCollectFineNow(true); }}
                                    className="text-xs px-3 py-1.5 bg-green-100 text-green-700 rounded-lg hover:bg-green-200 font-medium"
                                  >
                                    {t('takeReturn')}
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            )}

            {activeTab === 'fines' && (
              <div className="space-y-4">
                {!finesLoaded ? (
                  <div className="text-center py-10 text-gray-400">{tc('loading')}</div>
                ) : unpaidFines.length === 0 ? (
                  <EmptyState icon={Wallet} title={t('noUnpaidFines')} compact />
                ) : (
                  <div className="table-wrapper -mx-4 px-4">
                    <table className="w-full text-sm min-w-[600px]">
                      <thead>
                        <tr className="border-b border-gray-100">
                          <th className="text-left py-3 px-2 font-semibold text-gray-700 sticky left-0 z-10 bg-white">{t('colBook')}</th>
                          <th className="text-left py-3 px-2 font-semibold text-gray-700">{t('colBorrower')}</th>
                          <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('colReturnDate')}</th>
                          <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('colFine')}</th>
                          <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('colAction')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {unpaidFines.map(fine => (
                          <tr key={fine.id} className="border-b border-yellow-50 bg-yellow-50/40 group">
                            <td className="py-3 px-2 font-medium text-gray-900 sticky left-0 z-10 bg-yellow-50 group-hover:bg-yellow-100">{fine.bookTitle}</td>
                            <td className="py-3 px-2 text-gray-700">{fine.borrowerName}</td>
                            <td className="py-3 px-2 text-center text-gray-600">{fine.returnDate}</td>
                            <td className="py-3 px-2 text-center font-bold text-yellow-700">৳{(fine.fineAmount || 0).toLocaleString()}</td>
                            <td className="py-3 px-2 text-center">
                              <button
                                onClick={() => markFinePaidLater(fine)}
                                disabled={saving}
                                className="text-xs px-3 py-1.5 bg-green-100 text-green-700 rounded-lg hover:bg-green-200 font-medium disabled:opacity-50"
                              >
                                {t('markFinePaidButton')}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Pagination — Blueprint R04 (Catalog সার্চ চালু থাকলে লুকানো — তখন ফলাফল সম্পূর্ণ dataset থেকে; Fines ট্যাব পুরোপুরি non-paginated) */}
            {!(activeTab === 'catalog' && searchTerm) && activeTab !== 'fines' && (
            <div className="flex items-center justify-between px-1 pt-4 text-sm">
              <span className="text-gray-500">{t('pageInfo', { page: currentPageIndex + 1, count: currentPageCount })}</span>
              <div className="flex items-center gap-2">
                <button onClick={goToPrevPage} disabled={currentPageIndex === 0 || fetching} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50 bg-white">
                  <ChevronLeft size={14} /> {tc('previous')}
                </button>
                <button onClick={goToNextPage} disabled={!currentHasNext || fetching} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50 bg-white">
                  {tc('next')} <ChevronRight size={14} />
                </button>
              </div>
            </div>
            )}
          </div>
        </div>
      </div>

      {/* Book Form Modal */}
      {showBookForm && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-bold text-gray-900 mb-4">{editingBook ? t('editBook') : t('addNewBook')}</h2>
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">{t('bookNameBangla')}</label>
                  <input className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20" placeholder={t('bookNameBanglaPlaceholder')} value={bookForm.titleBangla} onChange={e => setBookForm(p => ({ ...p, titleBangla: e.target.value }))} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">{t('bookNameEnglish')}</label>
                  <input className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20" placeholder={t('bookNameEnglishPlaceholder')} value={bookForm.title} onChange={e => setBookForm(p => ({ ...p, title: e.target.value }))} />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">{t('authorRequired')}</label>
                  <input className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20" placeholder={t('authorPlaceholder')} value={bookForm.authorBangla} onChange={e => setBookForm(p => ({ ...p, authorBangla: e.target.value }))} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">{t('authorEnglish')}</label>
                  <input className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20" placeholder={t('authorEnglishPlaceholder')} value={bookForm.author} onChange={e => setBookForm(p => ({ ...p, author: e.target.value }))} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">{t('subjectRequired')}</label>
                  <select className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20" value={bookForm.subject} onChange={e => setBookForm(p => ({ ...p, subject: e.target.value }))}>
                    <option value="">{t('selectSubject')}</option>
                    {SUBJECTS.map(s => <option key={s} value={s}>{getSubjectLabel(t, s)}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">{t('totalCopiesRequired')}</label>
                  <input type="number" min="1" className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20" value={bookForm.totalCopies} onChange={e => setBookForm(p => ({ ...p, totalCopies: parseInt(e.target.value) || 1 }))} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">{t('isbnOptional')}</label>
                  <input className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20" placeholder={t('isbnPlaceholder')} value={bookForm.isbn} onChange={e => setBookForm(p => ({ ...p, isbn: e.target.value }))} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">{t('publishYear')}</label>
                  <input className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20" placeholder={t('publishYearPlaceholder')} value={bookForm.publishYear} onChange={e => setBookForm(p => ({ ...p, publishYear: e.target.value }))} />
                </div>
              </div>
            </div>
            <div className="flex gap-3 mt-5">
              <button onClick={() => { setShowBookForm(false); setEditingBook(null); }} className="flex-1 py-2.5 border border-gray-200 rounded-xl text-sm font-medium text-gray-700 hover:bg-gray-50">{tc('cancel')}</button>
              <button onClick={saveBook} disabled={saving} className="flex-1 py-2.5 bg-[#1B4F72] text-white rounded-xl text-sm font-medium hover:bg-[#154060] disabled:opacity-50">
                {saving ? tc('saving') : tc('save')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Issue Form Modal */}
      {showIssueForm && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md p-6 shadow-2xl">
            <h2 className="text-lg font-bold text-gray-900 mb-4">{t('issueBookTitle')}</h2>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('selectBook')}</label>
                <select
                  disabled={!dropdownLoaded || !staticDataLoaded}
                  className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20 disabled:opacity-50"
                  value={issueForm.bookId}
                  onChange={e => setIssueForm(p => ({ ...p, bookId: e.target.value }))}
                >
                  <option value="">{dropdownLoaded ? t('selectBookPlaceholder') : '...'}</option>
                  {allBooksForDropdown.filter(b => b.availableCopies > 0).map(b => (
                    <option key={b.id} value={b.id}>{b.titleBangla || b.title} ({b.availableCopies}{t('copiesAvailableSuffix')})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('borrowerTypeRequired')}</label>
                <select
                  className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                  value={issueForm.borrowerType}
                  onChange={e => setIssueForm(p => ({ ...p, borrowerType: e.target.value as 'student' | 'teacher' | 'staff', borrowerId: '', borrowerName: '' }))}
                >
                  <option value="student">{t('borrowerStudent')}</option>
                  <option value="teacher">{t('borrowerTeacher')}</option>
                  <option value="staff">{t('borrowerStaff')}</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  {issueForm.borrowerType === 'student' ? t('borrowerStudent') : issueForm.borrowerType === 'teacher' ? t('borrowerTeacher') : t('borrowerStaff')} {t('selectBorrowerType')}
                </label>
                <select
                  className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                  value={issueForm.borrowerId}
                  onChange={e => {
                    const list = issueForm.borrowerType === 'student' ? students : teachers;
                    const selected = list.find(s => s.id === e.target.value);
                    setIssueForm(p => ({ ...p, borrowerId: e.target.value, borrowerName: selected ? (selected.nameBangla || selected.name) : '' }));
                  }}
                >
                  <option value="">{t('selectPlaceholder')}</option>
                  {(issueForm.borrowerType === 'student' ? students : teachers).map(p => (
                    <option key={p.id} value={p.id}>{p.nameBangla || p.name}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('issueDateRequired')}</label>
                  <input type="date" className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20" value={issueForm.issueDate} onChange={e => setIssueForm(p => ({ ...p, issueDate: e.target.value }))} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('dueDateRequired')}</label>
                  <input type="date" className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20" value={issueForm.dueDate} min={issueForm.issueDate} onChange={e => setIssueForm(p => ({ ...p, dueDate: e.target.value }))} />
                </div>
              </div>
            </div>
            <div className="flex gap-3 mt-6">
              <button onClick={() => setShowIssueForm(false)} className="flex-1 py-2.5 border border-gray-200 rounded-xl text-sm font-medium text-gray-700 hover:bg-gray-50">{tc('cancel')}</button>
              <button onClick={issueBook} disabled={saving} className="flex-1 py-2.5 bg-[#1B4F72] text-white rounded-xl text-sm font-medium hover:bg-[#154060] disabled:opacity-50">
                {saving ? t('issuing') : t('confirmIssueBook')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Return Modal */}
      {returningId && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm p-6 shadow-2xl">
            <h2 className="text-lg font-bold text-gray-900 mb-2">{t('returnBookTitle')}</h2>
            {(() => {
              const issue = [...issues, ...overdueIssues].find(i => i.id === returningId);
              if (!issue) return null;
              const overdueDays = Math.max(0, Math.floor(
                (new Date(returnDate).getTime() - new Date(issue.dueDate).getTime()) / (1000 * 60 * 60 * 24)
              ));
              const fine = overdueDays * fineRate;
              return (
                <>
                  <p className="text-sm text-gray-600 mb-4">
                    <strong>{issue.bookTitle}</strong> — <strong>{issue.borrowerName}</strong>
                  </p>
                  <div className="space-y-3">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">{t('returnDateLabel')}</label>
                      <input type="date" className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20" value={returnDate} onChange={e => setReturnDate(e.target.value)} />
                    </div>
                    {fine > 0 && (
                      <div className="bg-red-50 border border-red-200 rounded-xl p-3">
                        <p className="text-sm font-medium text-red-700">
                          {t('fineInfo', { fine: `৳${fine}`, days: overdueDays, rate: `৳${fineRate}` })}
                        </p>
                        <p className="text-xs text-red-500 mt-1">{t('fineCollectHint')}</p>
                        <label className="flex items-center gap-2 mt-2 text-sm text-gray-700">
                          <input type="checkbox" checked={collectFineNow} onChange={e => setCollectFineNow(e.target.checked)} />
                          {t('collectFineNowLabel')}
                        </label>
                        {!collectFineNow && (
                          <p className="text-xs text-amber-600 mt-1">{t('fineUnpaidHint')}</p>
                        )}
                      </div>
                    )}
                    {fine === 0 && (
                      <div className="bg-green-50 border border-green-200 rounded-xl p-3">
                        <p className="text-sm text-green-700">{t('onTimeNoFine')}</p>
                      </div>
                    )}
                  </div>
                  <div className="flex gap-3 mt-5">
                    <button onClick={() => setReturningId(null)} className="flex-1 py-2.5 border border-gray-200 rounded-xl text-sm font-medium text-gray-700 hover:bg-gray-50">{tc('cancel')}</button>
                    <button onClick={returnBook} disabled={saving} className="flex-1 py-2.5 bg-green-600 text-white rounded-xl text-sm font-medium hover:bg-green-700 disabled:opacity-50">
                      {saving ? t('processing') : t('confirmReturn')}
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={!!deleteId}
        title={t('deleteBookTitle')}
        message={t('deleteBookMessage')}
        confirmLabel={tc('yes') + ', ' + tc('delete')}
        onConfirm={handleDeleteBook}
        onCancel={() => setDeleteId(null)}
        variant="danger"
      />
    </DashboardLayout>
  );
}
