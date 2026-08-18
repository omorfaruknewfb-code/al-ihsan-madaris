'use client';

// M09 — সনদ ও দলিলপত্র (Certificate & Documents)
// Blueprint v1.0 M09 — Issue করতে পারবেন: Madrasa Admin ও Principal

import { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import { collection, query, where, getCountFromServer, type QueryDocumentSnapshot, type DocumentData } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import { Plus, Search, Eye, Printer, Trash2, Award, Shield, FileText, GraduationCap, ChevronDown } from 'lucide-react';
import { getIssuedCertificates, revokeIssuedCertificate } from '@/services/certificate.service';
import type { IssuedCertificate } from '@/types/certificate.types';

import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
// Blueprint R04 — Server-side Pagination, সর্বোচ্চ ৫০টি Record per page, cursor-based
const PAGE_SIZE = 50;

export default function CertificatesPage() {
  const t = useTranslations('certificates');
  const tc = useTranslations('common');
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();

  const TYPE_LABEL: Record<string, string> = {
    tc: t('typeTc'),
    testimonial: t('typeTestimonial'),
    character: t('typeCharacter'),
    custom: t('typeCustom'),
  };

  const [certificates, setCertificates] = useState<IssuedCertificate[]>([]);
  const [fetching, setFetching] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [deleteTarget, setDeleteTarget] = useState<IssuedCertificate | null>(null);
  const [deleting, setDeleting] = useState(true);

  // Pagination — Blueprint R04 (accumulate/"আরো দেখুন" — backend service অপরিবর্তিত)
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(true);

  // Stat totals — server-side aggregate, লোড করা certificates.length নয় (Blueprint R04)
  const [totalCount, setTotalCount] = useState(0);
  const [tcCount, setTcCount] = useState(0);
  const [testimonialCount, setTestimonialCount] = useState(0);
  const [characterCount, setCharacterCount] = useState(0);

  const canIssue = hasRole('madrasa_admin', 'principal');

  useEffect(() => {
    if (!loading && !userData) router.push('/login');
    if (!loading && userData && !hasRole('madrasa_admin', 'principal', 'auditor')) router.push('/dashboard');
  }, [loading, userData, hasRole, router]);

  const fetchCerts = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const { certificates: certs, lastDoc: newLastDoc } = await getIssuedCertificates(userData.madrasahId, PAGE_SIZE);
      setCertificates(certs);
      setLastDoc(newLastDoc);
      setHasMore(certs.length === PAGE_SIZE);
    } finally { setFetching(false); }
  }, [userData?.madrasahId]);

  const [countsReady, setCountsReady] = useState(false);

  const fetchCounts = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const base = [collection(db, COLLECTIONS.ISSUED_CERTIFICATES), where('madrasahId', '==', mid), where('status', '==', 'active')] as const;
      const [totalSnap, tcSnap, testSnap, charSnap] = await Promise.all([
        getCountFromServer(query(...base)),
        getCountFromServer(query(...base, where('templateType', '==', 'tc'))),
        getCountFromServer(query(...base, where('templateType', '==', 'testimonial'))),
        getCountFromServer(query(...base, where('templateType', '==', 'character'))),
      ]);
      setTotalCount(totalSnap.data().count);
      setTcCount(tcSnap.data().count);
      setTestimonialCount(testSnap.data().count);
      setCharacterCount(charSnap.data().count);
    } finally { setCountsReady(true); }
  }, [userData]);

  const loadMore = async () => {
    if (!userData?.madrasahId || !hasMore || loadingMore) return;
    try {
      const { certificates: certs, lastDoc: newLastDoc } = await getIssuedCertificates(userData.madrasahId, PAGE_SIZE, lastDoc ?? undefined);
      setCertificates(prev => [...prev, ...certs]);
      setLastDoc(newLastDoc);
      setHasMore(certs.length === PAGE_SIZE);
    } catch { showToast('error', t('loadError')); }
    finally { setLoadingMore(false); }
  };

  useEffect(() => {
    fetchCerts().catch(() => showToast('error', t('loadError')));
    fetchCounts().catch(() => { /* stat cards are non-critical — silently skip on failure */ });
  }, [fetchCerts, fetchCounts, showToast, t]);

  const filtered = useMemo(() => {
    let list = certificates;
    if (typeFilter !== 'all') list = list.filter(c => c.templateType === typeFilter);
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(c =>
        c.studentNameBn?.includes(search) ||
        c.studentName?.toLowerCase().includes(q) ||
        c.certificateNumber?.toLowerCase().includes(q)
      );
    }
    return list;
  }, [certificates, search, typeFilter]);

  const handleDelete = async () => {
    if (!deleteTarget || !userData) return;
    try {
      await revokeIssuedCertificate(deleteTarget.id, userData.id);
      setCertificates(prev => prev.filter(c => c.id !== deleteTarget.id));
      setDeleteTarget(null);
      showToast('success', t('certRevoked'));
      fetchCounts();
    } catch { showToast('error', t('revokeFailed')); }
    finally { setDeleting(false); }
  };

  if (loading || fetching) return (
    <DashboardLayout>
      <div className="space-y-4">
        <SkeletonList count={5} height="h-14" rounded="rounded-xl" />
      </div>
    </DashboardLayout>
  );

  return (
    <DashboardLayout>
      <div className="space-y-5">
        {/* Header */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{t('title')}</h1>
            <p className="text-sm text-gray-500 mt-1">{t('subtitle')}</p>
          </div>
          {canIssue && (
            <div className="flex gap-2">
              <Link
                href="/dashboard/madrasa-admin/certificates/templates"
                className="flex items-center gap-2 border border-[#1B4F72] text-[#1B4F72] px-4 py-2 rounded-lg text-sm font-medium hover:bg-blue-50"
              >
                <FileText size={16} /> {t('templatesLink')}
              </Link>
              <Link
                href="/dashboard/madrasa-admin/certificates/new"
                className="flex items-center gap-2 bg-[#1B4F72] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#154066]"
              >
                <Plus size={16} /> {t('issueNewCertificate')}
              </Link>
            </div>
          )}
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { label: t('statTotalCertificates'), value: totalCount,      icon: <FileText size={18} className="text-blue-600" />,   bg: 'bg-blue-50' },
            { label: 'TC',             value: tcCount,          icon: <GraduationCap size={18} className="text-purple-600" />, bg: 'bg-purple-50' },
            { label: t('statTestimonial'), value: testimonialCount, icon: <Award size={18} className="text-green-600" />,     bg: 'bg-green-50' },
            { label: t('statCharacter'), value: characterCount,   icon: <Shield size={18} className="text-orange-600" />,   bg: 'bg-orange-50' },
          ].map(s => (
            <div key={s.label} className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
              <div className="flex items-center gap-3">
                <div className={`w-9 h-9 ${s.bg} rounded-lg flex items-center justify-center`}>{s.icon}</div>
                <div><p className="text-xs text-gray-500">{s.label}</p><p className="text-xl font-bold text-gray-900">{countsReady ? s.value : '…'}</p></div>
              </div>
            </div>
          ))}
        </div>

        {/* Filters */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              type="text"
              placeholder={t('searchPlaceholder')}
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
            />
          </div>
          <select
            value={typeFilter}
            onChange={e => setTypeFilter(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
          >
            <option value="all">{t('allTypes')}</option>
            <option value="tc">TC</option>
            <option value="testimonial">{t('typeTestimonial')}</option>
            <option value="character">{t('typeCharacter')}</option>
            <option value="custom">{t('typeCustom')}</option>
          </select>
        </div>

        {/* Table */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          {filtered.length === 0 ? (
            <EmptyState
              icon={FileText}
              title={t('noCertificatesFound')}
              action={canIssue ? { label: t('issueNewCertificateLink'), href: '/dashboard/madrasa-admin/certificates/new' } : undefined}
            />
          ) : (
            <div className="table-wrapper overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-100">
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-gray-50">{t('colCertNumber')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700">{t('colStudentName')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('colType')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('colClass')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden lg:table-cell">{t('colIssueDate')}</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {filtered.map(cert => (
                    <tr key={cert.id} className="hover:bg-gray-50 group">
                      <td className="px-4 py-3 font-mono font-medium text-[#1B4F72] sticky left-0 z-10 bg-white group-hover:bg-gray-50">{cert.certificateNumber}</td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-gray-900">{cert.studentNameBn || cert.studentName}</p>
                      </td>
                      <td className="px-4 py-3 hidden sm:table-cell">
                        <span className="px-2 py-0.5 bg-blue-50 text-blue-700 rounded-full text-xs">
                          {TYPE_LABEL[cert.templateType] || cert.templateType}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-gray-600 hidden md:table-cell">{cert.className}</td>
                      <td className="px-4 py-3 text-gray-500 hidden lg:table-cell">{cert.issueDate}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1 justify-end">
                          <Link href={`/dashboard/madrasa-admin/certificates/${cert.id}`}
                            className="p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-gray-400 hover:text-[#1B4F72] hover:bg-blue-50 rounded-lg" title={t('viewTitle')} aria-label={t('viewTitle')}>
                            <Eye size={16} />
                          </Link>
                          <Link href={`/dashboard/madrasa-admin/certificates/${cert.id}`}
                            className="p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-gray-400 hover:text-green-600 hover:bg-green-50 rounded-lg" title={t('printTitle')} aria-label={t('printTitle')}>
                            <Printer size={16} />
                          </Link>
                          {canIssue && (
                            <button onClick={() => setDeleteTarget(cert)}
                              className="p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg" title={t('revokeTitle')} aria-label={t('revokeTitle')}>
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {/* "আরো দেখুন" — Blueprint R04, cursor-based pagination */}
          {hasMore && !search.trim() && typeFilter === 'all' && (
            <div className="px-4 py-3 border-t border-gray-100 text-center">
              <button onClick={loadMore} disabled={loadingMore}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-[#1B4F72] border border-[#1B4F72] rounded-lg hover:bg-blue-50 disabled:opacity-50">
                <ChevronDown size={14} /> {loadingMore ? t('loadingMore') : t('loadMoreBtn')}
              </button>
              <p className="text-xs text-gray-400 mt-1.5">{t('pageShowingCount', { shown: certificates.length, total: totalCount })}</p>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        isOpen={!!deleteTarget}
        title={t('revokeCertTitle')}
        message={t('revokeConfirmMessage', { name: deleteTarget?.studentNameBn || deleteTarget?.studentName || '', type: TYPE_LABEL[deleteTarget?.templateType || ''] || t('certGeneric'), number: deleteTarget?.certificateNumber || '' })}
        confirmLabel={deleting ? t('revoking') : tc('yes') + ', ' + t('revokeTitle')}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
        variant="danger"
      />
    </DashboardLayout>
  );
}
