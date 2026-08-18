'use client';

// ============================================================
// PasswordInput — শেয়ার্ড component, Blueprint Supplement v1.2 §৫
// (Password Field — চোখের আইকন Show/Hide)
// ============================================================
// এতদিন প্রতিটি password field আলাদাভাবে নিজের eye-icon toggle লিখছিল
// (login, signup, profile/password, reset-password, settings-এ ৫ বার
// প্রায় হুবহু কোড duplicate)। আর কিছু জায়গায় (Financial Void Confirm —
// fees/accounts/zakat-fund void, super-admin madrasa delete) eye-icon
// একেবারেই ছিল না — Blueprint Supplement v1.2 §৫.১-এর তালিকা অনুযায়ী
// এটাও বাধ্যতামূলক। এই component দিয়ে নতুন জায়গায় সহজে বসানো যাবে;
// ভবিষ্যতে পুরনো ৫টা জায়গাও ধাপে ধাপে এটাতে migrate করা যাবে।
//
// aria-label-এর জন্য 'auth' namespace-এর showPassword/hidePassword key
// ব্যবহার হচ্ছে — এই namespace bn.json/en.json-এ global (route-নির্ভর নয়),
// তাই যেকোনো page থেকে safe-ভাবে কল করা যায়।

import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useTranslations } from 'next-intl';

interface PasswordInputProps {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  name?: string;
  placeholder?: string;
  autoComplete?: string;
  required?: boolean;
  disabled?: boolean;
  /** পুরো input-এর className override করতে চাইলে (default: login/signup-এর সাথে সামঞ্জস্যপূর্ণ style) */
  inputClassName?: string;
  /** শুধু focus ring রঙ বদলাতে চাইলে (যেমন Void Confirm-এ লাল রঙ) — inputClassName না দিলে এটা apply হবে */
  focusRingClassName?: string;
}

export function PasswordInput({
  value,
  onChange,
  id,
  name,
  placeholder = '••••••••',
  autoComplete = 'current-password',
  required = false,
  disabled = false,
  inputClassName,
  focusRingClassName = 'focus:ring-[#2E86AB] focus:border-transparent',
}: PasswordInputProps) {
  const [show, setShow] = useState(false);
  const t = useTranslations('auth');

  return (
    <div className="relative">
      <input
        type={show ? 'text' : 'password'}
        id={id}
        name={name}
        required={required}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        suppressHydrationWarning
        className={
          inputClassName ||
          `w-full border border-gray-300 rounded-xl px-4 py-3 pr-11 text-sm focus:outline-none focus:ring-2 ${focusRingClassName} transition-all disabled:opacity-50 disabled:cursor-not-allowed`
        }
      />
      <button
        type="button"
        onClick={() => setShow((s) => !s)}
        aria-label={show ? t('hidePassword') : t('showPassword')}
        aria-pressed={show}
        className="absolute right-0 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors p-3.5"
      >
        {show ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
}
