'use client';

import { useState } from 'react';
import { DatabaseBackup, Download } from 'lucide-react';
import { Alert, Button, Card, PageHeader, RequirePermission, download, errorMessage, useToast } from '@nexzi/ui';

export default function BackupPage() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const runBackup = async () => {
    setBusy(true);
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      await download('/admin/backup/export', `payroll-backup-${stamp}.json.gz`);
      toast.success('Compressed database backup (.json.gz) downloaded.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <RequirePermission permission="settings.manage">
      <PageHeader
        title="Database backup"
        description="Download a compressed JSON snapshot (.json.gz) of all payroll records, employees, salary structures, statutory filings, challans, reimbursements, and settings with SHA-256 verification."
        breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Database backup' }]}
      />
      <Card title="One-Click Encrypted-Ready Snapshot Export" className="max-w-2xl">
        <Alert tone="info" className="mb-4">
          The snapshot excludes passwords and session secrets while preserving all business records (employees, salary versions, payroll runs &amp; lines, branches, leaves, loans, health insurance, reimbursements, TDS challans, compliance filings, and settings). Every export is recorded in the audit log.
        </Alert>
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-sm text-muted">
            <DatabaseBackup className="h-6 w-6 text-primary" />
            <span>Format: Gzip-compressed JSON (<code>.json.gz</code>) with <code>X-Backup-Sha256</code> integrity header.</span>
          </div>
          <Button icon={<Download className="h-4 w-4" />} loading={busy} onClick={() => void runBackup()}>
            Download Backup
          </Button>
        </div>
      </Card>
    </RequirePermission>
  );
}
