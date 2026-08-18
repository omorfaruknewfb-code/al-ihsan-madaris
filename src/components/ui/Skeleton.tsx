'use client';

// M8 ফিক্স (Supplement v1.1 §২.৫, §৬.২) — "Loading Skeleton" স্ট্যান্ডার্ড কম্পোনেন্ট হিসেবে
// তালিকাভুক্ত ছিল ("সব data-fetching component-এ Skeleton Screen") কিন্তু বাস্তবে প্রতিটা
// পেজ নিজের মতো ইনলাইন `animate-pulse` div লিখেছিল — height/rounded/gap একটার সাথে আরেকটার
// মিলছিল না (h-12/h-14/h-16/h-24/h-28/h-32/h-48/h-72, rounded-lg/rounded-xl, ইত্যাদি ছড়িয়ে ছিল)।
// EmptyState.tsx যেভাবে standardize হয়েছিল, ঠিক সেভাবেই এই শেয়ার্ড কম্পোনেন্ট দিয়ে সব পেজে
// একই রকম, consistent loading state দেখাবে।

interface SkeletonProps {
  /** Tailwind height class — ডিফল্ট 'h-12' */
  height?: string;
  /** Tailwind width class — ডিফল্ট 'w-full' */
  width?: string;
  /** Tailwind rounded class — ডিফল্ট 'rounded-lg' */
  rounded?: string;
  className?: string;
}

/** একটা একক placeholder bar/block — custom layout-এর জন্য বেস প্রিমিটিভ */
export function Skeleton({ height = 'h-12', width = 'w-full', rounded = 'rounded-lg', className = '' }: SkeletonProps) {
  return <span aria-hidden="true" className={`block ${width} ${height} ${rounded} bg-gray-100 animate-pulse ${className}`} />;
}

interface SkeletonListProps {
  /** কতটা bar দেখাবে — ডিফল্ট 3 */
  count?: number;
  height?: string;
  rounded?: string;
  /** Tailwind space-y class — ডিফল্ট 'space-y-2' */
  gap?: string;
  className?: string;
}

/** সবচেয়ে বেশি ব্যবহৃত প্যাটার্ন — টেবিল/লিস্ট রো-এর জন্য N-টা stacked bar (report page, list page ইত্যাদি) */
export function SkeletonList({ count = 3, height = 'h-12', rounded = 'rounded-lg', gap = 'space-y-2', className = '' }: SkeletonListProps) {
  return (
    <div className={`${gap} ${className}`}>
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} height={height} rounded={rounded} />
      ))}
    </div>
  );
}

interface SkeletonGridProps {
  /** কতটা card দেখাবে — ডিফল্ট 4 */
  count?: number;
  height?: string;
  /** Tailwind grid-cols class — ডিফল্ট 'grid-cols-2' */
  cols?: string;
  /** Tailwind gap class — ডিফল্ট 'gap-4' */
  gap?: string;
  className?: string;
}

/** Stat card / summary card গ্রিডের জন্য (Dashboard stat card, balance sheet card ইত্যাদি) */
export function SkeletonGrid({ count = 4, height = 'h-28', cols = 'grid-cols-2', gap = 'gap-4', className = '' }: SkeletonGridProps) {
  return (
    <div className={`grid ${cols} ${gap} ${className}`}>
      {Array.from({ length: count }).map((_, i) => (
        <Skeleton key={i} height={height} rounded="rounded-xl" />
      ))}
    </div>
  );
}
