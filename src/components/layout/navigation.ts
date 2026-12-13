import { CirclePlus, FileDown, ScrollText, Settings, Users, Wallet, type LucideIcon } from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  /** Match the path exactly (used for the home route). */
  end?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Transactions', shortLabel: 'Ledger', icon: ScrollText, end: true },
  { to: '/transactions/new', label: 'Add Transaction', shortLabel: 'Add', icon: CirclePlus },
  { to: '/clients', label: 'Clients', shortLabel: 'Clients', icon: Users },
  { to: '/payments', label: 'Payments', shortLabel: 'Payments', icon: Wallet },
  { to: '/reports', label: 'Reports & Exports', shortLabel: 'Exports', icon: FileDown },
  { to: '/settings', label: 'Settings', shortLabel: 'Settings', icon: Settings },
];

export function initialsOf(text: string | null | undefined): string {
  const words = (text ?? '').replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean);
  if (words.length === 0) return 'SA';
  return (words[0][0] + (words[1]?.[0] ?? words[0][1] ?? '')).toUpperCase();
}
