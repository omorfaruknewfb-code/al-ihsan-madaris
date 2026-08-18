/**
 * Icon Chip Color Palette (Blueprint v1.1 §2.2 Color System)
 *
 * Dashboard stat-card / quick-link icon chips must only use these
 * Blueprint-approved brand colors instead of ad hoc Tailwind tints
 * (bg-purple-50, bg-indigo-50, bg-pink-50, etc.).
 *
 * Usage:
 *   import { ICON_CHIP, ICON_SOLID } from '@/constants/iconColors';
 *   <div className={ICON_CHIP.primary}>...</div>       // soft tint chip (quick links)
 *   <div className={ICON_SOLID.success}>...</div>       // solid circle (stat cards)
 */

export type IconColorKey = 'primary' | 'accent' | 'success' | 'warning' | 'danger' | 'islamicGreen';

/** Soft tinted chip — text + 10% background — for quick-link / list icon chips */
export const ICON_CHIP: Record<IconColorKey, string> = {
  primary: 'text-[#1B4F72] bg-[#1B4F72]/10',
  accent: 'text-[#2E86AB] bg-[#2E86AB]/10',
  success: 'text-[#27AE60] bg-[#27AE60]/10',
  warning: 'text-[#F39C12] bg-[#F39C12]/10',
  danger: 'text-[#E74C3C] bg-[#E74C3C]/10',
  islamicGreen: 'text-[#1D6A3A] bg-[#1D6A3A]/10',
};

/** Solid color circle — white icon on brand-color background — for headline stat cards */
export const ICON_SOLID: Record<IconColorKey, string> = {
  primary: 'bg-[#1B4F72]',
  accent: 'bg-[#2E86AB]',
  success: 'bg-[#27AE60]',
  warning: 'bg-[#F39C12]',
  danger: 'bg-[#E74C3C]',
  islamicGreen: 'bg-[#1D6A3A]',
};
