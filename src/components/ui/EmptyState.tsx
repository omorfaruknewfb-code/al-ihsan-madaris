'use client';

// M9 ফিক্স (Supplement v1.1 §২.৫) — "Empty State" স্ট্যান্ডার্ড কম্পোনেন্ট হিসেবে
// তালিকাভুক্ত ছিল ("কোনো data না থাকলে illustration + message") কিন্তু বাস্তবে প্রতিটা
// পেজ নিজের মতো ইনলাইন লিখেছিল — styling/icon/wording একটার সাথে আরেকটার মিলছিল না।
// এই শেয়ার্ড কম্পোনেন্ট দিয়ে সব পেজে একই রকম, consistent empty-state দেখাবে।

import { type LucideIcon, Inbox } from 'lucide-react';
import Link from 'next/link';

interface EmptyStateAction {
  label: string;
  href?: string;
  onClick?: () => void;
}

interface EmptyStateProps {
  /** Lucide icon component — না দিলে ডিফল্ট Inbox icon দেখাবে */
  icon?: LucideIcon;
  /** মূল বার্তা — যেমন "কোনো ছাত্র নেই" */
  title: string;
  /** ঐচ্ছিক sub-text — যেমন "নতুন ছাত্র ভর্তি করে শুরু করুন" */
  description?: string;
  /** ঐচ্ছিক action বাটন — লিংক অথবা onClick */
  action?: EmptyStateAction;
  /** ছোট variant — টেবিলের ভেতরে/কম্প্যাক্ট জায়গায় ব্যবহারের জন্য (কম padding) */
  compact?: boolean;
}

export function EmptyState({ icon: Icon = Inbox, title, description, action, compact = false }: EmptyStateProps) {
  return (
    <div className={`flex flex-col items-center justify-center text-center ${compact ? 'py-8' : 'py-16'}`}>
      <Icon size={compact ? 32 : 40} className="text-gray-300 mb-3" />
      <p className="text-gray-400 font-medium">{title}</p>
      {description && <p className="text-xs text-gray-400 mt-1 max-w-xs">{description}</p>}
      {action && (
        action.href ? (
          <Link
            href={action.href}
            className="mt-4 text-sm px-4 py-2 rounded-lg bg-[#1B4F72] text-white hover:bg-[#154360] transition-colors"
          >
            {action.label}
          </Link>
        ) : (
          <button
            onClick={action.onClick}
            className="mt-4 text-sm px-4 py-2 rounded-lg bg-[#1B4F72] text-white hover:bg-[#154360] transition-colors"
          >
            {action.label}
          </button>
        )
      )}
    </div>
  );
}
