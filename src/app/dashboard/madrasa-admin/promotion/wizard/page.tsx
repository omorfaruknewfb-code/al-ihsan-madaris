'use client';

// M10 — Promotion Wizard (4-Step Atomic Batched Write)
// Blueprint M10: "সব ৪ ধাপ একটি Firestore Batched Write-এ Atomic — ব্যর্থ হলে Rollback"

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { ArrowLeft, ArrowRight, Check, AlertTriangle, Loader2 } from 'lucide-react';
import {
  getAcademicYears, getClasses,
  getEligibleStudentsForPromotion, commitPromotion,
} from '@/services/promotion.service';
import type { PromotionStudentRecord, FareegeenStatus } from '@/types/promotion.types';
import { FAREEGEEN_STATUS_OPTIONS } from '@/constants/collections';

type Step = 1 | 2 | 3 | 4;

interface WizardYear { id: string; name?: string; nameBangla?: string; }
interface WizardClass { id: string; name?: string; nameBangla?: string; }

export default function PromotionWizardPage() {
  const t = useTranslations('promotion');
  const tc = useTranslations('common');
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();

  const STEPS = [
    { num: 1, label: t('stepYear') },
    { num: 2, label: t('stepStudentList') },
    { num: 3, label: t('stepApproval') },
    { num: 4, label: t('stepDone') },
  ];

  const [step, setStep] = useState<Step>(1);
  const [years, setYears]     = useState<WizardYear[]>([]);
  const [classes, setClasses] = useState<WizardClass[]>([]);
  const [fromYearId, setFromYearId]   = useState('');
  const [toYearId, setToYearId]       = useState('');
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
  const [students, setStudents]       = useState<PromotionStudentRecord[]>([]);
  const [loadingStud, setLoadingStud] = useState(true);
  const [committing, setCommitting]   = useState(false);
  const [committedId, setCommittedId] = useState('');
  const [commitError, setCommitError] = useState('');

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin', 'principal')) router.push('/dashboard');
  }, [loading, hasRole, router]);

  useEffect(() => {
    if (!userData?.madrasahId) return;
    Promise.all([getAcademicYears(userData.madrasahId), getClasses(userData.madrasahId)])
      .then(([y, c]) => { setYears(y); setClasses(c); })
      .catch(() => showToast('error', t('loadDataFailed')));
  }, [userData?.madrasahId, showToast, t]);

  const toggleClass = (id: string) =>
    setSelectedClassIds(prev => prev.includes(id) ? prev.filter(c => c !== id) : [...prev, id]);

  const loadStudents = async () => {
    if (!userData || !fromYearId || selectedClassIds.length === 0) return;
    try {
      const list = await getEligibleStudentsForPromotion(userData.madrasahId!, selectedClassIds);
      setStudents(list.map(s => ({ ...s, promotionStatus: 'promoted' as const })));
      setStep(2);
    } catch { showToast('error', t('loadStudentsFailed')); }
    finally { setLoadingStud(false); }
  };

  const updateStudent = (id: string, field: keyof PromotionStudentRecord, value: PromotionStudentRecord[keyof PromotionStudentRecord]) =>
    setStudents(prev => prev.map(s => s.studentId === id ? { ...s, [field]: value } : s));

  const handleCommit = async () => {
    if (!userData || !fromYearId || !toYearId) return;
    const fromYear = years.find(y => y.id === fromYearId);
    const toYear   = years.find(y => y.id === toYearId);
    setCommitting(true); setCommitError('');
    try {
      const id = await commitPromotion(
        userData.madrasahId!, userData.id, userData.name,
        fromYearId, fromYear?.name || fromYearId,
        toYearId,   toYear?.name   || toYearId,
        students
      );
      setCommittedId(id);
      setStep(4);
      showToast('success', t('promotionSuccess'));
    } catch (e) {
      setCommitError(e instanceof Error ? e.message : t('promotionFailedRollback'));
    } finally { setCommitting(false); }
  };

  const promoted   = students.filter(s => s.promotionStatus === 'promoted').length;
  const heldBack   = students.filter(s => s.promotionStatus === 'held_back').length;
  const fareegeen  = students.filter(s => s.isFareegeen).length;

  return (
    <DashboardLayout>
      <div className="space-y-5">
        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('wizardTitle')}</h1>
          <p className="text-sm text-gray-500 mt-1">{t('wizardSubtitle')}</p>
        </div>

        {/* Step Indicator */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4">
          <div className="flex items-center">
            {STEPS.map((s, idx) => (
              <div key={s.num} className="flex items-center flex-1">
                <div className="flex flex-col items-center">
                  <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold transition-colors ${
                    step > s.num ? 'bg-green-500 text-white' : step === s.num ? 'bg-[#1B4F72] text-white' : 'bg-gray-200 text-gray-500'
                  }`}>
                    {step > s.num ? <Check size={14} /> : s.num}
                  </div>
                  <span className={`text-xs mt-1 ${step === s.num ? 'text-[#1B4F72] font-semibold' : 'text-gray-400'}`}>
                    {s.label}
                  </span>
                </div>
                {idx < STEPS.length - 1 && (
                  <div className={`flex-1 h-0.5 mx-2 mb-4 ${step > s.num ? 'bg-green-400' : 'bg-gray-200'}`} />
                )}
              </div>
            ))}
          </div>
        </div>

        {/* ── Step 1 ── */}
        {step === 1 && (
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 space-y-5">
            <h2 className="font-semibold text-gray-900">{t('step1Title')}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('fromYearRequired')} <span className="text-red-500">*</span></label>
                <select value={fromYearId} onChange={e => setFromYearId(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                  <option value="">{t('selectOption')}</option>
                  {years.map(y => <option key={y.id} value={y.id}>{y.name || y.id}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('toYearRequired')} <span className="text-red-500">*</span></label>
                <select value={toYearId} onChange={e => setToYearId(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                  <option value="">{t('selectOption')}</option>
                  {years.filter(y => y.id !== fromYearId).map(y => <option key={y.id} value={y.id}>{y.name || y.id}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">{t('selectClassRequired')} <span className="text-red-500">*</span></label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {classes.map(cls => (
                  <button key={cls.id} type="button" onClick={() => toggleClass(cls.id)}
                    className={`p-3 border-2 rounded-lg text-sm transition-colors ${
                      selectedClassIds.includes(cls.id)
                        ? 'border-[#1B4F72] bg-blue-50 text-[#1B4F72] font-semibold'
                        : 'border-gray-200 text-gray-700 hover:border-gray-300'
                    }`}>
                    {cls.nameBangla || cls.name}
                  </button>
                ))}
              </div>
              {selectedClassIds.length > 0 && (
                <p className="text-xs text-gray-500 mt-2">{t('classesSelected', { count: selectedClassIds.length })}</p>
              )}
            </div>
            <div className="flex justify-end">
              <button onClick={loadStudents}
                disabled={!fromYearId || !toYearId || selectedClassIds.length === 0 || loadingStud}
                className="flex items-center gap-2 bg-[#1B4F72] text-white px-6 py-2.5 rounded-lg text-sm font-medium hover:bg-[#154066] disabled:opacity-50 disabled:cursor-not-allowed">
                {loadingStud ? <><Loader2 size={16} className="animate-spin" />{tc('loading')}</> : <>{t('viewStudentList')} <ArrowRight size={16} /></>}
              </button>
            </div>
          </div>
        )}

        {/* ── Step 2 ── */}
        {step === 2 && (
          <div className="space-y-4">
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 flex flex-wrap gap-4 text-sm">
              <span className="text-blue-800">{t('totalLabel')}: <strong>{students.length}</strong></span>
              <span className="text-green-800">{t('promotedLabel')}: <strong>{promoted}</strong></span>
              <span className="text-orange-800">{t('heldBackLabel')}: <strong>{heldBack}</strong></span>
              <span className="text-purple-800">{t('fareegeenLabel')}: <strong>{fareegeen}</strong></span>
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="table-wrapper overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 border-b border-gray-100">
                      <th className="text-left px-4 py-3 font-semibold text-gray-700 min-w-[160px] sticky left-0 z-10 bg-gray-50">{t('colStudent')}</th>
                      <th className="text-left px-4 py-3 font-semibold text-gray-700">{t('colResult')}</th>
                      <th className="text-left px-4 py-3 font-semibold text-gray-700">{t('colNextClass')}</th>
                      <th className="text-left px-4 py-3 font-semibold text-gray-700">{t('colStatus')}</th>
                      <th className="text-left px-4 py-3 font-semibold text-gray-700">{t('colIsFareegeen')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {students.map(s => (
                      <tr key={s.studentId} className={`group ${s.isFareegeen ? 'bg-purple-50' : 'hover:bg-gray-50'}`}>
                        <td className={`px-4 py-3 sticky left-0 z-10 group-hover:bg-gray-50 ${s.isFareegeen ? 'bg-purple-50' : 'bg-white'}`}>
                          <p className="font-medium text-gray-900">{s.studentNameBn || s.studentName}</p>
                          <p className="text-xs text-gray-400">{s.studentIdCode}</p>
                          <p className="text-xs text-blue-600">{s.fromClassName}</p>
                        </td>
                        <td className="px-4 py-3">
                          {s.result ? (
                            <span className={`px-2 py-0.5 rounded text-xs font-medium ${s.result === 'F' ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`}>
                              {s.result}
                            </span>
                          ) : '—'}
                        </td>
                        <td className="px-4 py-3">
                          {!s.isFareegeen && (
                            <select value={s.toClassId || ''} onChange={e => updateStudent(s.studentId, 'toClassId', e.target.value)}
                              className="text-sm border border-gray-300 rounded px-2 py-1 focus:outline-none w-36">
                              <option value="">{t('selectOption')}</option>
                              {classes.map(c => <option key={c.id} value={c.id}>{c.nameBangla || c.name}</option>)}
                            </select>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <select value={s.promotionStatus} disabled={s.isFareegeen}
                            onChange={e => updateStudent(s.studentId, 'promotionStatus', e.target.value)}
                            className="text-sm border border-gray-300 rounded px-2 py-1 focus:outline-none disabled:opacity-50">
                            <option value="promoted">{t('colPromoted')}</option>
                            <option value="held_back">{t('colHeldBack')}</option>
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <input type="checkbox" checked={s.isFareegeen}
                              onChange={e => {
                                updateStudent(s.studentId, 'isFareegeen', e.target.checked);
                                updateStudent(s.studentId, 'promotionStatus', e.target.checked ? 'fareegeen' : 'promoted');
                                if (!e.target.checked) updateStudent(s.studentId, 'fareegeenStatus', undefined);
                              }}
                              className="h-4 w-4 text-[#1B4F72] rounded"
                            />
                            {s.isFareegeen && (
                              <select value={s.fareegeenStatus || ''} onChange={e => updateStudent(s.studentId, 'fareegeenStatus', e.target.value as FareegeenStatus)}
                                className="text-xs border border-gray-300 rounded px-1 py-1 focus:outline-none">
                                <option value="">{t('selectFareegeenStatus')}</option>
                                {FAREEGEEN_STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.labelBn}</option>)}
                              </select>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="flex justify-between">
              <button onClick={() => setStep(1)} className="flex items-center gap-2 px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50">
                <ArrowLeft size={16} /> {t('previous')}
              </button>
              <button onClick={() => setStep(3)} className="flex items-center gap-2 bg-[#1B4F72] text-white px-6 py-2.5 rounded-lg text-sm font-medium hover:bg-[#154066]">
                {t('goToApproval')} <ArrowRight size={16} />
              </button>
            </div>
          </div>
        )}

        {/* ── Step 3 ── */}
        {step === 3 && (
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 space-y-5">
            <h2 className="font-semibold text-gray-900">{t('step3Title')}</h2>

            <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 flex gap-3">
              <AlertTriangle size={20} className="text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-amber-800">{t('warningTitle')}</p>
                <p className="text-sm text-amber-700 mt-1">
                  {t('warningMessage')}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: t('totalStudentsLabel'),  value: students.length, color: 'bg-blue-50 text-blue-700' },
                { label: t('promotedLabel'),   value: promoted,        color: 'bg-green-50 text-green-700' },
                { label: t('heldBackLabel'),value: heldBack,        color: 'bg-orange-50 text-orange-700' },
                { label: t('fareegeenLabel'),    value: fareegeen,       color: 'bg-purple-50 text-purple-700' },
              ].map(s => (
                <div key={s.label} className={`${s.color} rounded-lg p-3`}>
                  <p className="text-xs opacity-75">{s.label}</p>
                  <p className="text-2xl font-bold">{s.value}</p>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-gray-500">{t('fromAcademicYear')}</p>
                <p className="font-medium">{years.find(y => y.id === fromYearId)?.name || fromYearId}</p>
              </div>
              <div>
                <p className="text-gray-500">{t('toAcademicYear')}</p>
                <p className="font-medium">{years.find(y => y.id === toYearId)?.name || toYearId}</p>
              </div>
            </div>

            {commitError && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">{commitError}</div>
            )}

            <div className="flex justify-between">
              <button onClick={() => setStep(2)} className="flex items-center gap-2 px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50">
                <ArrowLeft size={16} /> {t('previous')}
              </button>
              <button onClick={handleCommit} disabled={committing}
                className="flex items-center gap-2 bg-green-600 text-white px-6 py-2.5 rounded-lg text-sm font-medium hover:bg-green-700 disabled:opacity-50">
                {committing ? <><Loader2 size={16} className="animate-spin" />{t('promoting')}</> : <><Check size={16} />{t('confirmPromotion')}</>}
              </button>
            </div>
          </div>
        )}

        {/* ── Step 4 ── */}
        {step === 4 && (
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-12 text-center">
            <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-4">
              <Check size={32} className="text-green-600" />
            </div>
            <h2 className="text-xl font-bold text-gray-900 mb-2">{t('promotionComplete')}</h2>
            <p className="text-gray-600 mb-1">{t('studentsPromotedMsg', { count: promoted })}</p>
            {fareegeen > 0 && <p className="text-gray-600 mb-4">{t('fareegeenCountMsg', { count: fareegeen })}</p>}
            <p className="text-xs text-gray-400 mb-6">{t('recordIdLabel', { id: committedId })}</p>
            <div className="flex justify-center gap-3">
              <Link href="/dashboard/madrasa-admin/promotion"
                className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50">
                {t('backToPromotionList')}
              </Link>
              <Link href="/dashboard/madrasa-admin"
                className="px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154066]">
                {t('goToDashboard')}
              </Link>
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
