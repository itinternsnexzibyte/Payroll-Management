'use client';
import { Suspense } from 'react';
import { ArrowLeftRight, Banknote, BarChart3, Beaker, BookOpen, Building2, Calculator, CalendarCheck2, CalendarDays, CalendarRange, ClipboardList, DatabaseBackup, FileCheck2, FileSignature, FileText, FlaskConical, HandCoins, HeartPulse, Landmark, LayoutDashboard, LineChart, Microscope, Network, Receipt, Scale, ScrollText, Settings2, ShieldAlert, ShieldCheck, Upload, Users, UsersRound, Wallet } from 'lucide-react';
import { SearchPalette } from '@/components/search-palette';
import { AppShell, BrandMark, Spinner, type NavItem } from '@nexzi/ui';

const NAV: NavItem[] = [
  { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard, permission: 'payroll.view' },
  { label: 'Payroll runs', href: '/payroll', icon: CalendarCheck2, permission: 'payroll.view', section: 'Payroll' },
  { label: 'Payroll alerts', href: '/alerts', icon: ShieldAlert, permission: 'payroll.view_amounts', section: 'Payroll' },
  { label: 'Calculation explainer', href: '/explainer', icon: Microscope, permission: 'payroll.view_amounts', section: 'Payroll' },
  { label: 'Reconciliation', href: '/reconciliation', icon: ArrowLeftRight, permission: 'reports.view', section: 'Payroll' },
  { label: 'Analytics', href: '/analytics', icon: LineChart, permission: 'reports.view', section: 'Payroll' },
  { label: 'Digital twin', href: '/simulator', icon: FlaskConical, permission: 'payroll.view_amounts', section: 'Payroll' },
  { label: 'Paysheet', href: '/reports', icon: BarChart3, permission: 'reports.view', section: 'Payroll' },
  { label: 'Statutory compliance', href: '/compliance', icon: Scale, permission: 'reports.view', section: 'Payroll' },
  { label: 'Form 16', href: '/form16', icon: FileText, permission: 'reports.view', section: 'Payroll' },
  { label: 'Full & Final settlement', href: '/fnf', icon: FileCheck2, permission: ['reports.view', 'employees.manage'], section: 'Payroll' },
  { label: 'Arrears calculator', href: '/arrears', icon: Calculator, permission: 'payroll.view_amounts', section: 'Payroll' },
  { label: 'Reimbursements', href: '/reimbursements', icon: Receipt, permission: ['payroll.input', 'payroll.approve', 'employees.manage'], section: 'Payroll' },
  { label: 'Bank salary payments', href: '/bank', icon: Banknote, permission: ['bank.view', 'bank.manage', 'bank.export'], section: 'Payroll' },
  { label: 'Loans & advances', href: '/advances', icon: HandCoins, permission: ['loans.manage', 'payroll.approve'], section: 'Payroll' },
  { label: 'Health insurance', href: '/health-insurance', icon: HeartPulse, permission: ['employees.manage', 'payroll.input', 'payroll.approve', 'leave.approve'], section: 'People' },
  { label: 'Employees', href: '/employees', icon: UsersRound, permission: 'employees.view', section: 'People' },
  { label: 'HR letters', href: '/letters', icon: FileSignature, permission: 'employees.view', section: 'People' },
  { label: 'Organisation structure', href: '/organization', icon: Network, permission: 'employees.view', section: 'People' },
  { label: 'Clients', href: '/clients', icon: Building2, permission: 'clients.view', section: 'People' },
  { label: 'Work assignments', href: '/assignments', icon: ClipboardList, permission: ['workforce.view', 'workforce.submit'], section: 'People' },
  { label: 'Calendar', href: '/calendar', icon: CalendarRange, permission: 'calendar.view', section: 'People' },
  { label: 'Import employees', href: '/employees/import', icon: Upload, permission: 'employees.manage', section: 'People' },
  { label: 'Leave', href: '/leave', icon: CalendarRange, permission: ['leave.view', 'leave.manage', 'leave.approve'], section: 'People' },
  { label: 'Salary components', href: '/salary-components', icon: Wallet, permission: ['salary.view', 'settings.manage'], section: 'Configuration' },
  { label: 'Payroll settings', href: '/settings', icon: Settings2, permission: 'settings.manage', section: 'Configuration' },
  { label: 'Statutory deductions', href: '/statutory', icon: Landmark, permission: 'settings.manage', section: 'Configuration' },
  { label: 'Policy testing lab', href: '/policy-lab', icon: Beaker, permission: 'settings.manage', section: 'Configuration' },
  { label: 'Attendance records', href: '/attendance', icon: CalendarDays, permission: 'attendance.view', section: 'Configuration' },
  { label: 'Attendance to payroll', href: '/attendance/payroll', icon: CalendarCheck2, permission: 'attendance.view', section: 'Configuration' },
  { label: 'Departments & branches', href: '/settings/masters', icon: Building2, permission: ['settings.manage', 'employees.manage'], section: 'Configuration' },
  { label: 'Knowledge centre', href: '/knowledge', icon: BookOpen, section: 'Handover' },
  { label: 'Users', href: '/admin/users', icon: Users, permission: 'users.manage', section: 'Administration' },
  { label: 'Roles & permissions', href: '/admin/roles', icon: ShieldCheck, permission: 'users.manage', section: 'Administration' },
  { label: 'Database backup', href: '/admin/backup', icon: DatabaseBackup, permission: 'settings.manage', section: 'Administration' },
  { label: 'Audit log', href: '/admin/audit', icon: ScrollText, permission: 'audit.view', section: 'Administration' },
];

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppShell brand={{ appName: 'Payroll Management', company: 'NexziByte', logo: <BrandMark letter="P" />, logoImage: { src: '/brand/nexzibyte-logo-light.png', alt: 'NexziByte Solutions Pvt Ltd' } }} nav={NAV}>
      <Suspense fallback={<Spinner />}>{children}</Suspense>
      <SearchPalette />
    </AppShell>
  );
}
