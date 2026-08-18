'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, addDoc, doc, updateDoc, query, where, orderBy, limit, startAfter,
  serverTimestamp, getCountFromServer, type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { ClipboardList, Plus, X, ChevronLeft, ChevronRight } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';

// ─── Blueprint M07/T24 — Staff Task Assignment ───
// Task Assignment: Pending / In-Progress / Done

const PAGE_SIZE = 50;

type TaskStatus = 'pending' | 'in_progress' | 'done';

interface StaffTask {
  id?: string;
  madrasahId: string;
  staffId: string;
  staffName: string;
  title: string;
  description: string;
  dueDate?: string;
  taskStatus: TaskStatus;
  status: string;
  createdAt: unknown;
  createdBy: string;
}

interface Staff { id: string; nameBangla: string; name: string; }

const STATUS_COLORS: Record<TaskStatus, string> = {
  pending: 'bg-gray-100 text-gray-600',
  in_progress: 'bg-yellow-100 text-yellow-700',
  done: 'bg-green-100 text-green-700',
};

export default function StaffTasksPage() {
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();
  const t = useTranslations('staffTasks');
  const tc = useTranslations('common');
  const tStaff = useTranslations('staff');
  const STATUS_LABELS: Record<TaskStatus, string> = { pending: tStaff('taskStatus.pending'), in_progress: tStaff('taskStatus.inProgress'), done: tStaff('taskStatus.done') };

  const [staffList, setStaffList] = useState<Staff[]>([]);
  const [tasks, setTasks] = useState<StaffTask[]>([]);
  const [fetching, setFetching] = useState(true);
  const [filterStatus, setFilterStatus] = useState<TaskStatus | 'all'>('all');
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(true);

  const emptyForm = { staffId: '', title: '', description: '', dueDate: '' };
  const [form, setForm] = useState(emptyForm);

  // Pagination — Blueprint R04
  const [pageCursors, setPageCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [totalCount, setTotalCount] = useState(0);

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin', 'principal')) router.push('/dashboard');
  }, [loading, hasRole, router]);

  const [staffLoaded, setStaffLoaded] = useState(false);

  const fetchStaff = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const snap = await getDocs(query(collection(db, COLLECTIONS.STAFF), where('madrasahId', '==', userData.madrasahId), where('status', '==', 'active')));
      setStaffList(snap.docs.map(d => ({ id: d.id, nameBangla: d.data().nameBangla, name: d.data().name })));
    } finally {
      setStaffLoaded(true);
    }
  }, [userData]);

  const fetchTasks = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = pageCursors) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;
      const filters = [
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
        ...(filterStatus !== 'all' ? [where('taskStatus', '==', filterStatus)] : []),
      ];
      const baseQuery = [collection(db, COLLECTIONS.STAFF_TASKS), ...filters, orderBy('createdAt', 'desc')] as const;
      const q = cursor ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE)) : query(...baseQuery, limit(PAGE_SIZE));
      const [snap, countSnap] = await Promise.all([
        getDocs(q),
        getCountFromServer(query(collection(db, COLLECTIONS.STAFF_TASKS), ...filters)),
      ]);
      setTasks(snap.docs.map(d => ({ id: d.id, ...d.data() })) as StaffTask[]);
      setTotalCount(countSnap.data().count);
      setHasNextPage(snap.docs.length === PAGE_SIZE);
      const lastDoc = snap.docs[snap.docs.length - 1] || null;
      setPageCursors(prev => { const next = [...prev]; next[targetPageIndex + 1] = lastDoc; return next; });
      setPageIndex(targetPageIndex);
    } finally { setFetching(false); }
  }, [userData?.madrasahId, filterStatus, pageCursors]);

  useEffect(() => {
    if (userData?.madrasahId) fetchStaff().catch(e => console.error(e));
  }, [userData?.madrasahId, fetchStaff]);
  useEffect(() => {
    if (userData?.madrasahId) fetchTasks(0, [null]).catch(e => { console.error(e); showToast('error', t('errorLoadFailed')); });
  }, [userData?.madrasahId, filterStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToNextPage = () => hasNextPage && fetchTasks(pageIndex + 1).catch(e => { console.error(e); showToast('error', t('errorLoadFailed')); });
  const goToPrevPage = () => pageIndex > 0 && fetchTasks(pageIndex - 1).catch(e => { console.error(e); showToast('error', t('errorLoadFailed')); });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.madrasahId) return;
    const staff = staffList.find(s => s.id === form.staffId);
    if (!staff || !form.title.trim()) { showToast('error', t('errorStaffTitleRequired')); return; }
    try {
      await addDoc(collection(db, COLLECTIONS.STAFF_TASKS), {
        madrasahId: userData.madrasahId,
        staffId: staff.id,
        staffName: staff.nameBangla || staff.name,
        title: form.title,
        description: form.description,
        dueDate: form.dueDate || null,
        taskStatus: 'pending',
        status: 'active',
        createdAt: serverTimestamp(),
        createdBy: userData.id,
        updatedAt: serverTimestamp(),
        updatedBy: userData.id,
      });
      showToast('success', t('successAssigned'));
      setShowForm(false);
      setForm(emptyForm);
      fetchTasks(0, [null]);
    } catch (e) { console.error(e); showToast('error', t('errorSaveFailed')); }
    finally { setSaving(false); }
  };

  const updateStatus = async (task: StaffTask, next: TaskStatus) => {
    if (!task.id || !userData) return;
    try {
      await updateDoc(doc(db, COLLECTIONS.STAFF_TASKS, task.id), { taskStatus: next, updatedAt: serverTimestamp(), updatedBy: userData.id });
      setTasks(prev => prev.map(t => t.id === task.id ? { ...t, taskStatus: next } : t));
    } catch (e) { console.error(e); showToast('error', t('errorUpdateFailed')); }
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center">{tc('loading')}</div>;

  return (
    <DashboardLayout>
      <div className="max-w-4xl mx-auto px-4 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
          <div>
            <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2"><ClipboardList size={22} className="text-[#1B4F72]" /> {t('title')}</h1>
            <p className="text-sm text-gray-500 mt-0.5">{t('subtitle', { count: totalCount })}</p>
          </div>
          <button onClick={() => { setForm(emptyForm); setShowForm(true); }}
            className="bg-[#1B4F72] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#154066] flex items-center gap-1.5">
            <Plus size={16} /> {t('newTaskButton')}
          </button>
        </div>

        <div className="flex gap-2 mb-4">
          {(['all', 'pending', 'in_progress', 'done'] as const).map(s => (
            <button key={s} onClick={() => setFilterStatus(s)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${filterStatus === s ? 'bg-[#1B4F72] text-white border-[#1B4F72]' : 'border-gray-300 text-gray-600'}`}>
              {s === 'all' ? tc('all') : STATUS_LABELS[s]}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {fetching ? (
            <p className="text-gray-400 col-span-2 text-center py-10">{tc('loading')}</p>
          ) : tasks.length === 0 ? (
            <div className="bg-white rounded-xl border border-gray-100 col-span-2">
              <EmptyState title={t('noTasks')} />
            </div>
          ) : tasks.map(task => (
            <div key={task.id} className="bg-white rounded-xl border border-gray-100 shadow-sm p-4">
              <div className="flex items-start justify-between gap-2 mb-2">
                <div>
                  <h3 className="font-semibold text-gray-900">{task.title}</h3>
                  <p className="text-xs text-gray-500">{task.staffName}{task.dueDate ? ` · ${t('dueDatePrefix')} ${task.dueDate}` : ''}</p>
                </div>
                <span className={`text-xs px-2 py-1 rounded-full font-medium whitespace-nowrap ${STATUS_COLORS[task.taskStatus]}`}>{STATUS_LABELS[task.taskStatus]}</span>
              </div>
              {task.description && <p className="text-sm text-gray-600 mb-3">{task.description}</p>}
              <div className="flex gap-2">
                {(['pending', 'in_progress', 'done'] as const).filter(s => s !== task.taskStatus).map(s => (
                  <button key={s} onClick={() => updateStatus(task, s)}
                    className="text-xs border border-gray-300 text-gray-600 px-2.5 py-1 rounded-lg hover:bg-gray-50">
                    {STATUS_LABELS[s]} {t('markAsSuffix')}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* Pagination — Blueprint R04 */}
        <div className="flex items-center justify-between mt-4 text-sm">
          <span className="text-gray-500">{t('pageShowingCount', { page: pageIndex + 1, shown: tasks.length, total: totalCount })}</span>
          <div className="flex gap-2">
            <button onClick={goToPrevPage} disabled={pageIndex === 0 || fetching} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40">
              <ChevronLeft size={14} /> {tc('previous')}
            </button>
            <button onClick={goToNextPage} disabled={!hasNextPage || fetching} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40">
              {tc('next')} <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>

      {showForm && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md">
            <div className="p-6">
              <div className="flex items-center justify-between mb-5">
                <h2 className="text-xl font-bold text-gray-900">{t('newTaskButton')}</h2>
                <button onClick={() => setShowForm(false)} aria-label={tc('close')} className="p-3 -m-3"><X size={20} className="text-gray-400" /></button>
              </div>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('selectStaffLabel')}</label>
                  <select required disabled={!staffLoaded} value={form.staffId} onChange={e => setForm(p => ({ ...p, staffId: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm disabled:opacity-50">
                    <option value="">{staffLoaded ? t('selectPlaceholder') : '...'}</option>
                    {staffList.map(s => <option key={s.id} value={s.id}>{s.nameBangla || s.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('taskTitleLabel')}</label>
                  <input required value={form.title} onChange={e => setForm(p => ({ ...p, title: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('taskDescriptionLabel')}</label>
                  <textarea rows={3} value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('dueDateOptionalLabel')}</label>
                  <input type="date" value={form.dueDate} onChange={e => setForm(p => ({ ...p, dueDate: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                </div>
                <div className="flex gap-3 pt-2">
                  <button type="submit" disabled={saving} className="flex-1 bg-[#1B4F72] text-white py-2.5 rounded-lg font-medium hover:bg-[#154066] disabled:opacity-50">
                    {saving ? t('assigningInProgress') : t('assignButton')}
                  </button>
                  <button type="button" onClick={() => setShowForm(false)} className="flex-1 border border-gray-300 text-gray-700 py-2.5 rounded-lg font-medium hover:bg-gray-50">{tc('cancel')}</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
