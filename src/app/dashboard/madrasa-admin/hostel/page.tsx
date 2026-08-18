'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, addDoc, doc, updateDoc, runTransaction,
  query, where, serverTimestamp, writeBatch, orderBy, limit, startAfter, startAt, endAt,
  type QueryDocumentSnapshot, type DocumentData, type QueryConstraint,
} from 'firebase/firestore';
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth';
import { db } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { PasswordInput } from '@/components/ui/PasswordInput';
import { useToast } from '@/components/ui/Toast';
import { getAggregateSum, getAggregateCount } from '@/lib/stats';
import { logAuditEvent } from '@/lib/auditLog';
import {
  Building2, Plus, Search, Users, Bed, UtensilsCrossed,
  CheckCircle, XCircle, Edit2, Trash2, ShoppingCart, BarChart2, ChevronLeft, ChevronRight
} from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';

// ============================================================
// M17 — হোস্টেল ও বোর্ডিং ব্যবস্থাপনা
// Blueprint v1.0 §M17, T34, T40, T41, T33
// T41 (Hostel Attendance) — T14 (Academic)-র থেকে সম্পূর্ণ আলাদা
// Hostel বাজার Category → T33 boarding_categories
// General বাজার Category → T06 (আলাদা — মিশ্রণ নিষিদ্ধ)
//
// Blueprint R04 — Server-side Pagination (৫০/page) + Aggregation Query:
// "মোট রুম/মোট সিট/মোট বাজার"-এর মতো Total আগে পুরো Collection fetch করে
// reduce() দিয়ে ভুলভাবে হতো। Rooms ও Bazaar Tab-এ Cursor Pagination বসানোর
// পর সেই reduce() ভুল ফল দিত (শুধু বর্তমান পৃষ্ঠার উপর চলত) — তাই এখন
// getAggregateSum/getAggregateCount দিয়ে সম্পূর্ণ Collection-এর উপর
// Server-side sum/count বের করা হয়, pagination-নিরপেক্ষভাবে।
// Attendance/Meals Tab-এর জন্য পূর্ণ Boarder Roster প্রয়োজন (দৈনিক হাজিরা
// নেওয়ার জন্য সবাইকে একসাথে দেখাতে হয়) — তাই এটি Pagination-এর আওতার বাইরে।
// ============================================================

const PAGE_SIZE = 50;

type TabType = 'rooms' | 'attendance' | 'bazaar' | 'meals';
type Cursors = Array<QueryDocumentSnapshot<DocumentData> | null>;

interface Room {
  id?: string;
  roomNumber: string;
  floor: string;
  capacity: number;
  occupied: number;
  roomType: 'general' | 'special' | 'vip';
  madrasahId: string;
  status: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  createdBy?: string;
  updatedBy?: string;
}

interface HostelStudent {
  id: string;
  name: string;
  nameBangla?: string;
  roomId?: string;
  roomNumber?: string;
  classId?: string;
  className?: string;
}

interface HostelAttendance {
  id?: string;
  studentId: string;
  studentName?: string;
  date: string;
  presenceStatus: 'present' | 'absent';
  mealBreakfast: boolean;
  mealLunch: boolean;
  mealDinner: boolean;
  madrasahId: string;
  status: string;
}

interface BazaarExpense {
  id?: string;
  date: string;
  category: string;
  description: string;
  amount: number;
  paidBy: string;
  madrasahId: string;
  status: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  createdBy?: string;
  updatedBy?: string;
  entryKind?: 'normal' | 'reversal';
  originalEntryId?: string;
  isVoided?: boolean;
}

// T33 boarding_categories — প্রতিটি ক্যাটাগরি আলাদা Document (Classes/Sections/Subjects-এর
// প্যাটার্নের সাথে সামঞ্জস্যপূর্ণ), settings-এর ভেতরের array নয়
interface BoardingCategory {
  id: string;
  madrasahId: string;
  name: string;
  status: string;
}

// seedDefaultCategories()-এ ব্যবহৃত — Admin যখন seed করেন তখনকার active locale অনুযায়ী
// category name Firestore-এ লেখা হয় (এরপর এগুলো সাধারণ free-text category হিসেবে editable)
const DEFAULT_BOARDING_CATEGORY_KEYS = ['rice', 'lentils', 'vegetables', 'fish', 'meat', 'oil', 'spices', 'fuel', 'other'];

export default function HostelPage() {
  const t = useTranslations('hostel');
  const tc = useTranslations('common');
  const ta = useTranslations('attendance');
  const { user, userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();

  const ROOM_TYPE_LABELS: Record<string, string> = {
    general: t('roomTypeGeneral'), special: t('roomTypeSpecial'), vip: t('roomTypeVip')
  };

  const [activeTab, setActiveTab] = useState<TabType>('rooms');
  const [rooms, setRooms] = useState<Room[]>([]); // rooms tab — বর্তমান page
  const [hostelStudents, setHostelStudents] = useState<HostelStudent[]>([]);
  const [attendance, setAttendance] = useState<Record<string, HostelAttendance>>({});
  const [bazaarExpenses, setBazaarExpenses] = useState<BazaarExpense[]>([]); // bazaar tab — বর্তমান page
  const [boardingCategories, setBoardingCategories] = useState<BoardingCategory[]>([]);
  const [showCategoryManager, setShowCategoryManager] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [categoryBusy, setCategoryBusy] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [attendanceLoaded, setAttendanceLoaded] = useState(false);
  const [saving, setSaving] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  // Server-side prefix search — Blueprint R04 (Batch 3 audit #5: client-side-search-on-
  // paginated-data বাগের সমাধান, Student পেজের প্যাটার্ন অনুসরণ করে)
  const [roomSearchResults, setRoomSearchResults] = useState<Room[] | null>(null);
  const [bazaarSearchResults, setBazaarSearchResults] = useState<BazaarExpense[] | null>(null);
  const [searchingHostel, setSearchingHostel] = useState(false);

  // সার্চ টাইপ করার ৩০০ms পর query চালানো হবে (debounce — বারবার Firestore call এড়াতে)
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchTerm.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deletingType, setDeletingType] = useState<'room' | 'bazaar'>('room');
  const [voidReason, setVoidReason] = useState('');
  const [voidPassword, setVoidPassword] = useState('');
  const [voiding, setVoiding] = useState(false);

  // Today
  const today = new Date().toISOString().split('T')[0];
  const [attDate, setAttDate] = useState(today);

  // Room form
  const [showRoomForm, setShowRoomForm] = useState(false);
  const [editingRoom, setEditingRoom] = useState<Room | null>(null);
  const [roomForm, setRoomForm] = useState({
    roomNumber: '', floor: t('defaultFloorLabel'), capacity: 4, roomType: 'general' as 'general' | 'special' | 'vip'
  });

  // Bazaar form
  const [showBazaarForm, setShowBazaarForm] = useState(false);
  const [bazaarForm, setBazaarForm] = useState({
    date: today, category: '', description: '', amount: '', paidBy: ''
  });

  // Server-side Aggregation — সম্পূর্ণ Collection-এর উপর সঠিক টোটাল, pagination-নিরপেক্ষ (R04)
  const [aggTotals, setAggTotals] = useState({ roomCount: 0, totalCapacity: 0, totalOccupied: 0, totalBazaar: 0 });

  // Pagination — Rooms ও Bazaar Tab-এর জন্য আলাদা cursor (R04)
  const [roomsCursors, setRoomsCursors] = useState<Cursors>([null]);
  const [roomsPageIndex, setRoomsPageIndex] = useState(0);
  const [roomsHasNext, setRoomsHasNext] = useState(false);

  const [bazaarCursors, setBazaarCursors] = useState<Cursors>([null]);
  const [bazaarPageIndex, setBazaarPageIndex] = useState(0);
  const [bazaarHasNext, setBazaarHasNext] = useState(false);

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin', 'principal', 'hostel_manager', 'accountant')) {
      router.push('/dashboard');
    }
  }, [loading, hasRole, router]);

  const [aggLoaded, setAggLoaded] = useState(false);

  // সম্পূর্ণ Collection-এর উপর aggregate sum/count — pagination-এর দ্বারা প্রভাবিত হয় না (R04)
  const fetchAggregates = useCallback(async () => {
    if (!userData?.madrasahId) return;
    const mid = userData.madrasahId;
    try {
      const [roomCount, totalCapacity, totalOccupied, totalBazaar] = await Promise.all([
        getAggregateCount(db, 'hostel_rooms', mid),
        getAggregateSum(db, 'hostel_rooms', mid, 'capacity'),
        getAggregateSum(db, 'hostel_rooms', mid, 'occupied'),
        getAggregateSum(db, 'hostel_bazaar_expenses', mid, 'amount'),
      ]);
      setAggTotals({
        roomCount,
        totalCapacity: totalCapacity.total,
        totalOccupied: totalOccupied.total,
        totalBazaar: totalBazaar.total,
      });
    } finally { setAggLoaded(true); }
  }, [userData]);

  const [staticDataLoaded, setStaticDataLoaded] = useState(false);

  // একবার — আবাসিক ছাত্র Roster (দৈনিক হাজিরার জন্য সবাইকে একসাথে দরকার)
  const fetchStaticData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    const mid = userData.madrasahId;
    try {
      const studentsSnap = await getDocs(query(collection(db, 'students'), where('madrasahId', '==', mid), where('status', '==', 'active')));
      const allStudents = studentsSnap.docs.map(d => ({ id: d.id, ...d.data() })) as HostelStudent[];
      setHostelStudents(allStudents.filter(s => s.roomId));
    } finally { setStaticDataLoaded(true); }
  }, [userData]);

  // T33 boarding_categories — প্রতিটি ক্যাটাগরি আলাদা Document (Classes/Sections প্যাটার্ন)
  const [categoriesLoaded, setCategoriesLoaded] = useState(false);
  const fetchBoardingCategories = useCallback(async () => {
    if (!userData?.madrasahId) return;
    const mid = userData.madrasahId;
    try {
      const snap = await getDocs(query(
        collection(db, COLLECTIONS.BOARDING_CATEGORIES),
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
      ));
      setBoardingCategories(
        snap.docs.map(d => ({ id: d.id, madrasahId: mid, name: d.data().name, status: 'active' }))
          .sort((a, b) => a.name.localeCompare(b.name, 'bn'))
      );
    } finally { setCategoriesLoaded(true); }
  }, [userData]);

  // Rooms Tab — cursor pagination, roomNumber ধরে সাজানো
  const fetchRooms = useCallback(async (targetPageIndex: number = 0, cursors: Cursors = roomsCursors) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;
      const baseQuery = [
        collection(db, 'hostel_rooms'),
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
        orderBy('roomNumber', 'asc'),
      ] as const;
      const q = cursor ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE)) : query(...baseQuery, limit(PAGE_SIZE));
      const snap = await getDocs(q);
      setRooms(snap.docs.map(d => ({ id: d.id, ...d.data() })) as Room[]);
      setRoomsHasNext(snap.docs.length === PAGE_SIZE);
      const lastDoc = snap.docs[snap.docs.length - 1] || null;
      setRoomsCursors(prev => { const next = [...prev]; next[targetPageIndex + 1] = lastDoc; return next; });
      setRoomsPageIndex(targetPageIndex);
    } finally { setFetching(false); }
  }, [userData?.madrasahId, showToast]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bazaar Tab — cursor pagination, date desc ধরে সাজানো
  const fetchBazaar = useCallback(async (targetPageIndex: number = 0, cursors: Cursors = bazaarCursors) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;
      const baseQuery = [
        collection(db, 'hostel_bazaar_expenses'),
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
        orderBy('date', 'desc'),
      ] as const;
      const q = cursor ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE)) : query(...baseQuery, limit(PAGE_SIZE));
      const snap = await getDocs(q);
      setBazaarExpenses(snap.docs.map(d => ({ id: d.id, ...d.data() })) as BazaarExpense[]);
      setBazaarHasNext(snap.docs.length === PAGE_SIZE);
      const lastDoc = snap.docs[snap.docs.length - 1] || null;
      setBazaarCursors(prev => { const next = [...prev]; next[targetPageIndex + 1] = lastDoc; return next; });
      setBazaarPageIndex(targetPageIndex);
    } finally { setFetching(false); }
  }, [userData?.madrasahId, showToast]); // eslint-disable-line react-hooks/exhaustive-deps

  // Server-side prefix Search — Rooms (roomNumber) ও Bazaar (category)।
  // বাজারের "বিবরণ" ফ্রি-টেক্সট বলে prefix search-এ শুধু শুরুর word ধরবে (Firestore-এর
  // সীমাবদ্ধতা — full-text search করতে হলে Algolia/Typesense-এর মতো আলাদা সার্ভিস লাগবে),
  // তাই category-প্রিফিক্স সার্চের সাথে বর্তমান পাতার description-ম্যাচও merge করা হয়েছে।
  useEffect(() => {
    const runSearch = async () => {
      if (!userData?.madrasahId || !debouncedSearch) {
        setRoomSearchResults(null);
        setBazaarSearchResults(null);
        return;
      }
      setSearchingHostel(true);
      try {
        const mid = userData.madrasahId;
        const term = debouncedSearch;
        const endTerm = term + '\uf8ff';
        const SEARCH_LIMIT = 30;

        if (activeTab === 'rooms') {
          const constraints: QueryConstraint[] = [
            where('madrasahId', '==', mid),
            where('status', '==', 'active'),
            orderBy('roomNumber'), startAt(term), endAt(endTerm), limit(SEARCH_LIMIT),
          ];
          const snap = await getDocs(query(collection(db, 'hostel_rooms'), ...constraints));
          setRoomSearchResults(snap.docs.map(d => ({ id: d.id, ...d.data() })) as Room[]);
        } else if (activeTab === 'bazaar') {
          const constraints: QueryConstraint[] = [
            where('madrasahId', '==', mid),
            where('status', '==', 'active'),
            orderBy('category'), startAt(term), endAt(endTerm), limit(SEARCH_LIMIT),
          ];
          const snap = await getDocs(query(collection(db, 'hostel_bazaar_expenses'), ...constraints));
          const byCategory = snap.docs.map(d => ({ id: d.id, ...d.data() })) as BazaarExpense[];
          // বর্তমান পাতার description-ম্যাচ merge (Firestore prefix-search বিবরণে কাজ করে না বলে)
          const byDescriptionOnPage = bazaarExpenses.filter(b =>
            b.description?.toLowerCase().includes(term.toLowerCase())
          );
          const merged = new Map<string, BazaarExpense>();
          [...byCategory, ...byDescriptionOnPage].forEach(b => merged.set(b.id!, b));
          setBazaarSearchResults(Array.from(merged.values()));
        }
      } catch (e) {
        console.error(e);
        showToast('error', t('loadError'));
      } finally {
        setSearchingHostel(false);
      }
    };
    runSearch();
  }, [debouncedSearch, activeTab, userData?.madrasahId]); // eslint-disable-line react-hooks/exhaustive-deps


  const fetchAttendance = useCallback(async () => {
    if (!userData?.madrasahId || hostelStudents.length === 0) return;
    const mid = userData.madrasahId;
    try {
      const snap = await getDocs(query(
        collection(db, 'hostel_attendance'),
        where('madrasahId', '==', mid),
        where('date', '==', attDate),
        where('status', '==', 'active')
      ));
      const attMap: Record<string, HostelAttendance> = {};
      snap.docs.forEach(d => {
        const data = d.data() as HostelAttendance;
        attMap[data.studentId] = { id: d.id, ...data };
      });
      setAttendance(attMap);
    } finally { setAttendanceLoaded(true); }
  }, [userData?.madrasahId, attDate, hostelStudents.length]);

  useEffect(() => {
    fetchStaticData().catch(e => { console.error(e); showToast('error', t('loadError')); });
    fetchAggregates().catch(e => console.error('Aggregate fetch failed', e));
    fetchBoardingCategories().catch(e => console.error('Boarding categories fetch failed', e));
  }, [userData]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!userData?.madrasahId) return;
    if (activeTab === 'rooms') fetchRooms(0, [null]).catch(e => console.error(e));
    else if (activeTab === 'bazaar') fetchBazaar(0, [null]).catch(e => console.error(e));
  }, [userData?.madrasahId, activeTab]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (activeTab === 'attendance') fetchAttendance().catch(e => console.error(e)); }, [activeTab, attDate, fetchAttendance]);

  const goToNextPage = () => {
    if (activeTab === 'rooms' && roomsHasNext) fetchRooms(roomsPageIndex + 1, roomsCursors).catch(e => console.error(e));
    else if (activeTab === 'bazaar' && bazaarHasNext) fetchBazaar(bazaarPageIndex + 1, bazaarCursors).catch(e => console.error(e));
  };
  const goToPrevPage = () => {
    if (activeTab === 'rooms' && roomsPageIndex > 0) fetchRooms(roomsPageIndex - 1, roomsCursors).catch(e => console.error(e));
    else if (activeTab === 'bazaar' && bazaarPageIndex > 0) fetchBazaar(bazaarPageIndex - 1, bazaarCursors).catch(e => console.error(e));
  };

  // Save Room
  const saveRoom = async () => {
    if (!roomForm.roomNumber.trim()) { showToast('error', t('roomNumberRequiredToast')); return; }
    if (!userData?.madrasahId) return;
    try {
      const data = {
        ...roomForm,
        occupied: editingRoom?.occupied || 0,
        madrasahId: userData.madrasahId,
        status: 'active',
        updatedAt: serverTimestamp(),
        updatedBy: userData.id,
      };
      if (editingRoom?.id) {
        await updateDoc(doc(db, 'hostel_rooms', editingRoom.id), data);
        showToast('success', t('roomUpdated'));
      } else {
        await addDoc(collection(db, 'hostel_rooms'), {
          ...data, createdAt: serverTimestamp(), createdBy: userData.id
        });
        showToast('success', t('roomAdded'));
      }
      setShowRoomForm(false);
      setEditingRoom(null);
      setRoomForm({ roomNumber: '', floor: t('defaultFloorLabel'), capacity: 4, roomType: 'general' });
      fetchAggregates().catch(e => console.error(e));
      fetchRooms(0, [null]).catch(e => console.error(e));
    } catch (e) { console.error(e); showToast('error', t('saveFailed')); }
    finally { setSaving(false); }
  };

  // Save Hostel Attendance (T41 — Blueprint §M17)
  const saveAttendance = async () => {
    if (!userData?.madrasahId || hostelStudents.length === 0) return;
    try {
      const mid = userData.madrasahId;
      const batch = writeBatch(db);

      hostelStudents.forEach(student => {
        const att = attendance[student.id] || {
          studentId: student.id,
          date: attDate,
          presenceStatus: 'present' as const,
          mealBreakfast: true,
          mealLunch: true,
          mealDinner: true,
          madrasahId: mid,
          status: 'active',
        };
        // T41 Hostel Attendance — সম্পূর্ণ আলাদা collection
        const docRef = doc(db, 'hostel_attendance', `HATT_${student.id}_${attDate}`);
        batch.set(docRef, {
          ...att,
          updatedAt: serverTimestamp(),
          updatedBy: userData.id,
          createdAt: serverTimestamp(),
          createdBy: userData.id,
        }, { merge: true });
      });

      await batch.commit();
      showToast('success', t('attendanceSaved', { date: attDate }));
      fetchAttendance().catch(e => console.error(e));
    } catch (e) { console.error(e); showToast('error', t('attendanceSaveFailed')); }
    finally { setSaving(false); }
  };

  // Save Bazaar Expense (T40 → T33 categories)
  const saveBazaar = async () => {
    if (!bazaarForm.category || !bazaarForm.amount) { showToast('error', t('categoryAmountRequired')); return; }
    if (!userData?.madrasahId) return;
    try {
      await addDoc(collection(db, 'hostel_bazaar_expenses'), {
        ...bazaarForm,
        amount: parseFloat(bazaarForm.amount),
        madrasahId: userData.madrasahId,
        // Blueprint §M17: Category → T33 boarding_categories (T28 T06 নয়)
        status: 'active',
        createdAt: serverTimestamp(),
        createdBy: userData.id,
        updatedAt: serverTimestamp(),
        updatedBy: userData.id,
      });
      showToast('success', t('bazaarSaved'));
      setShowBazaarForm(false);
      setBazaarForm({ date: today, category: '', description: '', amount: '', paidBy: '' });
      fetchAggregates().catch(e => console.error(e));
      fetchBazaar(0, [null]).catch(e => console.error(e));
    } catch (e) { console.error(e); showToast('error', t('saveFailed')); }
    finally { setSaving(false); }
  };

  // T33 boarding_categories — Add / Delete (প্রতি ক্যাটাগরি আলাদা Document)
  const addBoardingCategory = async (name: string) => {
    if (!userData?.madrasahId || !name.trim()) return;
    setCategoryBusy(true);
    try {
      await addDoc(collection(db, COLLECTIONS.BOARDING_CATEGORIES), {
        madrasahId: userData.madrasahId,
        name: name.trim(),
        status: 'active',
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        createdBy: userData.id, updatedBy: userData.id,
      });
      setNewCategoryName('');
      await fetchBoardingCategories();
    } catch (e) { console.error(e); showToast('error', t('saveFailed')); }
    finally { setCategoryBusy(false); }
  };

  const seedDefaultCategories = async () => {
    if (!userData?.madrasahId) return;
    setCategoryBusy(true);
    try {
      const batch = writeBatch(db);
      DEFAULT_BOARDING_CATEGORY_KEYS.forEach(key => {
        const ref = doc(collection(db, COLLECTIONS.BOARDING_CATEGORIES));
        batch.set(ref, {
          madrasahId: userData.madrasahId, name: t(`defaultCategories.${key}`), status: 'active',
          createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
          createdBy: userData.id, updatedBy: userData.id,
        });
      });
      await batch.commit();
      await fetchBoardingCategories();
      showToast('success', t('categoriesAdded'));
    } catch (e) { console.error(e); showToast('error', t('saveFailed')); }
    finally { setCategoryBusy(false); }
  };

  const deleteBoardingCategory = async (id: string) => {
    if (!userData?.id) return;
    setCategoryBusy(true);
    try {
      await updateDoc(doc(db, COLLECTIONS.BOARDING_CATEGORIES, id), {
        status: 'deleted', updatedAt: serverTimestamp(), updatedBy: userData.id,
      });
      await fetchBoardingCategories();
    } catch (e) { console.error(e); showToast('error', t('deleteFailed')); }
    finally { setCategoryBusy(false); }
  };


  // Room delete — non-financial entity, plain soft-delete সঠিক (Blueprint R02)
  const handleDeleteRoom = async () => {
    if (!deleteId) return;
    try {
      await updateDoc(doc(db, 'hostel_rooms', deleteId), {
        status: 'deleted', updatedAt: serverTimestamp(), updatedBy: userData?.id,
      });
      showToast('success', t('deleted'));
      setDeleteId(null);
      fetchAggregates().catch(e => console.error(e));
      fetchRooms(0, [null]).catch(e => console.error(e));
    } catch (e) { console.error(e); showToast('error', t('deleteFailed')); }
  };

  // বাগ ফিক্স (Audit finding — HIGH) — hostel_bazaar_expenses একটা financial
  // entry (T40, Hostel Fund Balance-এর অংশ — Blueprint §৮.২), কিন্তু আগে এটা
  // plain status:'deleted' দিয়ে "মুছে" ফেলা হতো — কোনো reversal counter-entry,
  // originalEntryId, বা password re-confirm ছাড়াই। ঠিক fees.tsx-এর মতো একই
  // R08 লঙ্ঘন (delete নয়, reversal counter-entry বাধ্যতামূলক) — এখন সেই একই
  // pattern এখানেও প্রয়োগ করা হলো।
  const handleVoidBazaarExpense = async () => {
    if (!deleteId || !userData?.id || !userData?.madrasahId || !user?.email) return;
    if (!voidReason.trim()) { showToast('error', t('voidReasonRequired')); return; }
    setVoiding(true);
    try {
      // Password re-confirm — Supplement v1.1 §৪.৭
      const credential = EmailAuthProvider.credential(user.email, voidPassword);
      await reauthenticateWithCredential(user, credential);

      const source = bazaarSearchResults || bazaarExpenses;
      const original = source.find(b => b.id === deleteId);
      if (!original) { showToast('error', t('deleteFailed')); setVoiding(false); return; }

      const expenseRef = doc(db, 'hostel_bazaar_expenses', deleteId);
      const reversalRef = doc(collection(db, 'hostel_bazaar_expenses'));

      await runTransaction(db, async (transaction) => {
        const existing = await transaction.get(expenseRef);
        if (!existing.exists()) throw new Error('NOT_FOUND');
        if (existing.data()?.isVoided) throw new Error('ALREADY_VOIDED');

        // লাল Counter-entry — originalEntryId বাধ্যতামূলক, ঋণাত্মক amount
        transaction.set(reversalRef, {
          date: original.date,
          category: original.category,
          description: original.description,
          amount: -Math.abs(original.amount || 0),
          paidBy: original.paidBy,
          entryKind: 'reversal',
          originalEntryId: deleteId,
          madrasahId: userData.madrasahId,
          status: 'active',
          createdAt: serverTimestamp(),
          createdBy: userData.id,
          updatedAt: serverTimestamp(),
          updatedBy: userData.id,
        });

        // মূল entry-তে isVoided flag — status অপরিবর্তিত (Delete নয়)
        transaction.update(expenseRef, {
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
        action: 'hostel_bazaar_expense_voided',
        severity: 'warning',
        performedBy: userData.id,
        targetCollection: 'hostel_bazaar_expenses',
        targetId: deleteId,
        details: { reason: voidReason.trim(), approvedByRole: userData.role },
      });

      showToast('success', t('voidedSuccess'));
      setDeleteId(null);
      setVoidReason('');
      setVoidPassword('');
      fetchAggregates().catch(e => console.error(e));
      fetchBazaar(0, [null]).catch(e => console.error(e));
    } catch (e) {
      const code = (e as { code?: string })?.code;
      const msg = (e as { message?: string })?.message;
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        showToast('error', t('errorWrongPassword'));
        setVoidPassword('');
      } else if (msg === 'ALREADY_VOIDED') {
        showToast('error', t('errorAlreadyVoided'));
        setDeleteId(null);
      } else {
        console.error(e);
        showToast('error', t('deleteFailed'));
        setDeleteId(null);
      }
    } finally {
      setVoiding(false);
    }
  };

  // Attendance helpers
  const togglePresence = (studentId: string) => {
    setAttendance(prev => ({
      ...prev,
      [studentId]: {
        ...prev[studentId],
        studentId,
        date: attDate,
        madrasahId: userData?.madrasahId || '',
        status: 'active',
        presenceStatus: prev[studentId]?.presenceStatus === 'present' ? 'absent' : 'present',
        mealBreakfast: prev[studentId]?.mealBreakfast ?? true,
        mealLunch: prev[studentId]?.mealLunch ?? true,
        mealDinner: prev[studentId]?.mealDinner ?? true,
      }
    }));
  };

  const toggleMeal = (studentId: string, meal: 'mealBreakfast' | 'mealLunch' | 'mealDinner') => {
    setAttendance(prev => ({
      ...prev,
      [studentId]: {
        ...prev[studentId],
        studentId,
        date: attDate,
        madrasahId: userData?.madrasahId || '',
        status: 'active',
        presenceStatus: prev[studentId]?.presenceStatus ?? 'present',
        mealBreakfast: prev[studentId]?.mealBreakfast ?? true,
        mealLunch: prev[studentId]?.mealLunch ?? true,
        mealDinner: prev[studentId]?.mealDinner ?? true,
        [meal]: !(prev[studentId]?.[meal] ?? true),
      }
    }));
  };

  // Stats
  const attList = Object.values(attendance);
  const mealStats = {
    breakfast: attList.filter(a => a.mealBreakfast && a.presenceStatus === 'present').length,
    lunch: attList.filter(a => a.mealLunch && a.presenceStatus === 'present').length,
    dinner: attList.filter(a => a.mealDinner && a.presenceStatus === 'present').length,
  };

  const isSearchMode = debouncedSearch.length > 0;
  const filteredRooms = isSearchMode ? (roomSearchResults ?? []) : rooms;
  const filteredBazaar = isSearchMode ? (bazaarSearchResults ?? []) : bazaarExpenses;

  if (loading) return <DashboardLayout><div className="text-center py-20 text-gray-400">{tc('loading')}</div></DashboardLayout>;

  const tabs: { id: TabType; label: string; icon: React.ReactNode }[] = [
    { id: 'rooms', label: t('tabRooms'), icon: <Bed size={16} /> },
    { id: 'attendance', label: t('tabAttendance'), icon: <Users size={16} /> },
    { id: 'meals', label: t('tabMeals'), icon: <UtensilsCrossed size={16} /> },
    { id: 'bazaar', label: t('tabBazaar'), icon: <ShoppingCart size={16} /> },
  ];

  const showPagination = (activeTab === 'rooms' || activeTab === 'bazaar') && !isSearchMode;
  const currentPageIndex = activeTab === 'rooms' ? roomsPageIndex : bazaarPageIndex;
  const currentHasNext = activeTab === 'rooms' ? roomsHasNext : bazaarHasNext;
  const currentPageCount = activeTab === 'rooms' ? rooms.length : bazaarExpenses.length;

  return (
    <DashboardLayout>
      <div className="space-y-5">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-[#1B4F72] rounded-xl flex items-center justify-center">
              <Building2 size={20} className="text-white" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-gray-900">{t('title')}</h1>
              <p className="text-xs text-gray-500">{t('subtitle')}</p>
            </div>
          </div>
        </div>

        {/* Summary Cards — Server-side Aggregation Query (R04), pagination-নিরপেক্ষ */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: t('statTotalRooms'), value: aggLoaded ? aggTotals.roomCount : '…', color: 'bg-blue-500', icon: <Bed size={18} /> },
            { label: t('statResidentStudents'), value: hostelStudents.length, color: 'bg-green-500', icon: <Users size={18} /> },
            { label: t('statTotalSeats'), value: aggLoaded ? aggTotals.totalCapacity : '…', color: 'bg-purple-500', icon: <Building2 size={18} /> },
            { label: t('statTotalBazaar'), value: aggLoaded ? `৳${aggTotals.totalBazaar.toLocaleString()}` : '…', color: 'bg-orange-500', icon: <ShoppingCart size={18} /> },
          ].map((card, i) => (
            <div key={i} className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
              <div className={`w-9 h-9 ${card.color} rounded-lg flex items-center justify-center text-white mb-2`}>
                {card.icon}
              </div>
              <p className="text-xl font-bold text-gray-900">{card.value}</p>
              <p className="text-xs text-gray-500">{card.label}</p>
            </div>
          ))}
        </div>

        {/* Tabs */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="flex border-b border-gray-100 overflow-x-auto">
            {tabs.map(tab => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-4 py-3 text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
                  activeTab === tab.id
                    ? 'border-[#1B4F72] text-[#1B4F72]'
                    : 'border-transparent text-gray-500 hover:text-gray-700'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>

          <div className="p-4">
            {/* ===== ROOMS TAB ===== */}
            {activeTab === 'rooms' && (
              <div className="space-y-4">
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                      placeholder={t('searchRoomPlaceholder')}
                      value={searchTerm}
                      onChange={e => setSearchTerm(e.target.value)}
                    />
                  </div>
                  {hasRole('madrasa_admin', 'principal', 'hostel_manager') && (
                    <button
                      onClick={() => { setEditingRoom(null); setRoomForm({ roomNumber: '', floor: t('floor1'), capacity: 4, roomType: 'general' }); setShowRoomForm(true); }}
                      className="flex items-center gap-2 px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154060] transition-colors"
                    >
                      <Plus size={16} /> {t('newRoom')}
                    </button>
                  )}
                </div>

                {fetching || (isSearchMode && searchingHostel) ? (
                  <div className="text-center py-10 text-gray-400">{tc('loading')}</div>
                ) : filteredRooms.length === 0 ? (
                  <EmptyState icon={Bed} title={t('noRooms')} description={t('addNewRoomHint')} compact />
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {filteredRooms.map(room => (
                      <div key={room.id} className="border border-gray-200 rounded-xl p-4 hover:shadow-sm transition-shadow">
                        <div className="flex items-start justify-between mb-3">
                          <div>
                            <p className="font-semibold text-gray-900">{t('roomLabel', { number: room.roomNumber })}</p>
                            <p className="text-xs text-gray-500">{room.floor} • {ROOM_TYPE_LABELS[room.roomType]}</p>
                          </div>
                          <span className={`text-xs px-2 py-1 rounded-full font-medium ${
                            room.occupied >= room.capacity ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'
                          }`}>
                            {room.occupied}/{room.capacity} {t('seats')}
                          </span>
                        </div>
                        <div className="w-full bg-gray-100 rounded-full h-2 mb-3">
                          <div
                            className={`h-2 rounded-full transition-all ${room.occupied >= room.capacity ? 'bg-red-500' : 'bg-green-500'}`}
                            style={{ width: `${Math.min(100, (room.occupied / room.capacity) * 100)}%` }}
                          />
                        </div>
                        <div className="flex gap-2">
                          <button
                            onClick={() => { setEditingRoom(room); setRoomForm({ roomNumber: room.roomNumber, floor: room.floor, capacity: room.capacity, roomType: room.roomType }); setShowRoomForm(true); }}
                            className="flex-1 text-xs py-1.5 border border-gray-200 rounded-lg text-gray-600 hover:bg-gray-50 flex items-center justify-center gap-1"
                          >
                            <Edit2 size={12} /> {tc('edit')}
                          </button>
                          <button
                            onClick={() => { setDeleteId(room.id!); setDeletingType('room'); }}
                            className="flex-1 text-xs py-1.5 border border-red-200 rounded-lg text-red-600 hover:bg-red-50 flex items-center justify-center gap-1"
                          >
                            <Trash2 size={12} /> {tc('delete')}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* ===== ATTENDANCE TAB ===== */}
            {activeTab === 'attendance' && (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center justify-between">
                  <div className="flex items-center gap-2">
                    <label className="text-sm font-medium text-gray-700">{t('dateLabel')}</label>
                    <input
                      type="date"
                      value={attDate}
                      onChange={e => setAttDate(e.target.value)}
                      className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                    />
                  </div>
                  <button
                    onClick={saveAttendance}
                    disabled={saving || hostelStudents.length === 0}
                    className="flex items-center gap-2 px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154060] disabled:opacity-50"
                  >
                    {saving ? tc('saving') : `💾 ${t('saveAttendance')}`}
                  </button>
                </div>

                {!staticDataLoaded ? (
                  <div className="text-center py-10 text-gray-400 animate-pulse">{tc('loading')}</div>
                ) : hostelStudents.length === 0 ? (
                  <EmptyState icon={Users} title={t('noResidentStudents')} description={t('assignRoomHint')} compact />
                ) : !attendanceLoaded ? (
                  <div className="text-center py-10 text-gray-400 animate-pulse">{tc('loading')}</div>
                ) : (
                  <div className="table-wrapper -mx-4 px-4">
                    <table className="w-full text-sm min-w-[600px]">
                      <thead>
                        <tr className="border-b border-gray-100">
                          <th className="text-left py-3 px-2 font-semibold text-gray-700 sticky left-0 z-10 bg-white">{t('studentName')}</th>
                          <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('presenceLabel')}</th>
                          <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('morning')}</th>
                          <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('noon')}</th>
                          <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('night')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {hostelStudents.map(student => {
                          const att = attendance[student.id];
                          const isPresent = att?.presenceStatus !== 'absent';
                          return (
                            <tr key={student.id} className="border-b border-gray-50 hover:bg-gray-50 group">
                              <td className="py-3 px-2 sticky left-0 z-10 bg-white group-hover:bg-gray-50">
                                <p className="font-medium text-gray-900">{student.nameBangla || student.name}</p>
                                <p className="text-xs text-gray-500">{student.className || ''}</p>
                              </td>
                              <td className="py-3 px-2 text-center">
                                <button
                                  onClick={() => togglePresence(student.id)}
                                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                                    isPresent ? 'bg-green-100 text-green-700 hover:bg-green-200' : 'bg-red-100 text-red-700 hover:bg-red-200'
                                  }`}
                                >
                                  {isPresent ? <CheckCircle size={12} /> : <XCircle size={12} />}
                                  {isPresent ? ta('present') : ta('absent')}
                                </button>
                              </td>
                              {(['mealBreakfast', 'mealLunch', 'mealDinner'] as const).map(meal => (
                                <td key={meal} className="py-3 px-2 text-center">
                                  <button
                                    onClick={() => toggleMeal(student.id, meal)}
                                    disabled={!isPresent}
                                    className={`w-8 h-8 rounded-lg transition-colors disabled:opacity-30 ${
                                      (att?.[meal] ?? true) && isPresent ? 'bg-orange-100 text-orange-600 hover:bg-orange-200' : 'bg-gray-100 text-gray-400'
                                    }`}
                                  >
                                    {(att?.[meal] ?? true) && isPresent ? '✓' : '✗'}
                                  </button>
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* ===== MEALS TAB ===== */}
            {activeTab === 'meals' && (
              <div className="space-y-4">
                <div className="flex items-center gap-2 mb-4">
                  <label className="text-sm font-medium text-gray-700">{t('dateLabel')}</label>
                  <input
                    type="date"
                    value={attDate}
                    onChange={e => setAttDate(e.target.value)}
                    className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {[
                    { label: ta('breakfast'), count: mealStats.breakfast, icon: '🌅', color: 'bg-yellow-50 border-yellow-200' },
                    { label: ta('lunch'), count: mealStats.lunch, icon: '☀️', color: 'bg-orange-50 border-orange-200' },
                    { label: ta('dinner'), count: mealStats.dinner, icon: '🌙', color: 'bg-blue-50 border-blue-200' },
                  ].map((meal, i) => (
                    <div key={i} className={`border rounded-xl p-5 text-center ${meal.color}`}>
                      <div className="text-3xl mb-2">{meal.icon}</div>
                      <p className="text-3xl font-bold text-gray-900">{meal.count}</p>
                      <p className="text-sm text-gray-600 mt-1">{meal.label}</p>
                      <p className="text-xs text-gray-400 mt-1">{t('personsSuffix')}</p>
                    </div>
                  ))}
                </div>

                <div className="bg-gray-50 rounded-xl p-4">
                  <div className="flex items-center gap-2 mb-3">
                    <BarChart2 size={16} className="text-gray-600" />
                    <h3 className="text-sm font-semibold text-gray-700">{t('mealSummaryTitle', { date: attDate })}</h3>
                  </div>
                  <p className="text-sm text-gray-600">
                    {t('totalResident')}: <strong>{hostelStudents.length} {t('personsSuffix')}</strong> |
                    {t('present')}: <strong>{attList.filter(a => a.presenceStatus === 'present').length} {t('personsSuffix')}</strong>
                  </p>
                  {hostelStudents.length === 0 && (
                    <p className="text-xs text-gray-400 mt-2">{t('goToAttendanceHint')}</p>
                  )}
                </div>
              </div>
            )}

            {/* ===== BAZAAR TAB ===== */}
            {activeTab === 'bazaar' && (
              <div className="space-y-4">
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                      placeholder={t('searchBazaarPlaceholder')}
                      value={searchTerm}
                      onChange={e => setSearchTerm(e.target.value)}
                    />
                  </div>
                  {hasRole('madrasa_admin', 'principal', 'hostel_manager', 'accountant') && (
                    <button
                      onClick={() => setShowBazaarForm(true)}
                      className="flex items-center gap-2 px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154060]"
                    >
                      <Plus size={16} /> {t('addExpense')}
                    </button>
                  )}
                </div>

                <div className="bg-orange-50 border border-orange-200 rounded-xl p-4 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <ShoppingCart size={20} className="text-orange-600" />
                    <div>
                      <p className="text-sm font-medium text-orange-800">{t('totalBazaarExpense')}</p>
                      <p className="text-xs text-orange-600">T40 Hostel Bazaar Expenses (T33 Category)</p>
                    </div>
                  </div>
                  <p className="text-2xl font-bold text-orange-700">৳{aggTotals.totalBazaar.toLocaleString()}</p>
                </div>

                {fetching || (isSearchMode && searchingHostel) ? (
                  <div className="text-center py-10 text-gray-400">{tc('loading')}</div>
                ) : filteredBazaar.length === 0 ? (
                  <EmptyState icon={ShoppingCart} title={t('noBazaarExpense')} compact />
                ) : (
                  <div className="table-wrapper -mx-4 px-4">
                    <table className="w-full text-sm min-w-[500px]">
                      <thead>
                        <tr className="border-b border-gray-100">
                          <th className="text-left py-3 px-2 font-semibold text-gray-700 sticky left-0 z-10 bg-white">{t('dateCol')}</th>
                          <th className="text-left py-3 px-2 font-semibold text-gray-700">{t('categoryCol')}</th>
                          <th className="text-left py-3 px-2 font-semibold text-gray-700">{t('descriptionCol')}</th>
                          <th className="text-right py-3 px-2 font-semibold text-gray-700">{t('amountCol')}</th>
                          <th className="text-center py-3 px-2 font-semibold text-gray-700">{t('actionCol')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredBazaar.map(exp => (
                          <tr key={exp.id} className={`border-b border-gray-50 hover:bg-gray-50 group ${exp.isVoided ? 'opacity-60' : ''}`}>
                            <td className="py-3 px-2 text-gray-600 sticky left-0 z-10 bg-white group-hover:bg-gray-50">
                              {exp.date}
                              {exp.entryKind === 'reversal' && (
                                <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-600">{tc('delete')}</span>
                              )}
                              {exp.isVoided && (
                                <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-gray-200 text-gray-600">{t('voidedBadge')}</span>
                              )}
                            </td>
                            <td className="py-3 px-2">
                              <span className="bg-orange-100 text-orange-700 px-2 py-0.5 rounded-full text-xs">{exp.category}</span>
                            </td>
                            <td className="py-3 px-2 text-gray-700">{exp.description || '—'}</td>
                            <td className="py-3 px-2 text-right font-medium text-gray-900">৳{exp.amount.toLocaleString()}</td>
                            <td className="py-3 px-2 text-center">
                              {!exp.isVoided && exp.entryKind !== 'reversal' && (
                                <button
                                  onClick={() => { setDeleteId(exp.id!); setDeletingType('bazaar'); }}
                                  className="text-red-400 hover:text-red-600 p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center"
                                 aria-label={tc('delete')}>
                                  <Trash2 size={14} />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Pagination — Blueprint R04 (শুধু Rooms ও Bazaar Tab-এ) */}
            {showPagination && (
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

      {/* Room Form Modal */}
      {showRoomForm && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md p-6 shadow-2xl">
            <h2 className="text-lg font-bold text-gray-900 mb-4">
              {editingRoom ? t('editRoom') : t('newRoom')}
            </h2>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('roomNumberRequired')}</label>
                <input
                  className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                  placeholder={t('roomNumberPlaceholder')}
                  value={roomForm.roomNumber}
                  onChange={e => setRoomForm(p => ({ ...p, roomNumber: e.target.value }))}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('floorLabel')}</label>
                  <select
                    className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                    value={roomForm.floor}
                    onChange={e => setRoomForm(p => ({ ...p, floor: e.target.value }))}
                  >
                    {[t('floorGround'), t('floor1'), t('floor2'), t('floor3'), t('floor4')].map(f => (
                      <option key={f} value={f}>{f}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('capacityLabel')}</label>
                  <input
                    type="number"
                    min="1"
                    max="20"
                    className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                    value={roomForm.capacity}
                    onChange={e => setRoomForm(p => ({ ...p, capacity: parseInt(e.target.value) || 1 }))}
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('roomTypeLabel')}</label>
                <select
                  className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                  value={roomForm.roomType}
                  onChange={e => setRoomForm(p => ({ ...p, roomType: e.target.value as 'general' | 'special' | 'vip' }))}
                >
                  <option value="general">{t('roomTypeGeneral')}</option>
                  <option value="special">{t('roomTypeSpecial')}</option>
                  <option value="vip">{t('roomTypeVip')}</option>
                </select>
              </div>
            </div>
            <div className="flex gap-3 mt-6">
              <button
                onClick={() => { setShowRoomForm(false); setEditingRoom(null); }}
                className="flex-1 py-2.5 border border-gray-200 rounded-xl text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                {tc('cancel')}
              </button>
              <button
                onClick={saveRoom}
                disabled={saving}
                className="flex-1 py-2.5 bg-[#1B4F72] text-white rounded-xl text-sm font-medium hover:bg-[#154060] disabled:opacity-50"
              >
                {saving ? tc('saving') : tc('save')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bazaar Form Modal */}
      {showBazaarForm && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md p-6 shadow-2xl">
            <h2 className="text-lg font-bold text-gray-900 mb-4">{t('newBazaarEntry')}</h2>
            <p className="text-xs text-gray-500 mb-4 bg-orange-50 border border-orange-100 rounded-lg p-2">
              {t('bazaarNote')}
            </p>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{tc('date')} *</label>
                <input
                  type="date"
                  className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                  value={bazaarForm.date}
                  onChange={e => setBazaarForm(p => ({ ...p, date: e.target.value }))}
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-sm font-medium text-gray-700">{t('categoryBoarding')}</label>
                  <button type="button" onClick={() => setShowCategoryManager(true)} className="text-xs text-[#1B4F72] hover:underline">
                    {t('manageCategoriesLink')}
                  </button>
                </div>
                <select
                  className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                  value={bazaarForm.category}
                  onChange={e => setBazaarForm(p => ({ ...p, category: e.target.value }))}
                >
                  <option value="">{t('selectCategory')}</option>
                  {boardingCategories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                </select>
                {categoriesLoaded && boardingCategories.length === 0 && (
                  <p className="text-xs text-amber-600 mt-1">{t('noCategoriesHint')}</p>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{tc('description')}</label>
                <input
                  className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                  placeholder={t('descriptionPlaceholder')}
                  value={bazaarForm.description}
                  onChange={e => setBazaarForm(p => ({ ...p, description: e.target.value }))}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('amountTaka')}</label>
                  <input
                    type="number"
                    min="0"
                    className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                    placeholder={t('zeroPlaceholder')}
                    value={bazaarForm.amount}
                    onChange={e => setBazaarForm(p => ({ ...p, amount: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('paidBy')}</label>
                  <input
                    className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                    placeholder={t('paidByPlaceholder')}
                    value={bazaarForm.paidBy}
                    onChange={e => setBazaarForm(p => ({ ...p, paidBy: e.target.value }))}
                  />
                </div>
              </div>
            </div>
            <div className="flex gap-3 mt-6">
              <button onClick={() => setShowBazaarForm(false)} className="flex-1 py-2.5 border border-gray-200 rounded-xl text-sm font-medium text-gray-700 hover:bg-gray-50">{tc('cancel')}</button>
              <button onClick={saveBazaar} disabled={saving} className="flex-1 py-2.5 bg-[#1B4F72] text-white rounded-xl text-sm font-medium hover:bg-[#154060] disabled:opacity-50">
                {saving ? tc('saving') : tc('save')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Boarding Category Manager Modal (T33) */}
      {showCategoryManager && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-md p-6 shadow-2xl">
            <h2 className="text-lg font-bold text-gray-900 mb-4">{t('manageCategoriesTitle')}</h2>
            <div className="flex gap-2 mb-4">
              <input
                className="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20"
                placeholder={t('newCategoryPlaceholder')}
                value={newCategoryName}
                onChange={e => setNewCategoryName(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && newCategoryName.trim()) addBoardingCategory(newCategoryName); }}
              />
              <button
                onClick={() => addBoardingCategory(newCategoryName)}
                disabled={categoryBusy || !newCategoryName.trim()}
                className="px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154060] disabled:opacity-50"
              >
                {tc('add')}
              </button>
            </div>

            {categoriesLoaded && boardingCategories.length === 0 ? (
              <div className="text-center py-4">
                <p className="text-xs text-gray-400 mb-3">{t('noCategoriesHint')}</p>
                <button onClick={seedDefaultCategories} disabled={categoryBusy}
                  className="text-sm px-4 py-2 border border-[#1B4F72] text-[#1B4F72] rounded-lg hover:bg-[#1B4F72]/5 disabled:opacity-50">
                  {t('seedDefaultCategoriesButton')}
                </button>
              </div>
            ) : (
              <div className="space-y-1.5 max-h-64 overflow-y-auto">
                {boardingCategories.map(c => (
                  <div key={c.id} className="flex items-center justify-between p-2.5 bg-gray-50 rounded-lg">
                    <span className="text-sm font-medium text-gray-800">{c.name}</span>
                    <button onClick={() => deleteBoardingCategory(c.id)} disabled={categoryBusy} className="text-gray-400 hover:text-red-500 transition-colors p-2.5 -m-2.5" aria-label={tc('delete')}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex gap-3 mt-6">
              <button onClick={() => setShowCategoryManager(false)} className="flex-1 py-2.5 border border-gray-200 rounded-xl text-sm font-medium text-gray-700 hover:bg-gray-50">
                {tc('close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirm — Room (non-financial, plain soft-delete সঠিক) */}
      <ConfirmDialog
        isOpen={!!deleteId && deletingType === 'room'}
        title={tc('confirmDelete')}
        message={t('deleteConfirmMessage')}
        confirmLabel={tc('yes') + ', ' + tc('delete')}
        onConfirm={handleDeleteRoom}
        onCancel={() => setDeleteId(null)}
        variant="danger"
      />

      {/* Void Confirm — Bazaar Expense (financial entry, R08 reversal counter-entry + password) */}
      {deleteId && deletingType === 'bazaar' && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6">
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
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500/30 focus:border-red-500"
                placeholder={t('voidReasonPlaceholder')}
              />
            </div>
            <div className="mb-4">
              <label className="block text-sm font-medium text-gray-700 mb-1">{t('voidPasswordFieldLabel')}</label>
              <PasswordInput
                required
                value={voidPassword}
                onChange={setVoidPassword}
                inputClassName="w-full border border-gray-300 rounded-lg px-3 py-2 pr-11 text-sm focus:outline-none focus:ring-2 focus:ring-red-500/30 focus:border-red-500"
              />
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => { setDeleteId(null); setVoidReason(''); setVoidPassword(''); }}
                className="flex-1 py-2 border border-gray-300 rounded-lg text-sm"
              >
                {tc('close')}
              </button>
              <button
                onClick={handleVoidBazaarExpense}
                disabled={voiding || !voidReason.trim() || !voidPassword.trim()}
                className="flex-1 py-2 bg-red-600 text-white rounded-lg text-sm font-medium disabled:opacity-50 hover:bg-red-700"
              >
                {t('voidConfirmButton')}
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
