'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft, Search, Users } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';

import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
interface Sponsor {
  id: string;
  name: string;
  nameBangla?: string;
  mobile?: string;
  sponsorType?: string;
  monthlyAmount?: number;
  status: string;
}

interface OrphanSponsorship {
  id: string;
  sponsorId: string;
  studentId: string;
  monthlyAmount: number;
  startDate?: string;
  endDate?: string;
  isActive: boolean;
  status: string;
}

interface Student {
  id: string;
  nameBangla: string;
  name: string;
  studentId: string;
  classId?: string;
  isOrphan?: boolean;
  fatherName?: string;
}

interface OrphanExportRow {
  sponsorName: string;
  sponsorMobile: string;
  studentName: string;
  studentId: string;
  className: string;
  monthlyAmount: string;
  isActive: string;
}

function orphanSponsorExcelColumns(t: (k: string) => string): ExportColumn<OrphanExportRow>[] {
  return [
    { header: t('pages.orphan-sponsor.colSponsor'), accessor: r => r.sponsorName },
    { header: t('pages.orphan-sponsor.colSponsorMobile'), accessor: r => r.sponsorMobile },
    { header: t('pages.orphan-sponsor.colOrphanName'), accessor: r => r.studentName },
    { header: t('pages.orphan-sponsor.colStudentId'), accessor: r => r.studentId },
    { header: t('pages.orphan-sponsor.colClass'), accessor: r => r.className },
    { header: t('pages.orphan-sponsor.colMonthlyAmount'), accessor: r => r.monthlyAmount },
    { header: t('pages.orphan-sponsor.colStatus'), accessor: r => r.isActive },
  ];
}

function buildOrphanExportRows(
  entries: Array<{ sponsor: Sponsor; orphans: Array<{ student: Student; monthlyAmount: number; isActive: boolean }> }>,
  classes: Record<string, string>,
  t: (k: string) => string,
): OrphanExportRow[] {
  const rows: OrphanExportRow[] = [];
  entries.forEach(({ sponsor, orphans }) => {
    if (orphans.length === 0) {
      rows.push({
        sponsorName: sponsor.nameBangla || sponsor.name,
        sponsorMobile: sponsor.mobile || '—',
        studentName: '—', studentId: '—', className: '—',
        monthlyAmount: `৳${(sponsor.monthlyAmount || 0).toLocaleString()}/${t('pages.orphan-sponsor.perMonth')}`,
        isActive: '—',
      });
    } else {
      orphans.forEach(({ student, monthlyAmount, isActive }) => {
        rows.push({
          sponsorName: sponsor.nameBangla || sponsor.name,
          sponsorMobile: sponsor.mobile || '—',
          studentName: student.nameBangla || student.name,
          studentId: student.studentId,
          className: student.classId ? (classes[student.classId] || '—') : '—',
          monthlyAmount: `৳${monthlyAmount.toLocaleString()}/${t('pages.orphan-sponsor.perMonth')}`,
          isActive: isActive ? t('pages.orphan-sponsor.active') : t('pages.orphan-sponsor.inactive'),
        });
      });
    }
  });
  return rows;
}

export default function OrphanSponsorReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [sponsors, setSponsors] = useState<Sponsor[]>([]);
  const [sponsorships, setSponsorships] = useState<OrphanSponsorship[]>([]);
  const [students, setStudents] = useState<Record<string, Student>>({});
  const [classes, setClasses] = useState<Record<string, string>>({});
  const [fetching, setFetching] = useState(true);
  const [search, setSearch] = useState('');
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const [sponsorSnap, shipSnap, studSnap, classSnap, setSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.ORPHAN_SPONSORS),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active'),
        )),
        getDocs(query(collection(db, COLLECTIONS.ORPHAN_SPONSORS),
          where('madrasahId', '==', userData.madrasahId),
        )),
        getDocs(query(collection(db, COLLECTIONS.STUDENTS),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active'),
          where('isOrphan', '==', true),
        )),
        getDocs(query(collection(db, COLLECTIONS.CLASSES),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active'),
        )),
        getDocs(query(collection(db, COLLECTIONS.SETTINGS),
          where('madrasahId', '==', userData.madrasahId),
        )),
      ]);

      setSponsors(sponsorSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Sponsor[]);
      setSponsorships(shipSnap.docs.map(d => ({ id: d.id, ...d.data() })) as OrphanSponsorship[]);

      const studMap: Record<string, Student> = {};
      studSnap.docs.forEach(d => { studMap[d.id] = { id: d.id, ...d.data() } as Student; });
      setStudents(studMap);

      const classMap: Record<string, string> = {};
      classSnap.docs.forEach(d => {
        const data = d.data() as { nameBangla?: string; name: string };
        classMap[d.id] = data.nameBangla || data.name;
      });
      setClasses(classMap);
      if (setSnap.docs.length > 0) {
        setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
      }
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  // Build sponsor → orphans mapping
  const sponsorMap: Record<string, { sponsor: Sponsor; orphans: Array<{ student: Student; monthlyAmount: number; isActive: boolean }> }> = {};
  sponsors.forEach(s => { sponsorMap[s.id] = { sponsor: s, orphans: [] }; });
  sponsorships.forEach(ship => {
    if (sponsorMap[ship.sponsorId] && students[ship.studentId]) {
      sponsorMap[ship.sponsorId].orphans.push({
        student: students[ship.studentId],
        monthlyAmount: ship.monthlyAmount,
        isActive: ship.isActive,
      });
    }
  });

  const filteredEntries = Object.values(sponsorMap).filter(entry => {
    return !search ||
      (entry.sponsor.nameBangla || entry.sponsor.name).toLowerCase().includes(search.toLowerCase()) ||
      (entry.sponsor.mobile || '').includes(search) ||
      entry.orphans.some(o => (o.student.nameBangla || o.student.name).toLowerCase().includes(search.toLowerCase()));
  });

  const totalMonthly   = sponsors.reduce((s, sp) => s + (sp.monthlyAmount || 0), 0);
  const totalOrphans   = Object.values(students).length;
  const sponsoredCount = new Set(sponsorships.filter(s => s.isActive).map(s => s.studentId)).size;

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800">
            <ChevronLeft size={22} />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.orphan-sponsor.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.orphan-sponsor.subtitle')}</p>
          </div>
          <div className="ml-auto print:hidden">
            <ReportExportBar
              printableElementId="printable-orphan-sponsor"
              filename="orphan-sponsor-report"
              madrasaNameBangla={settings.nameBangla || settings.name}
              madrasaAddress={settings.address}
              logoDataUrl={settings.logo}
              printedBy={userData?.name}
              rows={buildOrphanExportRows(filteredEntries, classes, t)}
              columns={orphanSponsorExcelColumns(t)}
            />
          </div>
        </div>

        {/* Summary */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {[
            { label: t('pages.orphan-sponsor.statTotalSponsors'),       value: sponsors.length,   color: 'border-blue-200 bg-blue-50 text-blue-700' },
            { label: t('pages.orphan-sponsor.statTotalOrphans'),         value: totalOrphans,       color: 'border-purple-200 bg-purple-50 text-purple-700' },
            { label: t('pages.orphan-sponsor.statSponsoredOrphans'),     value: sponsoredCount,     color: 'border-green-200 bg-green-50 text-green-700' },
            { label: t('pages.orphan-sponsor.statMonthlyTotal'), value: `৳${totalMonthly.toLocaleString()}`, color: 'border-yellow-200 bg-yellow-50 text-yellow-700' },
          ].map(item => (
            <div key={item.label} className={`rounded-xl border p-4 text-center ${item.color}`}>
              <p className="text-2xl font-bold">{item.value}</p>
              <p className="text-xs mt-0.5">{item.label}</p>
            </div>
          ))}
        </div>

        {/* Search */}
        <div className="relative max-w-sm print:hidden">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder={t('pages.orphan-sponsor.searchPlaceholder')}
            className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm" />
        </div>

        {fetching ? (
          <SkeletonList count={3} height="h-24" rounded="rounded-xl" gap="space-y-3" />
        ) : filteredEntries.length === 0 ? (
          <EmptyState icon={Users} title={t('noRecords')} />
        ) : (
          <div id="printable-orphan-sponsor" className="space-y-4">
            {filteredEntries.map(({ sponsor, orphans }) => (
              <div key={sponsor.id} className="bg-white rounded-xl border border-gray-200 overflow-hidden">
                {/* Sponsor header */}
                <div className="flex items-center justify-between px-4 py-3 bg-gray-50 border-b border-gray-100">
                  <div>
                    <p className="font-semibold text-gray-900 text-sm">{sponsor.nameBangla || sponsor.name}</p>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {sponsor.mobile || '—'}
                      {sponsor.sponsorType && <span className="ml-2 px-1.5 py-0.5 bg-gray-200 rounded text-gray-600">{sponsor.sponsorType}</span>}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold text-green-700">৳{(sponsor.monthlyAmount || 0).toLocaleString()}/{t('pages.orphan-sponsor.perMonth')}</p>
                    <p className="text-xs text-gray-500">{t('pages.orphan-sponsor.orphanCount', { count: orphans.length })}</p>
                  </div>
                </div>
                {/* Orphans */}
                {orphans.length > 0 ? (
                  <div className="divide-y divide-gray-50">
                    {orphans.map(({ student, monthlyAmount, isActive }, i) => (
                      <div key={i} className="flex items-center justify-between px-4 py-2.5">
                        <div className="flex items-center gap-3">
                          <div className="w-7 h-7 rounded-full bg-purple-100 flex items-center justify-center text-purple-700 text-xs font-bold flex-shrink-0">
                            {(student.nameBangla || student.name).charAt(0)}
                          </div>
                          <div>
                            <p className="text-sm font-medium text-gray-900">{student.nameBangla || student.name}</p>
                            <p className="text-xs text-gray-500">
                              {student.studentId}
                              {student.classId && classes[student.classId] && ` · ${classes[student.classId]}`}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="text-sm font-medium text-green-700">৳{monthlyAmount.toLocaleString()}/{t('pages.orphan-sponsor.perMonth')}</span>
                          <span className={`text-xs px-2 py-0.5 rounded-full font-medium
                            ${isActive ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
                            {isActive ? t('pages.orphan-sponsor.active') : t('pages.orphan-sponsor.inactive')}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="px-4 py-3 text-sm text-gray-400 italic">{t('pages.orphan-sponsor.noOrphansLinked')}</p>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Blueprint note */}
        <div className="text-xs text-gray-400 border-t border-gray-100 pt-3">
          {t('pages.orphan-sponsor.blueprintNote')}
        </div>
      </div>
    </DashboardLayout>
  );
}
