'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';

import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';
import { EmptyState } from '@/components/ui/EmptyState';
import { SkeletonList } from '@/components/ui/Skeleton';

interface Student {
  id: string;
  studentId: string;
  nameBangla: string;
  name?: string;
  fatherName?: string;
  phone?: string;
  classId?: string;
  className?: string;
  rollNo?: string;
  admissionDate?: string;
  gender?: string;
  isOrphan?: boolean;
}

function admissionListExcelColumns(t: (k: string) => string): ExportColumn<Student>[] {
  return [
    { header: t('pages.admission-list.colStudentId'), accessor: r => r.studentId },
    { header: t('pages.admission-list.colNameBangla'), accessor: r => r.nameBangla },
    { header: t('pages.admission-list.colFatherName'), accessor: r => r.fatherName || '—' },
    { header: t('pages.admission-list.colClass'), accessor: r => r.className || '—' },
    { header: t('pages.admission-list.colRoll'), accessor: r => r.rollNo || '—' },
    { header: t('pages.admission-list.colMobile'), accessor: r => r.phone || '—' },
    { header: t('pages.admission-list.colAdmissionDate'), accessor: r => r.admissionDate || '—' },
    { header: t('pages.admission-list.colGender'), accessor: r => r.gender === 'male' ? t('pages.admission-list.genderMale') : t('pages.admission-list.genderFemale') },
    { header: t('pages.admission-list.colOrphan'), accessor: r => r.isOrphan ? t('pages.admission-list.yesLabel') : t('pages.admission-list.noLabel') },
  ];
}

export default function AdmissionListReport() {
  const t = useTranslations('reports');
  const tc = useTranslations('common');
  const { userData } = useAuth();
  const [students, setStudents] = useState<Student[]>([]);
  const [classes, setClasses] = useState<Array<{ id: string; nameBangla?: string; name: string }>>([]);
  const [fetching, setFetching] = useState(true);
  const [filterClass, setFilterClass] = useState('');
  const [filterGender, setFilterGender] = useState('');
  const [filterOrphan, setFilterOrphan] = useState('');
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const [studSnap, classSnap, setSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.STUDENTS),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active')
        )),
        getDocs(query(collection(db, COLLECTIONS.CLASSES),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active')
        )),
        getDocs(query(collection(db, COLLECTIONS.SETTINGS),
          where('madrasahId', '==', userData.madrasahId),
        )),
      ]);
      setStudents(studSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Student[]);
      setClasses(classSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Array<{ id: string; nameBangla?: string; name: string }>);
      if (setSnap.docs.length > 0) {
        setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
      }
    } finally { setFetching(false); }
  }, [userData?.madrasahId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const filtered = students.filter(s => {
    if (filterClass && s.classId !== filterClass) return false;
    if (filterGender && s.gender !== filterGender) return false;
    if (filterOrphan === 'yes' && !s.isOrphan) return false;
    if (filterOrphan === 'no' && s.isOrphan) return false;
    return true;
  });

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.admission-list.title')}</h1>
            <p className="text-sm text-gray-500 mt-0.5">{t('pages.admission-list.subtitle')} — {tc('total')} {filtered.length} {t('peopleUnit')}</p>
          </div>
          <div className="flex gap-2 no-print">
            <ReportExportBar
              printableElementId="printable-admission-list"
              filename="admission-list-report"
              madrasaNameBangla={settings.nameBangla || settings.name}
              madrasaAddress={settings.address}
              logoDataUrl={settings.logo}
              printedBy={userData?.name}
              rows={filtered}
              columns={admissionListExcelColumns(t)}
            />
          </div>
        </div>

        {/* Filters */}
        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 flex flex-wrap gap-3 no-print">
          <div>
            <label className="block text-xs text-gray-500 mb-1">{t('pages.admission-list.classLabel')}</label>
            <select value={filterClass} onChange={e => setFilterClass(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
              <option value="">{t('allClasses')}</option>
              {classes.map(c => <option key={c.id} value={c.id}>{c.nameBangla || c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">{t('pages.admission-list.genderLabel')}</label>
            <select value={filterGender} onChange={e => setFilterGender(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
              <option value="">{t('pages.admission-list.allGenders')}</option>
              <option value="male">{t('pages.admission-list.genderMale')}</option>
              <option value="female">{t('pages.admission-list.genderFemale')}</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">{t('pages.admission-list.orphanLabel')}</label>
            <select value={filterOrphan} onChange={e => setFilterOrphan(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
              <option value="">{t('pages.admission-list.allGenders')}</option>
              <option value="yes">{t('pages.admission-list.orphanOnly')}</option>
              <option value="no">{t('pages.admission-list.orphanExclude')}</option>
            </select>
          </div>
        </div>

        {/* Print Header */}
        <div className="hidden print-header text-center mb-4">
          <h2 className="text-xl font-bold">{t('pages.admission-list.brandFallback')}</h2>
          <p>{t('pages.admission-list.printTitle', { count: filtered.length })}</p>
        </div>

        <div id="printable-admission-list" className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          {fetching ? (
            <div className="p-4"><SkeletonList count={6} height="h-10" rounded="rounded-lg" /></div>
          ) : (
            <div className="table-wrapper">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-100">
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 w-10 sticky left-0 z-10 bg-gray-50">#</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700">{t('pages.admission-list.colName')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('pages.admission-list.colId')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('pages.admission-list.colFatherName')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700">{t('pages.admission-list.colClass')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('pages.admission-list.colRoll')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden lg:table-cell">{t('pages.admission-list.colMobile')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden lg:table-cell">{t('pages.admission-list.colAdmissionDate')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {filtered.length === 0 ? (
                    <tr><td colSpan={8} className="p-0"><EmptyState title={t('pages.admission-list.noStudents')} compact /></td></tr>
                  ) : filtered.map((s, i) => (
                    <tr key={s.id} className="hover:bg-gray-50 group">
                      <td className="px-4 py-2.5 text-gray-400 text-xs sticky left-0 z-10 bg-white group-hover:bg-gray-50">{i + 1}</td>
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-gray-900">{s.nameBangla}</p>
                        {s.isOrphan && <span className="text-xs text-orange-500">{t('pages.admission-list.orphanTag')}</span>}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-gray-500 hidden sm:table-cell">{s.studentId}</td>
                      <td className="px-4 py-2.5 text-gray-600 hidden md:table-cell">{s.fatherName || '—'}</td>
                      <td className="px-4 py-2.5 text-gray-600">{s.className || '—'}</td>
                      <td className="px-4 py-2.5 text-gray-600 hidden sm:table-cell">{s.rollNo || '—'}</td>
                      <td className="px-4 py-2.5 text-gray-600 hidden lg:table-cell">{s.phone || '—'}</td>
                      <td className="px-4 py-2.5 text-gray-500 text-xs hidden lg:table-cell">{s.admissionDate || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}
