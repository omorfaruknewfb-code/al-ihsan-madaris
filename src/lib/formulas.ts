/**
 * Blueprint Supplement v1.1 §৮.৩ — Unit Tests (Jest + React Testing Library):
 * "Salary calculation formula", "Permission check logic" ইত্যাদি টেস্ট করা বাধ্যতামূলক।
 *
 * এই ফাইলটি এমন pure, side-effect-free ফাংশনগুলো এক জায়গায় রাখে যেগুলো আগে
 * সরাসরি component-এর ভেতরে (JSX/state-এর সাথে মিশে) লেখা ছিল, ফলে আলাদাভাবে
 * টেস্ট করা যেত না। এখানে সরিয়ে আনার ফলে component-এর আচরণ অপরিবর্তিত থাকে
 * (একই লজিক, শুধু import করা হচ্ছে), কিন্তু এখন `formulas.test.ts`-এ isolation-এ
 * টেস্ট করা সম্ভব।
 */

// ── Blueprint §৮.১ — Salary Formula ──
// নেট বেতন = মূল বেতন + ভাতাসমূহ − অগ্রিম কর্তন − অননুমোদিত অনুপস্থিতি কর্তন
// Approved Leave-এর দিনে কর্তন হয় না — শুধু unapprovedAbsenceDays ব্যবহার হয়।
export interface SalaryCalculationInput {
  basicSalary: number;
  bonus?: number;
  houseRentAllowance?: number;
  otherAllowance?: number;
  advanceDeduction?: number;
  unapprovedAbsenceDays?: number;
}

export interface SalaryCalculationResult {
  base: number;
  allowances: number;
  dailyRate: number;
  absenceDeduction: number;
  net: number;
}

export function calculateNetSalary(input: SalaryCalculationInput): SalaryCalculationResult {
  const base = input.basicSalary || 0;
  const allowances = (input.bonus || 0) + (input.houseRentAllowance || 0) + (input.otherAllowance || 0);
  const dailyRate = base / 30;
  const absenceDeduction = dailyRate * (input.unapprovedAbsenceDays || 0);
  const net = base + allowances - (input.advanceDeduction || 0) - absenceDeduction;
  // নেট বেতন কখনো ঋণাত্মক হবে না
  return { base, allowances, dailyRate, absenceDeduction, net: Math.max(0, Math.round(net)) };
}

// ── Blueprint M16 / §৮.৫ — Loan Approval Tier ──
// ≤৫,০০০ → Accountant | ৫,০০১–৫০,০০০ → Principal | ৫০,০০১+ → Madrasa Admin
// নোট: tier স্ট্রিং 'admin' (Firestore-এ approvalThreshold ফিল্ডে যা সংরক্ষিত হয়) —
// এটা userData.role ('madrasa_admin')-এর থেকে ভিন্ন vocabulary, দুটো গুলিয়ে ফেলা যাবে না।
export type LoanApprovalTier = 'accountant' | 'principal' | 'admin';

export function getLoanApprovalTier(amount: number): LoanApprovalTier {
  if (amount <= 5000) return 'accountant';
  if (amount <= 50000) return 'principal';
  return 'admin';
}

export function canApproveLoanTier(userRole: string, tier: LoanApprovalTier): boolean {
  if (userRole === 'madrasa_admin') return true; // সব Tier
  if (userRole === 'principal') return tier === 'principal' || tier === 'accountant';
  if (userRole === 'accountant') return tier === 'accountant';
  return false;
}

// ── Blueprint Supplement v1.2 §৫ — Password Strength ──
// স্কোর ০-৪: length>=8, uppercase, number, special character — প্রতিটির জন্য ১ পয়েন্ট
export function getPasswordStrength(password: string): number {
  let score = 0;
  if (password.length >= 8) score++;
  if (/[A-Z]/.test(password)) score++;
  if (/[0-9]/.test(password)) score++;
  if (/[!@#$%^&*]/.test(password)) score++;
  return score;
}

// ── Blueprint Supplement v1.2 §২.৫ — Bangladeshi Mobile Number Validation ──
// ঠিক ১১ সংখ্যা, 01 দিয়ে শুরু, তৃতীয় সংখ্যা 3-9 (01[3-9]XXXXXXXX)
export function isValidBangladeshiMobile(phone: string): boolean {
  return /^01[3-9]\d{8}$/.test(phone);
}
