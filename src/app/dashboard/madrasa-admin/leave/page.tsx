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
import { logAuditEvent } from '@/lib/auditLog';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import { CalendarOff, Plus, X, Check, Ban, ChevronLeft, ChevronRight } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';

// ─── Blueprint M06/T22 — Teacher Leave Workflow ───
// আবেদন → Admin/Principal Approval → Record
// Approved Leave-এর দিনে Salary কাটবে না (M06 ফর্মুলা সংযুক্ত — Salary Processing পাতায় ব্যবহার হয়)

const PAGE_SIZE = 50;

type LeaveStatus = 'pending' | 'approved' | 'rejected';
type LeaveType = 'sick' | 'casual' | 'earned' | 'unpaid' | 'other';

interface LeaveRequest {
  id?: string;
  madrasahId: string;
  teacherId: string;
  teacherName: string;
  leaveType: LeaveType;
  fromDate: string;
  toDate: string;
  totalDays: number;
  reason: string;
  leaveStatus: LeaveStatus;
  approvedBy?: string;
  approvedByName?: string;
  rejectionReason?: string;
  status: string;
  createdAt: unknown;
  createdBy: string;
}

interface Teacher { id: string; nameBangla: string; name: string; }

function daysBetween(from: string, to: string): number {
  if (!from || !to) return 0;
  const d1 = new Date(from), d2 = new Date(to);
  const diff = Math.round((d2.getTime() - d1.getTime()) / (1000 * 60 * 60 * 24)) + 1;
  return diff > 0 ? diff : 0;
}

export default function TeacherLeavePage() {
  const t = useTranslations('leave');
  const tc = useTranslations('common');
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();

  const LEAVE_TYPE_LABELS: Record<LeaveType, string> = {
    sick: t('typeSick'),
    casual: t('typeCasual'),
    earned: t('typeEarned'),
    unpaid: t('typeUnpaid'),
    other: t('typeOther'),
  };

  const isApprover = hasRole('madrasa_admin', 'principal');
  const isTeacher = hasRole('teacher');

  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [fetching, setFetching] = useState(true);
  const [filterStatus, setFilterStatus] = useState<LeaveStatus | 'all'>('pending');
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(true);
  const [rejecting, setRejecting] = useState<LeaveRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [confirmApprove, setConfirmApprove] = useState<LeaveRequest | null>(null);

  const emptyForm = { teacherId: '', leaveType: 'casual' as LeaveType, fromDate: '', toDate: '', reason: '' };
  const [form, setForm] = useState(emptyForm);

  // Pagination — Blueprint R04
  const [pageCursors, setPageCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [totalCount, setTotalCount] = useState(0);

  useEffect(() => {
    if (!loading && !isApprover && !isTeacher) router.push('/dashboard');
  }, [loading, isApprover, isTeacher, router]);

  const [teachersLoaded, setTeachersLoaded] = useState(false);

  const fetchTeachers = useCallback(async () => {
    if (!userData?.madrasahId || !isApprover) return;
    try {
      const snap = await getDocs(query(collection(db, COLLECTIONS.TEACHERS), where('madrasahId', '==', userData.madrasahId), where('status', '==', 'active')));
      setTeachers(snap.docs.map(d => ({ id: d.id, nameBangla: d.data().nameBangla, name: d.data().name })));
    } finally {
      setTeachersLoaded(true);
    }
  }, [userData, isApprover]);

  const fetchRequests = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = pageCursors) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;
      const filters = [
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
        ...(filterStatus !== 'all' ? [where('leaveStatus', '==', filterStatus)] : []),
        ...(isTeacher && !isApprover ? [where('teacherId', '==', userData.id)] : []),
      ];
      const baseQuery = [collection(db, COLLECTIONS.TEACHER_LEAVE), ...filters, orderBy('fromDate', 'desc')] as const;
      const q = cursor ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE)) : query(...baseQuery, limit(PAGE_SIZE));
      const [snap, countSnap] = await Promise.all([
        getDocs(q),
        getCountFromServer(query(collection(db, COLLECTIONS.TEACHER_LEAVE), ...filters)),
      ]);
      setRequests(snap.docs.map(d => ({ id: d.id, ...d.data() })) as LeaveRequest[]);
      setTotalCount(countSnap.data().count);
      setHasNextPage(snap.docs.length === PAGE_SIZE);
      const lastDoc = snap.docs[snap.docs.length - 1] || null;
      setPageCursors(prev => { const next = [...prev]; next[targetPageIndex + 1] = lastDoc; return next; });
      setPageIndex(targetPageIndex);
    } finally { setFetching(false); }
  }, [userData, filterStatus, isApprover, isTeacher, pageCursors]);

  useEffect(() => {
    if (userData?.madrasahId) fetchTeachers().catch(e => console.error(e));
  }, [userData?.madrasahId, fetchTeachers]);
  useEffect(() => {
    if (userData?.madrasahId) fetchRequests(0, [null]).catch(e => { console.error(e); showToast('error', t('loadError')); });
  }, [userData?.madrasahId, filterStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToNextPage = () => hasNextPage && fetchRequests(pageIndex + 1).catch(e => { console.error(e); showToast('error', t('loadError')); });
  const goToPrevPage = () => pageIndex > 0 && fetchRequests(pageIndex - 1).catch(e => { console.error(e); showToast('error', t('loadError')); });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.madrasahId) return;
    const totalDays = daysBetween(form.fromDate, form.toDate);
    if (totalDays <= 0) { showToast('error', t('validDateRequired')); return; }
    if (!form.reason.trim()) { showToast('error', t('reasonRequiredToast')); return; }

    let teacherId = form.teacherId;
    let teacherName = '';
    if (isTeacher && !isApprover) {
      teacherId = userData.id;
      teacherName = userData.name || '';
    } else {
      const teacher = teachers.find(x => x.id === teacherId);
      if (!teacher) { showToast('error', t('selectTeacherToast')); return; }
      teacherName = teacher.nameBangla || teacher.name;
    }

    try {
      await addDoc(collection(db, COLLECTIONS.TEACHER_LEAVE), {
        madrasahId: userData.madrasahId,
        teacherId, teacherName,
        leaveType: form.leaveType,
        fromDate: form.fromDate, toDate: form.toDate, totalDays,
        reason: form.reason,
        leaveStatus: 'pending',
        status: 'active',
        createdAt: serverTimestamp(),
        createdBy: userData.id,
        updatedAt: serverTimestamp(),
        updatedBy: userData.id,
      });
      showToast('success', t('leaveSubmitted'));
      setShowForm(false);
      setForm(emptyForm);
      fetchRequests(0, [null]);
    } catch (e) { console.error(e); showToast('error', t('submitFailed')); }
    finally { setSaving(false); }
  };

  const handleApprove = async () => {
    if (!confirmApprove?.id || !userData) return;
    try {
      await updateDoc(doc(db, COLLECTIONS.TEACHER_LEAVE, confirmApprove.id), {
        leaveStatus: 'approved',
        approvedBy: userData.id,
        approvedByName: userData.name || '',
        updatedAt: serverTimestamp(),
        updatedBy: userData.id,
      });
      await logAuditEvent({
        madrasahId: userData.madrasahId!, action: 'leave_approved', performedBy: userData.id,
        targetCollection: COLLECTIONS.TEACHER_LEAVE, targetId: confirmApprove.id,
        details: { teacherName: confirmApprove.teacherName, totalDays: confirmApprove.totalDays },
      });
      showToast('success', t('leaveApproved'));
      setConfirmApprove(null);
      fetchRequests(pageIndex);
    } catch (e) { console.error(e); showToast('error', t('failed')); }
  };

  const handleReject = async () => {
    if (!rejecting?.id || !userData) return;
    if (!rejectReason.trim()) { showToast('error', t('rejectReasonRequired')); return; }
    try {
      await updateDoc(doc(db, COLLECTIONS.TEACHER_LEAVE, rejecting.id), {
        leaveStatus: 'rejected',
        approvedBy: userData.id,
        approvedByName: userData.name || '',
        rejectionReason: rejectReason,
        updatedAt: serverTimestamp(),
        updatedBy: userData.id,
      });
      await logAuditEvent({
        madrasahId: userData.madrasahId!, action: 'leave_rejected', performedBy: userData.id,
        targetCollection: COLLECTIONS.TEACHER_LEAVE, targetId: rejecting.id,
        details: { teacherName: rejecting.teacherName, reason: rejectReason },
      });
      showToast('success', t('leaveRejected'));
      setRejecting(null);
      setRejectReason('');
      fetchRequests(pageIndex);
    } catch (e) { console.error(e); showToast('error', t('failed')); }
  };

  const statusBadge = (s: LeaveStatus) => {
    const map = { pending: 'bg-yellow-100 text-yellow-700', approved: 'bg-green-100 text-green-700', rejected: 'bg-red-100 text-red-700' };
    const label = { pending: t('filterPending'), approved: t('filterApproved'), rejected: t('filterRejected') };
    return <span className={`text-xs px-2 py-1 rounded-full font-medium ${map[s]}`}>{label[s]}</span>;
  };

  if (loading) return <div className="min-h-screen flex items-center justify-center">{tc('loading')}</div>;

  return (
    <DashboardLayout>
      <div className="max-w-4xl mx-auto px-4 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
          <div>
            <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2"><CalendarOff size={22} className="text-[#1B4F72]" /> {t('title')}</h1>
            <p className="text-sm text-gray-500 mt-0.5">{t('subtitle', { count: totalCount })}</p>
          </div>
          <button onClick={() => { setForm(emptyForm); setShowForm(true); }}
            className="bg-[#1B4F72] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#154066] flex items-center gap-1.5">
            <Plus size={16} /> {t('newRequest')}
          </button>
        </div>

        <div className="flex gap-2 mb-4">
          {(['pending', 'approved', 'rejected', 'all'] as const).map(s => (
            <button key={s} onClick={() => setFilterStatus(s)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${filterStatus === s ? 'bg-[#1B4F72] text-white border-[#1B4F72]' : 'border-gray-300 text-gray-600'}`}>
              {s === 'pending' ? t('filterPending') : s === 'approved' ? t('filterApproved') : s === 'rejected' ? t('filterRejected') : t('filterAll')}
            </button>
          ))}
        </div>

        <div className="space-y-3">
          {fetching ? (
            <p className="text-center text-gray-400 py-10">{tc('loading')}</p>
          ) : requests.length === 0 ? (
            <div className="bg-white rounded-xl border border-gray-100">
              <EmptyState title={t('noRequests')} />
            </div>
          ) : requests.map(r => (
            <div key={r.id} className="bg-white rounded-xl border border-gray-100 shadow-sm p-4">
              <div className="flex items-start justify-between gap-2 mb-2">
                <div>
                  <p className="font-semibold text-gray-900">{r.teacherName}</p>
                  <p className="text-xs text-gray-500">{LEAVE_TYPE_LABELS[r.leaveType]} · {t('fromToDays', { from: r.fromDate, to: r.toDate, days: r.totalDays })}</p>
                </div>
                {statusBadge(r.leaveStatus)}
              </div>
              <p className="text-sm text-gray-600">{r.reason}</p>
              {r.leaveStatus === 'rejected' && r.rejectionReason && (
                <p className="text-xs text-red-500 mt-1">{t('rejectionReasonLabel', { reason: r.rejectionReason })}</p>
              )}
              {r.leaveStatus === 'approved' && r.approvedByName && (
                <p className="text-xs text-green-600 mt-1">{t('approvedByLabel', { name: r.approvedByName })}</p>
              )}
              {isApprover && r.leaveStatus === 'pending' && (
                <div className="flex gap-2 mt-3">
                  <button onClick={() => setConfirmApprove(r)} className="flex items-center gap-1 text-xs bg-green-600 text-white px-3 py-1.5 rounded-lg hover:bg-green-700">
                    <Check size={13} /> {t('approveAction')}
                  </button>
                  <button onClick={() => setRejecting(r)} className="flex items-center gap-1 text-xs border border-red-300 text-red-600 px-3 py-1.5 rounded-lg hover:bg-red-50">
                    <Ban size={13} /> {t('rejectAction')}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Pagination — Blueprint R04 */}
        <div className="flex items-center justify-between mt-4 text-sm">
          <span className="text-gray-500">{t('pageInfo', { page: pageIndex + 1, count: requests.length, total: totalCount })}</span>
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

      {/* New Leave Request Form */}
      {showForm && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md">
            <div className="p-6">
              <div className="flex items-center justify-between mb-5">
                <h2 className="text-xl font-bold text-gray-900">{t('leaveRequestTitle')}</h2>
                <button onClick={() => setShowForm(false)} aria-label={tc('close')} className="p-3 -m-3"><X size={20} className="text-gray-400" /></button>
              </div>
              <form onSubmit={handleSubmit} className="space-y-4">
                {isApprover && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('teacherRequired')}</label>
                    <select required disabled={!teachersLoaded} value={form.teacherId} onChange={e => setForm(p => ({ ...p, teacherId: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm disabled:opacity-50">
                      <option value="">{teachersLoaded ? t('selectOption') : '...'}</option>
                      {teachers.map(tch => <option key={tch.id} value={tch.id}>{tch.nameBangla || tch.name}</option>)}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('leaveTypeLabel')}</label>
                  <select value={form.leaveType} onChange={e => setForm(p => ({ ...p, leaveType: e.target.value as LeaveType }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm">
                    {Object.entries(LEAVE_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('startDateRequired')}</label>
                    <input required type="date" value={form.fromDate} onChange={e => setForm(p => ({ ...p, fromDate: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('endDateRequired')}</label>
                    <input required type="date" value={form.toDate} onChange={e => setForm(p => ({ ...p, toDate: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                </div>
                {form.fromDate && form.toDate && (
                  <p className="text-xs text-gray-500">{t('totalDaysLabel', { days: daysBetween(form.fromDate, form.toDate) })}</p>
                )}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('reasonRequired')}</label>
                  <textarea required rows={3} value={form.reason} onChange={e => setForm(p => ({ ...p, reason: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm" />
                </div>
                <div className="flex gap-3 pt-2">
                  <button type="submit" disabled={saving} className="flex-1 bg-[#1B4F72] text-white py-2.5 rounded-lg font-medium hover:bg-[#154066] disabled:opacity-50">
                    {saving ? t('submitting') : t('submitRequest')}
                  </button>
                  <button type="button" onClick={() => setShowForm(false)} className="flex-1 border border-gray-300 text-gray-700 py-2.5 rounded-lg font-medium hover:bg-gray-50">{tc('cancel')}</button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Reject Reason Modal */}
      {rejecting && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6">
            <h3 className="font-bold text-gray-900 mb-3">{t('rejectReasonTitle')}</h3>
            <textarea autoFocus rows={3} value={rejectReason} onChange={e => setRejectReason(e.target.value)}
              placeholder={t('reasonPlaceholder')} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm mb-4" />
            <div className="flex gap-3">
              <button onClick={handleReject} className="flex-1 bg-red-600 text-white py-2 rounded-lg text-sm font-medium hover:bg-red-700">{t('confirmRejectAction')}</button>
              <button onClick={() => { setRejecting(null); setRejectReason(''); }} className="flex-1 border border-gray-300 py-2 rounded-lg text-sm">{tc('cancel')}</button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={!!confirmApprove}
        title={t('confirmApproveTitle')}
        message={confirmApprove ? t('confirmApproveMessage', { name: confirmApprove.teacherName, days: confirmApprove.totalDays }) : ''}
        confirmLabel={tc('yes') + ', ' + t('approveAction')}
        variant="info"
        onConfirm={handleApprove}
        onCancel={() => setConfirmApprove(null)}
      />
    </DashboardLayout>
  );
}
