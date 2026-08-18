'use client';

// M09 — নতুন সনদ ইস্যু
// Blueprint M09: TC minimum fields mandatory, বাংলা Font Embed

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { Save, Search, X } from 'lucide-react';
import { collection, getDocs, query, where, orderBy } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { getCertificateTemplates, issueNewCertificate } from '@/services/certificate.service';
import type { CertificateTemplate } from '@/types/certificate.types';
import { COLLECTIONS } from '@/constants/collections';

import { SkeletonList } from '@/components/ui/Skeleton';
interface StudentBasic {
  id: string; name: string; nameBangla: string; studentId: string;
  currentClassName: string; currentClassId: string;
  fathersName?: string; fathersNameBn?: string; dateOfBirth?: string;
}

export default function NewCertificatePage() {
  const t = useTranslations('certificates');
  const tc = useTranslations('common');
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();

  const [templates, setTemplates] = useState<CertificateTemplate[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<CertificateTemplate | null>(null);
  const [students, setStudents] = useState<StudentBasic[]>([]);
  const [studentSearch, setStudentSearch] = useState('');
  const [selectedStudent, setSelectedStudent] = useState<StudentBasic | null>(null);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [issueDate, setIssueDate] = useState(new Date().toISOString().slice(0, 10));
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(true);
  const [loadingData, setLoadingData] = useState(true);

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin', 'principal')) router.push('/dashboard');
  }, [loading, hasRole, router]);

  useEffect(() => {
    if (!userData?.madrasahId) return;
    const load = async () => {
      try {
        const [tmplList, studSnap] = await Promise.all([
          getCertificateTemplates(userData.madrasahId!),
          getDocs(query(collection(db, COLLECTIONS.STUDENTS), where('madrasahId', '==', userData.madrasahId), where('status', '==', 'active'), orderBy('nameBangla', 'asc'))),
        ]);
        setTemplates(tmplList);
        if (tmplList.length > 0) setSelectedTemplate(tmplList[0]);
        setStudents(studSnap.docs.map(d => ({ id: d.id, ...d.data() } as StudentBasic)));
      } catch (e) { console.error(e); showToast('error', t('loadError')); }
      finally { setLoadingData(false); }
    };
    load();
  }, [userData?.madrasahId, showToast, t]);

  const filteredStudents = studentSearch.trim()
    ? students.filter(s => s.nameBangla?.includes(studentSearch) || s.name?.toLowerCase().includes(studentSearch.toLowerCase()) || s.studentId?.includes(studentSearch))
    : [];

  const selectStudent = (s: StudentBasic) => {
    setSelectedStudent(s);
    setStudentSearch('');
    if (!selectedTemplate) return;
    const auto: Record<string, string> = {};
    selectedTemplate.fields.forEach(f => {
      if (f.key === 'studentNameBn') auto[f.key] = s.nameBangla || s.name;
      else if (f.key === 'studentName') auto[f.key] = s.name;
      else if (f.key === 'fathersNameBn') auto[f.key] = s.fathersNameBn || '';
      else if (f.key === 'fathersName') auto[f.key] = s.fathersName || '';
      else if (f.key === 'dateOfBirth') auto[f.key] = s.dateOfBirth || '';
      else if (f.key === 'className') auto[f.key] = s.currentClassName;
    });
    setFieldValues(auto);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData || !selectedStudent || !selectedTemplate) return;
    for (const f of selectedTemplate.fields) {
      if (f.required && f.type !== 'signature' && !fieldValues[f.key]?.trim()) {
        showToast('error', t('fieldRequiredToast', { field: f.labelBn })); return;
      }
    }
    try {
      const id = await issueNewCertificate(
        userData.madrasahId!, userData.id, userData.name,
        userData.role as 'madrasa_admin' | 'principal',
        {
          templateId:    selectedTemplate.id,
          templateType:  selectedTemplate.type,
          studentId:     selectedStudent.id,
          studentName:   selectedStudent.name,
          studentNameBn: selectedStudent.nameBangla || selectedStudent.name,
          className:     selectedStudent.currentClassName,
          academicYear:  new Date().getFullYear().toString(),
          data:          { ...fieldValues, issueDate },
          issueDate,
          remarks: remarks || undefined,
        }
      );
      showToast('success', t('certIssued'));
      router.push(`/dashboard/madrasa-admin/certificates/${id}`);
    } catch { showToast('error', t('issueFailed')); }
    finally { setSaving(false); }
  };

  if (loading || loadingData) return (
    <DashboardLayout>
      <div className="space-y-4"><SkeletonList count={4} height="h-16" rounded="rounded-xl" /></div>
    </DashboardLayout>
  );

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('issueNewTitle')}</h1>
          <p className="text-sm text-gray-500 mt-1">{t('issueNewSubtitle')}</p>
        </div>

        {templates.length === 0 ? (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-6 text-center">
            <p className="text-amber-800 font-medium">{t('noTemplates')}</p>
            <p className="text-amber-700 text-sm mt-1">{t('createTemplateFirst')}</p>
            <Link href="/dashboard/madrasa-admin/certificates/templates"
              className="mt-3 inline-block text-sm text-[#1B4F72] font-medium">
              {t('goToTemplatesPage')}
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {/* Left */}
              <div className="lg:col-span-2 space-y-5">

                {/* Template Type */}
                <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
                  <h2 className="font-semibold text-gray-900 mb-3">{t('selectCertType')}</h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {templates.map(tmplItem => (
                      <button key={tmplItem.id} type="button" onClick={() => setSelectedTemplate(tmplItem)}
                        className={`p-3 border-2 rounded-lg text-left transition-colors ${
                          selectedTemplate?.id === tmplItem.id
                            ? 'border-[#1B4F72] bg-blue-50'
                            : 'border-gray-200 hover:border-gray-300'
                        }`}>
                        <p className="font-medium text-sm">{tmplItem.typeNameBn}</p>
                        <p className="text-xs text-gray-400 mt-0.5">{tmplItem.typeName}</p>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Student Search */}
                <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
                  <h2 className="font-semibold text-gray-900 mb-3">{t('selectStudentTitle')}</h2>
                  {selectedStudent ? (
                    <div className="flex items-center justify-between p-3 bg-green-50 border border-green-200 rounded-lg">
                      <div>
                        <p className="font-medium text-green-900">{selectedStudent.nameBangla || selectedStudent.name}</p>
                        <p className="text-xs text-green-700">{selectedStudent.studentId} | {selectedStudent.currentClassName}</p>
                      </div>
                      <button type="button" onClick={() => { setSelectedStudent(null); setFieldValues({}); }}
                        className="text-red-500 hover:text-red-700 p-3.5 -m-3.5" aria-label={tc('close')}>
                        <X size={16} />
                      </button>
                    </div>
                  ) : (
                    <div className="relative">
                      <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                      <input
                        type="text" placeholder={t('searchStudentPlaceholder')}
                        value={studentSearch} onChange={e => setStudentSearch(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                      />
                      {filteredStudents.length > 0 && (
                        <div className="absolute top-full left-0 right-0 bg-white border border-gray-200 rounded-lg shadow-lg z-10 max-h-48 overflow-y-auto mt-1">
                          {filteredStudents.slice(0, 10).map(s => (
                            <button key={s.id} type="button" onClick={() => selectStudent(s)}
                              className="w-full text-left px-4 py-2.5 hover:bg-gray-50 text-sm border-b border-gray-50 last:border-0">
                              <p className="font-medium">{s.nameBangla || s.name}</p>
                              <p className="text-xs text-gray-400">{s.studentId} | {s.currentClassName}</p>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Dynamic Fields */}
                {selectedTemplate && (
                  <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
                    <h2 className="font-semibold text-gray-900 mb-4">{t('fillCertInfo')}</h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {selectedTemplate.fields.filter(f => f.type !== 'signature').map(f => (
                        <div key={f.key}>
                          <label className="block text-sm font-medium text-gray-700 mb-1">
                            {f.labelBn}{f.required && <span className="text-red-500 ml-0.5">*</span>}
                          </label>
                          <input
                            type={f.type === 'date' ? 'date' : 'text'}
                            value={fieldValues[f.key] || ''}
                            onChange={e => setFieldValues(p => ({ ...p, [f.key]: e.target.value }))}
                            required={f.required}
                            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                          />
                        </div>
                      ))}
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">
                          {t('issueDateRequired')} <span className="text-red-500">*</span>
                        </label>
                        <input type="date" value={issueDate} onChange={e => setIssueDate(e.target.value)} required
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                      </div>
                    </div>
                    <div className="mt-4">
                      <label className="block text-sm font-medium text-gray-700 mb-1">{t('remarksOptional')}</label>
                      <textarea value={remarks} onChange={e => setRemarks(e.target.value)} rows={2}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72] resize-none" />
                    </div>
                  </div>
                )}
              </div>

              {/* Right Summary */}
              <div>
                <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 sticky top-4">
                  <h2 className="font-semibold text-gray-900 mb-4">{t('summaryTitle')}</h2>
                  <div className="space-y-3 text-sm">
                    {[
                      { label: t('summaryCertType'),  value: selectedTemplate?.typeNameBn || '—' },
                      { label: t('summaryStudentName'), value: selectedStudent?.nameBangla || selectedStudent?.name || '—' },
                      { label: t('summaryClass'),       value: selectedStudent?.currentClassName || '—' },
                      { label: t('summaryIssueDate'), value: issueDate },
                      { label: t('summaryIssuedBy'),   value: userData?.name || '—' },
                    ].map(r => (
                      <div key={r.label} className="flex justify-between">
                        <span className="text-gray-500">{r.label}</span>
                        <span className="font-medium text-gray-900 text-right max-w-[140px] truncate">{r.value}</span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-5 space-y-2">
                    <button type="submit" disabled={saving || !selectedStudent || !selectedTemplate}
                      className="w-full flex items-center justify-center gap-2 py-2.5 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154066] disabled:opacity-50 disabled:cursor-not-allowed">
                      {saving ? <><span className="h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin" />{t('issuing')}</> : <><Save size={16} />{t('issueCertBtn')}</>}
                    </button>
                    <Link href="/dashboard/madrasa-admin/certificates"
                      className="w-full flex items-center justify-center py-2.5 border border-gray-300 text-gray-700 rounded-lg text-sm hover:bg-gray-50">
                      {tc('cancel')}
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </form>
        )}
      </div>
    </DashboardLayout>
  );
}
