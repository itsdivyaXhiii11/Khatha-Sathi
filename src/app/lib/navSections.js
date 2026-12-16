// Single source of truth for app sections — used by the desktop left rail,
// the mobile "More" sheet and (via BottomNav) the bottom bar. Every feature
// in the app appears here; nothing is reachable only by URL or voice command.
import {
  Home, Users, MessageCircleQuestion, BarChart3, ScrollText, ShieldAlert,
  Camera, Package, FileText, Bot, Settings as SettingsIcon, Calculator, Warehouse, KeyRound
} from 'lucide-react';

export const SECTIONS = [
  { id: 'home', path: '/', icon: Home, label: 'nav.home' },
  { id: 'customers', path: '/customers', icon: Users, label: 'nav.customers' },
  { id: 'ask', path: '/ask', icon: MessageCircleQuestion, label: 'nav.ask' },
  { id: 'reports', path: '/reports', icon: BarChart3, label: 'nav.reports' },
  { id: 'audit', path: '/audit', icon: ScrollText, label: 'audit.title' },
  { id: 'disputes', path: '/disputes', icon: ShieldAlert, label: 'disputes.title' },
  { id: 'statement', path: '/customers', icon: FileText, label: 'statement.title' },
  { id: 'bahi', path: '/bahi', icon: Camera, label: 'bahi.title' },
  { id: 'khata', path: '/khata', icon: Package, label: 'khata.title' },
  { id: 'chotu', path: '/chotu', icon: Bot, label: 'chotu.title' },
  { id: 'settings', path: '/settings', icon: SettingsIcon, label: 'settings.title' },
  { id: 'preview-tax', path: '/preview/tax', icon: Calculator, label: 'preview.taxTitle', preview: true },
  { id: 'preview-stock', path: '/preview/stock', icon: Warehouse, label: 'preview.stockTitle', preview: true },
  { id: 'preview-signin', path: '/preview/signin', icon: KeyRound, label: 'preview.signinTitle', preview: true }
];

/** Sections shown in the mobile "More" sheet (everything not already in the bar). */
export const MORE_SECTION_IDS = ['ask', 'audit', 'disputes', 'statement', 'bahi', 'khata', 'chotu', 'settings', 'preview-tax', 'preview-stock', 'preview-signin'];
