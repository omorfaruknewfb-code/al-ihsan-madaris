'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, addDoc, doc, updateDoc,
  query, where, orderBy, limit, startAfter, startAt, endAt, serverTimestamp, getCountFromServer,
  type QueryConstraint, type QueryDocumentSnapshot, type DocumentData
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import { Plus, Search, Users, Edit2, Trash2, ChevronLeft, ChevronRight } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';

// Blueprint R04 — Server-side Pagination, সর্বোচ্চ ৫০টি Record per page, cursor-based
const PAGE_SIZE = 50;

interface Teacher {
  id?: string;
  name: string;
  nameBangla: string;
  designation: string;
  subject: string;
  phoneNumber: string;
  email: string;
  address: string;
  joiningDate: string;
  salary: number;
  madrasahId: string;
  status: string; // active | inactive | deleted — Blueprint R01
  createdAt: unknown;
}

export default function TeachersPage() {
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();
  const t = useTranslations('teacher');
  const tc = useTranslations('common');

  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [fetching, setFetching] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [searchResults, setSearchResults] = useState<Teacher[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchCapped, setSearchCapped] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [saving, setSaving] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchTerm.trim()), 400);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  // Pagination — Blueprint R04
  const [pageCursors, setPageCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [totalCount, setTotalCount] = useState(0);

  const emptyForm = {
    name: '', nameBangla: '', designation: '', subject: '',
    phoneNumber: '', email: '', address: '',
    joiningDate: new Date().toISOString().split('T')[0],
    salary: 0, status: 'active',
  };
  const [form, setForm] = useState(emptyForm);

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin', 'principal')) {
      router.push('/dashboard');
    }
  }, [loading, hasRole, router]);

  const fetchData = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = pageCursors) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;

      const baseQuery = [
        collection(db, 'teachers'),
        where('madrasahId', '==', mid),
        where('status', '==', 'active'), // Blueprint R02 — সব query-তে status filter বাধ্যতামূলক
        orderBy('nameBangla'),
      ] as const;

      const teacherQuery = cursor
        ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE))
        : query(...baseQuery, limit(PAGE_SIZE));

      const [teacherSnap, countSnap] = await Promise.all([
        getDocs(teacherQuery),
        getCountFromServer(query(collection(db, 'teachers'), where('madrasahId', '==', mid), where('status', '==', 'active'))),
      ]);

      setTeachers(teacherSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Teacher[]);
      setTotalCount(countSnap.data().count);
      setHasNextPage(teacherSnap.docs.length === PAGE_SIZE);

      const lastDoc = teacherSnap.docs[teacherSnap.docs.length - 1] || null;
      setPageCursors(prev => {
        const next = [...prev];
        next[targetPageIndex + 1] = lastDoc;
        return next;
      });
      setPageIndex(targetPageIndex);
    } finally { setFetching(false); }
  }, [userData?.madrasahId, pageCursors]);

  useEffect(() => {
    if (userData?.madrasahId) fetchData(0, [null]).catch(e => { console.error(e); showToast('error', t('errorLoadFailed')); });
  }, [userData?.madrasahId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Server-side Search — পুরো মাদ্রাসার সব শিক্ষকের মধ্যে খোঁজে (শুধু বর্তমান পাতায় নয়) ──
  // নাম (nameBangla) ও ফোন নম্বর — দুটোতে আলাদা prefix-range query চালিয়ে merge করা হয়েছে।
  // (Firestore-এ native OR/substring search নেই তাই বিষয় (subject) দিয়ে সার্চ এই সংস্করণে বাদ)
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
          getDocs(query(collection(db, 'teachers'), ...nameConstraints)),
          getDocs(query(collection(db, 'teachers'), ...phoneConstraints)),
        ]);

        const merged = new Map<string, Teacher>();
        let cappedAny = false;
        for (const snap of [nameSnap, phoneSnap]) {
          if (snap.docs.length === SEARCH_LIMIT) cappedAny = true;
          for (const d of snap.docs) merged.set(d.id, { id: d.id, ...d.data() } as Teacher);
        }
        const list = Array.from(merged.values()).sort((a, b) => (a.nameBangla || a.name).localeCompare(b.nameBangla || b.name, 'bn'));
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
  }, [debouncedSearch, userData?.madrasahId]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToNextPage = () => hasNextPage && fetchData(pageIndex + 1).catch(e => { console.error(e); showToast('error', t('errorLoadFailed')); });
  const goToPrevPage = () => pageIndex > 0 && fetchData(pageIndex - 1).catch(e => { console.error(e); showToast('error', t('errorLoadFailed')); });
  const refreshCurrentPage = () => fetchData(pageIndex).catch(e => { console.error(e); showToast('error', t('errorLoadFailed')); });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.madrasahId) return;
    if (!form.nameBangla.trim()) { showToast('error', t('errorNameBanglaRequired')); return; }
    try {
      if (editingId) {
        await updateDoc(doc(db, 'teachers', editingId), {
          ...form,
          updatedAt: serverTimestamp(),
          updatedBy: userData.id,
        });
        showToast('success', t('successUpdated'));
      } else {
        await addDoc(collection(db, 'teachers'), {
          ...form,
          madrasahId: userData.madrasahId,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdBy: userData.id,
          updatedBy: userData.id,
        });
        showToast('success', t('successAdded'));
      }
      setShowForm(false);
      setEditingId(null);
      setForm(emptyForm);
      refreshCurrentPage();
    } catch (e) { console.error(e); showToast('error', t('errorSaveFailed')); }
    finally { setSaving(false); }
  };

  const handleEdit = (t: Teacher) => {
    setForm({
      name: t.name || '', nameBangla: t.nameBangla || '',
      designation: t.designation || '', subject: t.subject || '',
      phoneNumber: t.phoneNumber || '', email: t.email || '',
      address: t.address || '', joiningDate: t.joiningDate || '',
      salary: t.salary || 0, status: t.status || 'active',
    });
    setEditingId(t.id!);
    setShowForm(true);
  };

  // Soft Delete — Blueprint R02 (Hard Delete শুধু Super Admin, T04+T38 log সহ)
  const handleDelete = async (id: string) => {
    try {
      await updateDoc(doc(db, 'teachers', id), {
        status: 'deleted', updatedAt: serverTimestamp(), updatedBy: userData?.id,
      });
      showToast('success', t('successDeleted'));
      refreshCurrentPage();
    } catch { showToast('error', t('errorDeleteFailed')); }
    finally { setDeleteId(null); }
  };

  const isSearchMode = debouncedSearch.length > 0;
  const filtered = isSearchMode ? (searchResults || []) : teachers;

  if (loading || fetching) return (
    <DashboardLayout>
      <div className="space-y-3">
        {[...Array(6)].map((_, i) => <div key={i} className="h-14 skeleton rounded-xl" />)}
      </div>
    </DashboardLayout>
  );

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{t('title')}</h1>
            <p className="text-sm text-gray-500 mt-0.5">{t('totalActiveCount', { count: totalCount, page: pageIndex + 1 })}</p>
          </div>
          <button
            onClick={() => { setForm(emptyForm); setEditingId(null); setShowForm(true); }}
            className="flex items-center gap-2 bg-[#1B4F72] text-white px-4 py-2 rounded-lg hover:bg-[#154066] text-sm font-medium"
          >
            <Plus size={16} /> {t('newTeacherShort')}
          </button>
        </div>

        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
          <div className="relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder={t('searchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
            />
          </div>
          {isSearchMode && searching && (
            <p className="text-xs text-gray-400 mt-2">{tc('loading')}</p>
          )}
          {isSearchMode && searchCapped && (
            <p className="text-xs text-amber-600 mt-2">{t('searchPageWarning')}</p>
          )}
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-100">
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-gray-50">{tc('name')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('designation')} / {t('subject')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('phone')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden lg:table-cell">{t('email')}</th>
                  <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('salary')}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-0">
                      <EmptyState icon={Users} title={isSearchMode ? t('noResults') : t('noTeachers')} compact />
                    </td>
                  </tr>
                ) : filtered.map(t => (
                  <tr key={t.id} className="hover:bg-gray-50 transition-colors group">
                    <td className="px-4 py-3 sticky left-0 z-10 bg-white group-hover:bg-gray-50">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-full bg-[#1B4F72]/10 flex items-center justify-center text-[#1B4F72] text-xs font-semibold flex-shrink-0">
                          {(t.nameBangla || t.name || '?').charAt(0)}
                        </div>
                        <p className="font-medium text-gray-900">{t.nameBangla || t.name}</p>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-gray-600 hidden sm:table-cell">
                      <span>{t.designation}</span>
                      {t.subject && <span className="text-gray-400 ml-1">/ {t.subject}</span>}
                    </td>
                    <td className="px-4 py-3 text-gray-600 hidden md:table-cell">{t.phoneNumber || '—'}</td>
                    <td className="px-4 py-3 text-gray-600 hidden lg:table-cell">{t.email || '—'}</td>
                    <td className="px-4 py-3 text-right font-semibold text-gray-900">৳{(t.salary || 0).toLocaleString()}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1 justify-end">
                        <button onClick={() => handleEdit(t)} className="p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-gray-400 hover:text-green-600 hover:bg-green-50 rounded-lg" title={tc('edit')} aria-label={tc('edit')}>
                          <Edit2 size={15} />
                        </button>
                        <button onClick={() => setDeleteId(t.id!)} className="p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg" title={tc('delete')} aria-label={tc('delete')}>
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Pagination — Blueprint R04 (search mode-এ capped flat list, cursor pagination প্রযোজ্য নয়) */}
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 text-sm">
            <span className="text-gray-500">
              {isSearchMode
                ? t('filteredResultCount', { count: filtered.length })
                : t('pageShowingCount', { page: pageIndex + 1, shown: teachers.length, total: totalCount })}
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
            )}          </div>
        </div>
      </div>

      {/* Add/Edit Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowForm(false)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="p-5 border-b border-gray-100 sticky top-0 bg-white rounded-t-xl">
              <h2 className="text-lg font-semibold text-gray-900">
                {editingId ? t('editTeacher') : t('addTeacher')}
              </h2>
            </div>
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('name')} *</label>
                  <input required value={form.nameBangla} onChange={e => setForm(p => ({ ...p, nameBangla: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" placeholder={t('nameBanglaPlaceholder')} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('nameEnglish')}</label>
                  <input value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('designation')} *</label>
                  <input required value={form.designation} onChange={e => setForm(p => ({ ...p, designation: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('subject')}</label>
                  <input value={form.subject} onChange={e => setForm(p => ({ ...p, subject: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('phone')}</label>
                  <input value={form.phoneNumber} onChange={e => setForm(p => ({ ...p, phoneNumber: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" placeholder="01XXXXXXXXX" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('email')}</label>
                  <input type="email" value={form.email} onChange={e => setForm(p => ({ ...p, email: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('address')}</label>
                  <input value={form.address} onChange={e => setForm(p => ({ ...p, address: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('joiningDate')}</label>
                  <input type="date" value={form.joiningDate} onChange={e => setForm(p => ({ ...p, joiningDate: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('salaryLabel')}</label>
                  <input type="number" min="0" value={form.salary} onChange={e => setForm(p => ({ ...p, salary: Number(e.target.value) }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
              </div>
              <div className="flex gap-3 pt-2 border-t border-gray-100">
                <button type="button" onClick={() => setShowForm(false)} className="flex-1 py-2.5 border border-gray-300 rounded-lg text-sm">{tc('cancel')}</button>
                <button type="submit" disabled={saving} className="flex-1 py-2.5 bg-[#1B4F72] text-white rounded-lg text-sm font-medium disabled:opacity-50">
                  {saving ? tc('saving') : editingId ? tc('update') : t('addSubmit')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={!!deleteId}
        title={t('deleteTeacher')}
        message={t('deleteConfirmDetail')}
        confirmLabel={`${tc('yes')}, ${tc('delete')}`}
        onConfirm={() => deleteId && handleDelete(deleteId)}
        onCancel={() => setDeleteId(null)}
      />
    </DashboardLayout>
  );
}
