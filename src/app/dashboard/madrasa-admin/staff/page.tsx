'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, addDoc, updateDoc, doc, query, where, orderBy, limit, startAfter, startAt, endAt,
  serverTimestamp, Timestamp, getCountFromServer, type QueryConstraint, type QueryDocumentSnapshot, type DocumentData
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';

// Blueprint R04 — Server-side Pagination, সর্বোচ্চ ৫০টি Record per page, cursor-based
const PAGE_SIZE = 50;

interface Staff {
  id?: string;
  madrasahId: string;
  name: string;
  nameBangla: string;
  designation: string;
  phoneNumber: string;
  salary: number;
  joiningDate: string;
  nid?: string;
  address: string;
  taskDescription?: string;
  status: 'active' | 'inactive';
  createdAt?: Timestamp;
}

// canonical stored value বাংলা থাকে (staff document-এ designation field); dropdown ও card-এ
// display-র জন্য নিচের function দিয়ে ভাষা-অনুযায়ী label দেখানো হয়
const DESIGNATIONS = ['দপ্তরি', 'পিয়ন', 'নিরাপত্তা প্রহরী', 'রাঁধুনি', 'পরিচ্ছন্নতা কর্মী', 'ড্রাইভার', 'মালী', 'অন্যান্য'];
const DESIGNATION_KEYS: Record<string, string> = {
  'দপ্তরি': 'officeAssistant', 'পিয়ন': 'peon', 'নিরাপত্তা প্রহরী': 'securityGuard',
  'রাঁধুনি': 'cook', 'পরিচ্ছন্নতা কর্মী': 'cleaner', 'ড্রাইভার': 'driver',
  'মালী': 'gardener', 'অন্যান্য': 'other',
};
function getDesignationLabel(t: (k: string) => string, bnDesignation: string): string {
  const key = DESIGNATION_KEYS[bnDesignation];
  return key ? t(`designations.${key}`) : bnDesignation;
}

export default function StaffPage() {
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const t = useTranslations('staff');
  const tc = useTranslations('common');
  const { showToast } = useToast();
  const [staffList, setStaffList] = useState<Staff[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editingStaff, setEditingStaff] = useState<Staff | null>(null);
  const [saving, setSaving] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');

  // Pagination — Blueprint R04
  const [pageCursors, setPageCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [totalCount, setTotalCount] = useState(0);
  const [fetching, setFetching] = useState(true);
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [searchResults, setSearchResults] = useState<Staff[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchCapped, setSearchCapped] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 400);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const emptyForm: Partial<Staff> = {
    name: '', nameBangla: '', designation: '', phoneNumber: '',
    salary: 0, joiningDate: new Date().toISOString().split('T')[0],
    nid: '', address: '', taskDescription: '', status: 'active',
  };
  const [formData, setFormData] = useState<Partial<Staff>>(emptyForm);

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin') && !hasRole('principal')) {
      router.push('/dashboard');
    }
  }, [userData, loading, hasRole, router]);

  const fetchStaff = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = pageCursors) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;
      const baseQuery = [
        collection(db, 'staff'),
        where('madrasahId', '==', mid),
        where('status', '==', 'active'), // Blueprint R02 — সব query-তে status filter বাধ্যতামূলক
        orderBy('nameBangla'),
      ] as const;
      const staffQuery = cursor
        ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE))
        : query(...baseQuery, limit(PAGE_SIZE));

      const [snap, countSnap] = await Promise.all([
        getDocs(staffQuery),
        getCountFromServer(query(collection(db, 'staff'), where('madrasahId', '==', mid), where('status', '==', 'active'))),
      ]);

      setStaffList(snap.docs.map(d => ({ id: d.id, ...d.data() } as Staff)));
      setTotalCount(countSnap.data().count);
      setHasNextPage(snap.docs.length === PAGE_SIZE);

      const lastDoc = snap.docs[snap.docs.length - 1] || null;
      setPageCursors(prev => {
        const next = [...prev];
        next[targetPageIndex + 1] = lastDoc;
        return next;
      });
      setPageIndex(targetPageIndex);
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, pageCursors]);

  useEffect(() => {
    if (userData?.madrasahId) fetchStaff(0, [null]).catch(e => console.error(e));
  }, [userData?.madrasahId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Server-side Search — পুরো মাদ্রাসার সব স্টাফের মধ্যে খোঁজে (শুধু বর্তমান পাতায় নয়) ──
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

        const nameConstraints: QueryConstraint[] = [
          where('madrasahId', '==', mid), where('status', '==', 'active'),
          orderBy('nameBangla'), startAt(term), endAt(term + '\uf8ff'), limit(SEARCH_LIMIT),
        ];
        const phoneConstraints: QueryConstraint[] = [
          where('madrasahId', '==', mid), where('status', '==', 'active'),
          orderBy('phoneNumber'), startAt(term), endAt(term + '\uf8ff'), limit(SEARCH_LIMIT),
        ];

        const [nameSnap, phoneSnap] = await Promise.all([
          getDocs(query(collection(db, 'staff'), ...nameConstraints)),
          getDocs(query(collection(db, 'staff'), ...phoneConstraints)),
        ]);

        const merged = new Map<string, Staff>();
        let cappedAny = false;
        for (const snap of [nameSnap, phoneSnap]) {
          if (snap.docs.length === SEARCH_LIMIT) cappedAny = true;
          for (const d of snap.docs) merged.set(d.id, { id: d.id, ...d.data() } as Staff);
        }
        const list = Array.from(merged.values()).sort((a, b) => (a.nameBangla || a.name).localeCompare(b.nameBangla || b.name, 'bn'));
        setSearchResults(list);
        setSearchCapped(cappedAny);
      } catch (e) {
        console.error(e);
        showToast('error', t('errorSearchFailed'));
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    };
    runSearch();
  }, [debouncedSearch, userData?.madrasahId]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToNextPage = () => hasNextPage && fetchStaff(pageIndex + 1).catch(e => console.error(e));
  const goToPrevPage = () => pageIndex > 0 && fetchStaff(pageIndex - 1).catch(e => console.error(e));

  const handleSubmit = async () => {
    if (!userData?.madrasahId) return;
    if (!formData.nameBangla || !formData.designation || !formData.phoneNumber) {
      alert(t('errorRequiredFields'));
      return;
    }
    try {
      const payload = {
        ...formData,
        madrasahId: userData.madrasahId,
        updatedAt: serverTimestamp(),
        updatedBy: userData.id,
      };
      if (editingStaff?.id) {
        await updateDoc(doc(db, 'staff', editingStaff.id), payload);
        showToast('success', t('successUpdated'));
      } else {
        await addDoc(collection(db, 'staff'), {
          ...payload,
          createdAt: serverTimestamp(),
          createdBy: userData.id,
        });
        showToast('success', t('successAdded'));
      }
      await fetchStaff();
      setShowForm(false);
      setEditingStaff(null);
      setFormData(emptyForm);
    } catch (e) {
      console.error(e);
      alert(t('errorSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (staff: Staff) => {
    setEditingStaff(staff);
    setFormData({ ...staff });
    setShowForm(true);
  };

  const handleToggleStatus = async (staff: Staff) => {
    if (!staff.id) return;
    const newStatus = staff.status === 'active' ? 'inactive' : 'active';
    await updateDoc(doc(db, 'staff', staff.id), { status: newStatus, updatedAt: serverTimestamp() });
    fetchStaff();
  };

  const isSearchMode = debouncedSearch.length > 0;
  const filtered = isSearchMode ? (searchResults || []) : staffList;
  const activeCount = totalCount;

  if (loading) {
    return (
      <DashboardLayout>
        <div className="min-h-[50vh] flex items-center justify-center"><div>{tc('loading')}</div></div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="space-y-5">
        {/* Page Header — অন্যান্য মডিউলের (teachers, students) সাথে সামঞ্জস্যপূর্ণ প্যাটার্ন */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{t('title')}</h1>
            <p className="text-sm text-gray-500 mt-0.5">{t('activeCountLabel', { count: activeCount })}</p>
          </div>
          <button
            onClick={() => { setShowForm(true); setEditingStaff(null); setFormData(emptyForm); }}
            className="bg-[#1B4F72] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#154066] transition-colors"
          >
            {t('newStaffButton')}
          </button>
        </div>

        {/* Search */}
        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
          <input
            type="text"
            placeholder={t('searchPlaceholder')}
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            className="w-full border border-gray-300 rounded-lg px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
          />
          {isSearchMode && searching && (
            <p className="text-xs text-gray-400 mt-2">{tc('loading')}</p>
          )}
          {isSearchMode && searchCapped && (
            <p className="text-xs text-amber-600 mt-2">{t('searchCappedNotice')}</p>
          )}
        </div>

        {/* Form Modal */}
        {showForm && (
          <div className="fixed inset-0 bg-black bg-opacity-40 flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
              <div className="p-6">
                <h2 className="text-xl font-bold text-gray-900 mb-5">
                  {editingStaff ? t('editStaff') : t('addStaff')}
                </h2>
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">{t('nameBanglaLabel')}</label>
                      <input
                        value={formData.nameBangla || ''}
                        onChange={e => setFormData(p => ({ ...p, nameBangla: e.target.value }))}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                        placeholder={t('nameBanglaPlaceholder')}
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">{t('nameEnglishLabel')}</label>
                      <input
                        value={formData.name || ''}
                        onChange={e => setFormData(p => ({ ...p, name: e.target.value }))}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                        placeholder={t('nameEnglishPlaceholder')}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('designation')} *</label>
                    <select
                      value={formData.designation || ''}
                      onChange={e => setFormData(p => ({ ...p, designation: e.target.value }))}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                    >
                      <option value="">{t('selectDesignationPlaceholder')}</option>
                      {DESIGNATIONS.map(d => <option key={d} value={d}>{getDesignationLabel(t, d)}</option>)}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">{t('phone')} *</label>
                      <input
                        value={formData.phoneNumber || ''}
                        onChange={e => setFormData(p => ({ ...p, phoneNumber: e.target.value }))}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                        placeholder="01XXXXXXXXX"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">{t('monthlySalaryLabel')}</label>
                      <input
                        type="number"
                        value={formData.salary || 0}
                        onChange={e => setFormData(p => ({ ...p, salary: Number(e.target.value) }))}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">{t('joiningDate')}</label>
                      <input
                        type="date"
                        value={formData.joiningDate || ''}
                        onChange={e => setFormData(p => ({ ...p, joiningDate: e.target.value }))}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">{t('nidLabel')}</label>
                      <input
                        value={formData.nid || ''}
                        onChange={e => setFormData(p => ({ ...p, nid: e.target.value }))}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                        placeholder={t('nidPlaceholder')}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('addressLabel')}</label>
                    <input
                      value={formData.address || ''}
                      onChange={e => setFormData(p => ({ ...p, address: e.target.value }))}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('taskDescriptionLabel')}</label>
                    <textarea
                      value={formData.taskDescription || ''}
                      onChange={e => setFormData(p => ({ ...p, taskDescription: e.target.value }))}
                      rows={2}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('statusLabel')}</label>
                    <select
                      value={formData.status || 'active'}
                      onChange={e => setFormData(p => ({ ...p, status: e.target.value as 'active' | 'inactive' }))}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm"
                    >
                      <option value="active">{t('statusActive')}</option>
                      <option value="inactive">{t('statusInactive')}</option>
                    </select>
                  </div>
                </div>
                <div className="flex gap-3 mt-6">
                  <button
                    onClick={handleSubmit}
                    disabled={saving}
                    className="flex-1 bg-[#1B4F72] text-white py-2 rounded-lg font-medium hover:bg-[#154066] disabled:opacity-50"
                  >
                    {saving ? tc('saving') : tc('save')}
                  </button>
                  <button
                    onClick={() => { setShowForm(false); setEditingStaff(null); }}
                    className="flex-1 border border-gray-300 text-gray-700 py-2 rounded-lg font-medium hover:bg-gray-50"
                  >
                    {tc('cancel')}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Staff List */}
        {filtered.length === 0 ? (
          <div className="bg-white rounded-xl border border-gray-100">
            <EmptyState title={t('noStaffMessage')} description={t('noStaffHint')} />
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {filtered.map(staff => (
              <div key={staff.id} className={`bg-white rounded-xl border p-5 shadow-sm ${staff.status === 'inactive' ? 'opacity-60' : ''}`}>
                <div className="flex items-start justify-between mb-3">
                  <div>
                    <h3 className="font-semibold text-gray-900">{staff.nameBangla || staff.name}</h3>
                    <p className="text-sm text-gray-500">{getDesignationLabel(t, staff.designation)}</p>
                  </div>
                  <span className={`text-xs px-2 py-1 rounded-full font-medium ${
                    staff.status === 'active' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'
                  }`}>
                    {staff.status === 'active' ? t('statusActive') : t('statusInactive')}
                  </span>
                </div>
                <div className="text-sm text-gray-600 space-y-1">
                  <p>📞 <a href={`tel:${staff.phoneNumber}`} className="hover:text-green-600">{staff.phoneNumber}</a></p>
                  <p>💰 {t('monthlySalaryDisplay')} ৳{staff.salary?.toLocaleString('bn-BD')}</p>
                  {staff.joiningDate && <p>📅 {t('joiningDisplay')} {new Date(staff.joiningDate).toLocaleDateString('bn-BD')}</p>}
                  {staff.taskDescription && <p className="text-xs text-gray-400">📋 {staff.taskDescription}</p>}
                </div>
                <div className="flex gap-2 mt-4">
                  <button
                    onClick={() => handleEdit(staff)}
                    className="flex-1 text-center text-sm text-[#1B4F72] border border-[#1B4F72]/30 py-2 rounded-lg hover:bg-[#1B4F72]/10"
                  >
                    {tc('edit')}
                  </button>
                  <button
                    onClick={() => handleToggleStatus(staff)}
                    className={`flex-1 text-center text-sm py-2 rounded-lg border ${
                      staff.status === 'active'
                        ? 'text-red-600 border-red-200 hover:bg-red-50'
                        : 'text-green-600 border-green-200 hover:bg-green-50'
                    }`}
                  >
                    {staff.status === 'active' ? t('deactivateButton') : t('activateButton')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Pagination — Blueprint R04 (search mode-এ capped flat list, cursor pagination প্রযোজ্য নয়) */}
        {isSearchMode ? (
          <div className="mt-4 text-sm text-gray-500">{t('filteredResultCount', { count: filtered.length })}</div>
        ) : (
          <div className="flex items-center justify-between mt-4 text-sm">
            <span className="text-gray-500">{t('pageShowingCount', { page: pageIndex + 1, shown: staffList.length, total: totalCount })}</span>
            <div className="flex gap-2">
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
    </DashboardLayout>
  );
}
