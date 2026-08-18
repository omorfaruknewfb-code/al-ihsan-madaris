'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Script from 'next/script';
import { createUserWithEmailAndPassword, sendEmailVerification, deleteUser } from 'firebase/auth';
import { getPasswordStrength, isValidBangladeshiMobile } from '@/lib/formulas';
import { auth } from '@/lib/firebase';
import { useTranslations } from 'next-intl';
import { GraduationCap, CheckCircle, ShieldCheck, Send } from 'lucide-react';
import { LegalModal } from '@/components/legal/LegalModal';
import { LanguageToggle } from '@/components/layout/LanguageToggle';
import { PasswordInput } from '@/components/ui/PasswordInput';

const DISTRICTS = ['ঢাকা','চট্টগ্রাম','রাজশাহী','খুলনা','বরিশাল','সিলেট','রংপুর','ময়মনসিংহ','কুমিল্লা','গাজীপুর','নারায়ণগঞ্জ','অন্যান্য'];
const TYPES = ['কওমি','আলিয়া','হাফেজিয়া','ইবতেদায়ী','দাখিল','আলিম','ফাজিল','কামিল','অন্যান্য'];
const DESIGNATIONS = ['মুহতামিম','পরিচালক','অধ্যক্ষ','সহকারী পরিচালক'];
// canonical stored value বাংলা থাকে (madrasas/users document-এ district/madrasaType/designation
// field হিসেবে সংরক্ষিত হয়, super-admin/madrasas ও settings পেজের সাথে সামঞ্জস্যপূর্ণ); dropdown-এ
// display-র জন্য নিচের key-map দিয়ে ভাষা-অনুযায়ী label দেখানো হয় (SECURITY FIX M-02)
const DISTRICT_KEYS: Record<string, string> = {
  'ঢাকা':'dhaka','চট্টগ্রাম':'chittagong','রাজশাহী':'rajshahi','খুলনা':'khulna','বরিশাল':'barisal',
  'সিলেট':'sylhet','রংপুর':'rangpur','ময়মনসিংহ':'mymensingh','কুমিল্লা':'comilla','গাজীপুর':'gazipur',
  'নারায়ণগঞ্জ':'narayanganj','অন্যান্য':'other',
};
const TYPE_KEYS: Record<string, string> = {
  'কওমি':'qawmi','আলিয়া':'aliya','হাফেজিয়া':'hafezia','ইবতেদায়ী':'ebtedayi','দাখিল':'dakhil',
  'আলিম':'alim','ফাজিল':'fazil','কামিল':'kamil','অন্যান্য':'other',
};
const DESIGNATION_KEYS: Record<string, string> = {
  'মুহতামিম':'muhtamim','পরিচালক':'director','অধ্যক্ষ':'principal','সহকারী পরিচালক':'assistantDirector',
};
function getSignupLabel(t: (k: string) => string, ns: 'signupDistricts' | 'signupMadrasaTypes' | 'signupDesignations', keys: Record<string, string>, bnValue: string): string {
  const key = keys[bnValue];
  return key ? t(`${ns}.${key}`) : bnValue;
}

type Step = 1 | 2 | 3;

interface FormData {
  nameBangla: string; name: string; address: string; district: string;
  madrasaType: string; eiin: string; approxStudents: string;
  adminName: string; designation: string; phone: string;
  email: string; password: string; confirmPassword: string;
  agreedToTerms: boolean;
}

export default function SignupPage() {
  const router = useRouter();
  const t = useTranslations('auth');
  const tc = useTranslations('common');
  const [step, setStep] = useState<Step>(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [legalModal, setLegalModal] = useState<'terms' | 'privacy' | null>(null);

  // ── Mobile OTP Verification — Supplement v1.2 §৬.১[C] (Sandbox Mode) ──
  // NOTE: handleSendOtp/handleVerifyOtp নিচে ইচ্ছাকৃতভাবে stub করা (SMS provider
  // খরচ এড়াতে zero-cost deploy পর্যায়ে) — তাই generatedOtp/otpExpiresAt-এর
  // setter এখন ব্যবহৃত হয় না। বাস্তব OTP sending সক্রিয় করার সময় এগুলো
  // handleSendOtp-এর ভেতরে ব্যবহার করতে হবে।
  const [otpSent, setOtpSent] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [generatedOtp, setGeneratedOtp] = useState('');
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [otpExpiresAt, setOtpExpiresAt] = useState<number | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [otpVerified, setOtpVerified] = useState(false);
  const [otpError, setOtpError] = useState('');
  const [otpSecondsLeft, setOtpSecondsLeft] = useState(0);
  // H-04 (সম্পূর্ণ) — মাদ্রাসার নাম duplicate warning (non-blocking, Blueprint v1.2 §2.5)
  const [nameDuplicateWarning, setNameDuplicateWarning] = useState(false);
  const [checkingNameDup, setCheckingNameDup] = useState(false);
  const [form, setForm] = useState<FormData>({
    nameBangla: '', name: '', address: '', district: '', madrasaType: 'কওমি',
    eiin: '', approxStudents: '',
    adminName: '', designation: 'মুহতামিম', phone: '', email: '',
    password: '', confirmPassword: '', agreedToTerms: false,
  });

  const set = (field: keyof FormData, value: string | boolean) => {
    setForm(prev => ({ ...prev, [field]: value }));
    // মোবাইল নম্বর পরিবর্তন হলে আগের OTP verification বাতিল
    if (field === 'phone') {
      setOtpVerified(false);
      setOtpSent(false);
      setOtpInput('');
      setOtpError('');
    }
  };

  // Countdown for OTP validity (৫ মিনিট — Supplement v1.2 §৬.১[C])
  useEffect(() => {
    if (!otpExpiresAt) return;
    const interval = setInterval(() => {
      const left = Math.max(0, Math.floor((otpExpiresAt - Date.now()) / 1000));
      setOtpSecondsLeft(left);
      if (left === 0) clearInterval(interval);
    }, 1000);
    return () => clearInterval(interval);
  }, [otpExpiresAt]);

  // H-04 (সম্পূর্ণ) — মাদ্রাসার নাম duplicate warning, debounced (Blueprint v1.2 §2.5)
  // নন-ব্লকিং: শুধু warning দেখাবে, Signup আটকাবে না
  useEffect(() => {
    const name = form.nameBangla.trim();
    const timeout = setTimeout(async () => {
      if (name.length < 2) {
        setNameDuplicateWarning(false);
        setCheckingNameDup(false);
        return;
      }
      setCheckingNameDup(true);
      try {
        // শূন্য-খরচ Migration — Cloud Function (httpsCallable) বদলে Vercel API Route
        const res = await fetch('/api/signup/check-name', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nameBangla: name }),
        });
        const resultData = await res.json() as { duplicate?: boolean };
        setNameDuplicateWarning(!!resultData.duplicate);
      } catch {
        // নেটওয়ার্ক/ফাংশন সমস্যা হলে চুপচাপ ignore — এটা non-blocking hint মাত্র
        setNameDuplicateWarning(false);
      } finally {
        setCheckingNameDup(false);
      }
    }, 700);
    return () => clearTimeout(timeout);
  }, [form.nameBangla]);

  // শূন্য-খরচ Migration (Option 2 — PROMPT_2_শূন্য_খরচে_লাইভ.md ধাপ ৪): SMS
  // provider (Twilio/SSLCOMMERZ) খরচ এড়াতে Mobile OTP verification পুরোপুরি
  // বাদ দেওয়া হয়েছে। sendSignupOtp/verifySignupOtp Cloud Function আর deploy
  // করা হয় না, তাই এই দুটি হ্যান্ডলার এখন শুধু ব্যবহারকারীকে জানায় যে এই
  // ধাপ ঐচ্ছিক/নিষ্ক্রিয় — Signup আটকাবে না (validateStep2 দেখুন)। মোবাইল
  // যাচাই Paid Activation-এর আগে Super Admin manually করবেন।
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [otpSending, setOtpSending] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [otpVerifying, setOtpVerifying] = useState(false);

  const handleSendOtp = async () => {
    setOtpError(t('mobileVerifyOptional'));
  };

  const handleVerifyOtp = async () => {
    setOtpError(t('mobileVerifyOptional'));
  };

  // Password strength এখন src/lib/formulas.ts-এ extracted ও unit-tested (getPasswordStrength import করা হয়েছে উপরে)
  const pwdStrength = getPasswordStrength(form.password);
  const pwdColors = ['', 'bg-red-400', 'bg-yellow-400', 'bg-blue-400', 'bg-green-500'];
  const pwdLabels = ['', t('passwordStrengthWeak'), t('passwordStrengthMedium'), t('passwordStrengthGood'), t('passwordStrengthStrong')];

  const validateStep1 = () => {
    if (!form.nameBangla.trim()) return t('errorNameBanglaRequired');
    if (!form.district) return t('errorDistrictRequired');
    if (!form.approxStudents) return t('errorApproxStudentsRequired');
    return '';
  };

  const validateStep2 = () => {
    if (!form.adminName.trim()) return t('errorAdminNameRequired');
    if (!isValidBangladeshiMobile(form.phone)) return t('errorInvalidMobile');
    // পরীক্ষামূলক পর্যায়ে (শূন্য-খরচ deploy) Mobile OTP verification বাদ
    // দেওয়া হয়েছে — SMS provider খরচ এড়াতে। মোবাইল যাচাই Paid Activation-এর
    // আগে Super Admin manually করবেন (Blueprint Supplement v1.2 §৬.১[C])।
    if (!form.email.includes('@')) return t('errorInvalidEmailSignup');
    if (pwdStrength < 3) return t('errorStrongPasswordRequired');
    if (form.password !== form.confirmPassword) return t('pwdNoMatch');
    return '';
  };

  const goNext = () => {
    const err = step === 1 ? validateStep1() : step === 2 ? validateStep2() : '';
    if (err) { setError(err); return; }
    setError('');
    setStep((step + 1) as Step);
  };

  // SECURITY FIX (Audit H-03): reCAPTCHA v3 টোকেন জেনারেট করা।
  // NEXT_PUBLIC_RECAPTCHA_SITE_KEY কনফিগার করা না থাকলে (local/dev) sandbox
  // টোকেন পাঠানো হয় — Cloud Function-এ RECAPTCHA_SECRET_KEY কনফিগার করা থাকলেই
  // প্রকৃত যাচাই কার্যকর হয় (production checklist-এ উল্লেখ আছে)।
  const getRecaptchaToken = async (): Promise<string> => {
    const siteKey = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY;
    interface GrecaptchaWindow extends Window { grecaptcha?: { ready: (cb: () => void) => void; execute: (key: string, opts: { action: string }) => Promise<string> } }
    const w = window as GrecaptchaWindow;
    if (!siteKey || !w.grecaptcha) {
      return 'sandbox-recaptcha-token'; // dev/sandbox fallback — production-এ সাইট কী আবশ্যক
    }
    return new Promise((resolve) => {
      w.grecaptcha!.ready(async () => {
        const token = await w.grecaptcha!.execute(siteKey, { action: 'signup' });
        resolve(token);
      });
    });
  };

  const handleSubmit = async () => {
    if (!form.agreedToTerms) { setError(t('errorAgreeTermsRequired')); return; }
    setSubmitting(true);
    setError('');
    // SECURITY/RELIABILITY FIX (Audit CR-03, CR-04):
    // আগে client SDK সরাসরি `madrasas`/`users`/`settings` তিনটি collection-এ
    // setDoc() করতো — কিন্তু `users` write-এর সময় ব্যবহারকারীর কোনো Custom
    // Claim ছিল না বলে firestore.rules সেই write PERMISSION_DENIED দিয়ে
    // প্রত্যাখ্যান করতো, ফলে Self-Signup কখনো সম্পূর্ণ হতো না এবং Firebase Auth
    // account "orphan" (কোনো Firestore ডেটা ছাড়া) থেকে যেত। এখন পুরো Signup
    // একটি single atomic Cloud Function (`selfSignupComplete`)-এ করা হয়, এবং
    // ব্যর্থ হলে তৈরি হওয়া Auth account rollback (delete) করা হয় — যাতে একই
    // ইমেইল দিয়ে ব্যবহারকারী আবার চেষ্টা করতে পারেন।
    let createdUser: Awaited<ReturnType<typeof createUserWithEmailAndPassword>>['user'] | null = null;
    try {
      const userCred = await createUserWithEmailAndPassword(auth, form.email, form.password);
      createdUser = userCred.user;

      const recaptchaToken = await getRecaptchaToken();

      // শূন্য-খরচ Migration — Cloud Function (httpsCallable) বদলে Vercel API Route
      const idToken = await createdUser.getIdToken();
      const res = await fetch('/api/auth/signup-complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({
          madrasaInfo: {
            nameBangla: form.nameBangla, name: form.name, address: form.address,
            district: form.district, madrasaType: form.madrasaType,
            eiin: form.eiin, approxStudents: form.approxStudents,
          },
          adminInfo: {
            adminName: form.adminName, designation: form.designation,
            phone: form.phone, email: form.email,
          },
          recaptchaToken,
        }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || t('errorSignupGeneric'));
      }

      // Custom Claims সেট হয়ে গেছে সার্ভার-সাইডে — টোকেন রিফ্রেশ করে তা পিক-আপ করা
      await createdUser.getIdToken(true);

      // Blueprint v1.2 §৬.১[B] — Email Verification (mandatory before paid activation)
      try {
        await sendEmailVerification(createdUser);
      } catch {
        // non-fatal — user can resend later from settings; trial access still granted
      }

      router.push('/dashboard/madrasa-admin');
    } catch (e: unknown) {
      // ROLLBACK (Audit CR-04): Firestore/Cloud Function ধাপ ব্যর্থ হলে তৈরি হওয়া
      // Auth account মুছে দেওয়া হয়, যাতে ব্যবহারকারী একই ইমেইল দিয়ে পুনরায়
      // চেষ্টা করতে পারেন — "orphaned account" আটকে থাকা এড়াতে।
      const errorCode = (e as { code?: string }).code || '';
      if (createdUser && errorCode !== 'auth/email-already-in-use') {
        try { await deleteUser(createdUser); } catch { /* best-effort rollback */ }
      }
      const errMap: Record<string, string> = {
        'auth/email-already-in-use': t('errorEmailInUse'),
        'auth/weak-password': t('errorWeakPasswordShort'),
      };
      // API Route (/api/auth/signup-complete) থেকে আসা নির্দিষ্ট বাংলা error
      // message থাকলে সেটাই দেখানো হবে (Firebase Auth error code না থাকলে)
      const apiErrorMessage = !errorCode && e instanceof Error ? e.message : '';
      setError(errMap[errorCode] || apiErrorMessage || t('errorSignupGeneric'));
    } finally { setSubmitting(false); }
  };

  const stepTitles = [t('stepMadrasaInfo'), t('stepAdminInfo'), t('stepConfirm')];

  const recaptchaSiteKey = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY;

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#1B4F72] to-[#154060] flex items-center justify-center p-4 py-8">
      {/* SECURITY FIX (Audit H-03): reCAPTCHA v3 script — শুধু site key কনফিগার
          থাকলে লোড হবে; না থাকলে getRecaptchaToken() sandbox fallback ব্যবহার করবে। */}
      {recaptchaSiteKey && (
        <Script src={`https://www.google.com/recaptcha/api.js?render=${recaptchaSiteKey}`} strategy="lazyOnload" />
      )}
      <div className="w-full max-w-lg">
        <div className="flex justify-end mb-2">
          <LanguageToggle />
        </div>
        <div className="text-center mb-6">
          <div className="w-14 h-14 bg-white/20 rounded-2xl flex items-center justify-center mx-auto mb-3">
            <GraduationCap size={28} className="text-white" />
          </div>
          <h1 className="text-xl font-bold text-white">{tc('appName')}</h1>
          <p className="text-blue-200 text-xs">{t('signupTagline')}</p>
        </div>

        {/* Step indicator */}
        <div className="flex items-center justify-center gap-2 mb-6">
          {[1,2,3].map(s => (
            <div key={s} className="flex items-center gap-2">
              <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold transition-all ${step === s ? 'bg-white text-[#1B4F72]' : step > s ? 'bg-white/40 text-white' : 'bg-white/10 text-white/50'}`}>
                {step > s ? <CheckCircle size={16} /> : s}
              </div>
              {s < 3 && <div className={`w-12 h-0.5 ${step > s ? 'bg-white/60' : 'bg-white/20'}`} />}
            </div>
          ))}
        </div>

        <div className="bg-white rounded-2xl shadow-2xl p-6">
          <h2 className="text-lg font-bold text-gray-900 mb-1">{t('stepLabel', { n: step, title: stepTitles[step - 1] })}</h2>

          {error && <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg mb-4 text-sm">{error}</div>}

          {step === 1 && (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('madrasaNameBangla')}</label>
                <input value={form.nameBangla} onChange={e => set('nameBangla', e.target.value)} className="w-full border border-gray-300 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" placeholder={t('madrasaNamePlaceholder')} />
                {checkingNameDup && (
                  <p className="text-xs text-gray-400 mt-1">{t('checkingNameDuplicate')}</p>
                )}
                {!checkingNameDup && nameDuplicateWarning && (
                  <p className="text-xs text-amber-600 mt-1 flex items-center gap-1">
                    ⚠️ {t('nameDuplicateWarning')}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('madrasaNameEnglish')}</label>
                <input value={form.name} onChange={e => set('name', e.target.value)} className="w-full border border-gray-300 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" placeholder="Al-Ihsan Madrasa" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('fullAddress')}</label>
                <textarea value={form.address} onChange={e => set('address', e.target.value)} rows={2} className="w-full border border-gray-300 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72] resize-none" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('districtLabel')}</label>
                  <select value={form.district} onChange={e => set('district', e.target.value)} className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                    <option value="">{t('selectDistrict')}</option>
                    {DISTRICTS.map(d => <option key={d} value={d}>{getSignupLabel(t, 'signupDistricts', DISTRICT_KEYS, d)}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('madrasaTypeLabel')}</label>
                  <select value={form.madrasaType} onChange={e => set('madrasaType', e.target.value)} className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                    {TYPES.map(ty => <option key={ty} value={ty}>{getSignupLabel(t, 'signupMadrasaTypes', TYPE_KEYS, ty)}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('approxStudentsLabel')}</label>
                <input type="number" value={form.approxStudents} onChange={e => set('approxStudents', e.target.value)} className="w-full border border-gray-300 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" placeholder={t('approxStudentsPlaceholder')} />
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('fullNameLabel')}</label>
                <input value={form.adminName} onChange={e => set('adminName', e.target.value)} className="w-full border border-gray-300 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('designationLabel')}</label>
                  <select value={form.designation} onChange={e => set('designation', e.target.value)} className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                    {DESIGNATIONS.map(d => <option key={d} value={d}>{getSignupLabel(t, 'signupDesignations', DESIGNATION_KEYS, d)}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('mobileLabel')}</label>
                  <input value={form.phone} onChange={e => set('phone', e.target.value)} className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" placeholder="01XXXXXXXXX" />
                </div>
              </div>

              {/* Mobile OTP Verification — Supplement v1.2 §৬.১[C], Sandbox Mode */}
              <div className="bg-gray-50 border border-gray-200 rounded-xl p-3">
                {otpVerified ? (
                  <p className="text-sm text-green-700 flex items-center gap-1.5">
                    <CheckCircle size={15} /> {t('mobileVerifiedMsg')}
                  </p>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs text-gray-600 flex items-center gap-1.5">
                        <ShieldCheck size={14} className="text-gray-400" /> {t('mobileVerifyOptional')}
                      </p>
                      <button
                        type="button"
                        onClick={handleSendOtp}
                        disabled={otpSending || (otpSent && otpSecondsLeft > 0)}
                        className="flex items-center gap-1 text-xs font-medium text-[#2E86AB] hover:text-[#1B4F72] disabled:opacity-40 whitespace-nowrap"
                      >
                        <Send size={12} /> {otpSent ? t('resendOtp') : t('sendOtp')}
                      </button>
                    </div>
                    {otpSent && (
                      <div className="mt-2 flex gap-2 items-center">
                        <input
                          value={otpInput}
                          onChange={e => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          placeholder={t('otpPlaceholder')}
                          maxLength={6}
                          className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm tracking-widest focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                        />
                        <button
                          type="button"
                          onClick={handleVerifyOtp}
                          disabled={otpVerifying || otpInput.trim().length !== 6}
                          className="px-3 py-2 bg-[#1B4F72] text-white rounded-lg text-xs font-semibold hover:bg-[#154066] disabled:opacity-40"
                        >
                          {t('verifyOtp')}
                        </button>
                      </div>
                    )}
                    {otpSent && generatedOtp && (
                      <p className="text-[11px] text-amber-600 mt-1.5 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                        {t('sandboxOtpHint', { code: generatedOtp })}
                      </p>
                    )}
                    {otpSent && otpSecondsLeft > 0 && (
                      <p className="text-[11px] text-gray-400 mt-1">
                        {t('otpTimeLeft', { time: `${Math.floor(otpSecondsLeft / 60)}:${String(otpSecondsLeft % 60).padStart(2, '0')}` })}
                      </p>
                    )}
                    {otpError && <p className="text-xs text-red-500 mt-1">{otpError}</p>}
                  </>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('emailFieldRequired')}</label>
                <input type="email" value={form.email} onChange={e => set('email', e.target.value)} className="w-full border border-gray-300 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('passwordFieldRequired')}</label>
                <PasswordInput
                  value={form.password}
                  onChange={v => set('password', v)}
                  inputClassName="w-full border border-gray-300 rounded-xl px-4 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                />
                {form.password && (
                  <div className="mt-1.5">
                    <div className="flex gap-1 h-1.5">
                      {[1,2,3,4].map(i => <div key={i} className={`flex-1 rounded-full ${i <= pwdStrength ? pwdColors[pwdStrength] : 'bg-gray-200'}`} />)}
                    </div>
                    <p className="text-xs text-gray-500 mt-1">{pwdLabels[pwdStrength]}</p>
                  </div>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('confirmPasswordFieldRequired')}</label>
                <PasswordInput
                  value={form.confirmPassword}
                  onChange={v => set('confirmPassword', v)}
                  inputClassName="w-full border border-gray-300 rounded-xl px-4 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                />
                {form.confirmPassword && form.password !== form.confirmPassword && (
                  <p className="text-xs text-red-500 mt-1">{t('pwdNoMatch')}</p>
                )}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="bg-gray-50 rounded-xl p-4 space-y-2 text-sm">
                <div className="flex justify-between"><span className="text-gray-500">{t('summaryMadrasa')}</span><span className="font-medium">{form.nameBangla}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">{t('summaryDistrict')}</span><span>{form.district}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">{t('summaryType')}</span><span>{form.madrasaType}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">{t('summaryAdmin')}</span><span className="font-medium">{form.adminName}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">{t('summaryMobile')}</span><span>{form.phone}</span></div>
                <div className="flex justify-between"><span className="text-gray-500">{t('summaryEmail')}</span><span className="truncate max-w-[200px]">{form.email}</span></div>
              </div>
              <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 text-sm text-blue-800">
                <p className="font-semibold mb-1">{t('trialBannerTitle')}</p>
                <p className="text-xs">{t('trialBannerBody')}</p>
              </div>
              {!otpVerified && (
                <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-3 text-xs text-yellow-800">
                  ⚠️ {t('mobileNotVerifiedWarning')}
                </div>
              )}
              <label className="flex items-start gap-3 cursor-pointer">
                <input type="checkbox" checked={form.agreedToTerms} onChange={e => set('agreedToTerms', e.target.checked)} className="mt-0.5 w-4 h-4" />
                <span className="text-sm text-gray-700">
                  {t('agreeToTermsPrefix')}{' '}
                  <button type="button" onClick={() => setLegalModal('terms')} className="text-[#2E86AB] underline hover:text-[#1B4F72]">{t('termsLink')}</button>
                  {' '}{t('andWord')}{' '}
                  <button type="button" onClick={() => setLegalModal('privacy')} className="text-[#2E86AB] underline hover:text-[#1B4F72]">{t('privacyLink')}</button>
                  {' '}{t('agreeToTermsSuffix')}
                </span>
              </label>
            </div>
          )}

          <div className="flex gap-3 mt-6">
            {step > 1 && (
              <button onClick={() => { setStep((step - 1) as Step); setError(''); }} className="flex-1 py-2.5 border border-gray-300 rounded-xl text-sm font-medium hover:bg-gray-50">{t('backStep')}</button>
            )}
            {step < 3 ? (
              <button onClick={goNext} className="flex-1 py-2.5 bg-[#1B4F72] text-white rounded-xl text-sm font-semibold hover:bg-[#154066]">{t('nextStep')}</button>
            ) : (
              <button onClick={handleSubmit} disabled={submitting || !form.agreedToTerms} className="flex-1 py-2.5 bg-[#1B4F72] text-white rounded-xl text-sm font-semibold hover:bg-[#154066] disabled:opacity-50">
                {submitting ? t('submittingSignup') : t('completeSignup')}
              </button>
            )}
          </div>
        </div>

        <p className="text-center text-blue-200/70 text-sm mt-4">
          {t('alreadyHaveAccount')} <Link href="/login" className="text-white underline">{t('loginHeading')}</Link>
        </p>
      </div>

      <LegalModal type={legalModal} onClose={() => setLegalModal(null)} />
    </div>
  );
}
