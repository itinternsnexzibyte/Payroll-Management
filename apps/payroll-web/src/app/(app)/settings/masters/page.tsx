'use client';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { Button, Card, DataTable, Dialog, EmptyState, Field, Input, PageHeader, RequirePermission, Select, StatusBadge, Textarea, errorMessage, get, post, put, useToast } from '@nexzi/ui';
import type { Branch, Master } from '@/lib/types';

const INDIAN_STATES = [
  { id: 'TELANGANA', label: 'Telangana' },
  { id: 'ANDHRA_PRADESH', label: 'Andhra Pradesh' },
  { id: 'MAHARASHTRA', label: 'Maharashtra' },
  { id: 'KARNATAKA', label: 'Karnataka' },
  { id: 'TAMIL_NADU', label: 'Tamil Nadu' },
];

export default function MastersPage() {
  return (
    <RequirePermission permission={['settings.manage', 'employees.manage']}>
      <PageHeader title="Departments, designations & branches" description="Lists used on employee records, multi-entity statutory filtering, and import validation. Entries in use are deactivated rather than deleted." breadcrumbs={[{ label: 'Dashboard', href: '/dashboard' }, { label: 'Departments & branches' }]} />
      <div className="space-y-6">
        <div className="grid gap-6 xl:grid-cols-2">
          <MasterCard kind="departments" title="Departments" />
          <MasterCard kind="designations" title="Designations" />
        </div>
        <BranchesCard />
      </div>
    </RequirePermission>
  );
}

function BranchesCard() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['branches'], queryFn: () => get<Branch[]>('/branches'), staleTime: 60_000 });
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Branch | null>(null);
  const [form, setForm] = useState({ code: '', name: '', state: 'TELANGANA', address: '', pfCode: '', esiCode: '', ptNumber: '' });
  const [saving, setSaving] = useState(false);

  const openNew = () => {
    setEditing(null);
    setForm({ code: '', name: '', state: 'TELANGANA', address: '', pfCode: '', esiCode: '', ptNumber: '' });
    setOpen(true);
  };
  const openEdit = (b: Branch) => {
    setEditing(b);
    setForm({ code: b.code, name: b.name, state: b.state, address: b.address ?? '', pfCode: b.pfCode ?? '', esiCode: b.esiCode ?? '', ptNumber: b.ptNumber ?? '' });
    setOpen(true);
  };
  const save = async () => {
    if (!form.code.trim() || !form.name.trim()) return toast.error('Branch code and name are required.');
    setSaving(true);
    try {
      const payload = {
        code: form.code.trim().toUpperCase(),
        name: form.name.trim(),
        state: form.state,
        address: form.address.trim() || null,
        pfCode: form.pfCode.trim() || null,
        esiCode: form.esiCode.trim() || null,
        ptNumber: form.ptNumber.trim() || null,
      };
      if (editing) await put(`/branches/${editing.id}`, payload);
      else await post('/branches', payload);
      await qc.invalidateQueries({ queryKey: ['branches'] });
      toast.success(editing ? 'Branch updated.' : 'Branch created.');
      setOpen(false);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  const toggle = async (b: Branch) => {
    try {
      await put(`/branches/${b.id}`, { active: !b.active });
      await qc.invalidateQueries({ queryKey: ['branches'] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <Card
      title="Branches / Establishments (Multi-Entity)"
      padded={false}
      actions={
        <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={openNew}>
          Add branch
        </Button>
      }
    >
      <p className="px-4 pt-3 text-xs text-muted">
        Configure client sites or state branches with their own PF code, ESI code, and state for branch-filtered Pay Sheet, EPFO, ESIC, and Professional Tax returns.
      </p>
      <DataTable<Branch>
        dense
        rows={q.data}
        loading={q.isLoading}
        error={q.error ? errorMessage(q.error) : null}
        rowKey={(b) => b.id}
        empty={<EmptyState title="No branches configured yet" hint="Employees without a branch inherit Head Office statutory codes from Payroll settings." />}
        columns={[
          { key: 'code', header: 'Code', render: (b) => <span className="font-mono font-semibold">{b.code}</span> },
          { key: 'name', header: 'Branch / Site', render: (b) => b.name },
          { key: 'state', header: 'State (PT)', render: (b) => b.state.replace(/_/g, ' ') },
          { key: 'pf', header: 'PF Code', render: (b) => b.pfCode || '—' },
          { key: 'esi', header: 'ESI Code', render: (b) => b.esiCode || '—' },
          { key: 'emps', header: 'Employees', align: 'right', render: (b) => b.employeeCount ?? 0 },
          { key: 'status', header: 'Status', render: (b) => <StatusBadge status={b.active ? 'ACTIVE' : 'INACTIVE'} /> },
          {
            key: 'act',
            header: '',
            align: 'right',
            render: (b) => (
              <div className="flex justify-end gap-1">
                <Button size="sm" variant="ghost" onClick={() => openEdit(b)}>Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => toggle(b)}>{b.active ? 'Deactivate' : 'Activate'}</Button>
              </div>
            ),
          },
        ]}
      />
      {open && (
        <Dialog
          open
          onClose={() => setOpen(false)}
          title={editing ? `Edit ${editing.name}` : 'Add branch / establishment'}
          footer={
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
              <Button loading={saving} onClick={save}>Save</Button>
            </>
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Branch code" htmlFor="br-code" required>
              <Input id="br-code" value={form.code} readOnly={Boolean(editing)} placeholder="HYD-HQ" onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} />
            </Field>
            <Field label="Branch / site name" htmlFor="br-name" required>
              <Input id="br-name" value={form.name} placeholder="Hyderabad Head Office" onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="State (for PT & LWF)" htmlFor="br-state">
              <Select id="br-state" value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })}>
                {INDIAN_STATES.map((st) => <option key={st.id} value={st.id}>{st.label}</option>)}
              </Select>
            </Field>
            <Field label="PT registration no." htmlFor="br-pt">
              <Input id="br-pt" value={form.ptNumber} onChange={(e) => setForm({ ...form, ptNumber: e.target.value })} />
            </Field>
            <Field label="PF code override" htmlFor="br-pf">
              <Input id="br-pf" value={form.pfCode} placeholder="AP/HYD/1358124" onChange={(e) => setForm({ ...form, pfCode: e.target.value })} />
            </Field>
            <Field label="ESI code override" htmlFor="br-esi">
              <Input id="br-esi" value={form.esiCode} placeholder="52-00-052639-000-1099" onChange={(e) => setForm({ ...form, esiCode: e.target.value })} />
            </Field>
            <Field label="Address" htmlFor="br-addr" className="sm:col-span-2">
              <Textarea id="br-addr" rows={2} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </Field>
          </div>
        </Dialog>
      )}
    </Card>
  );
}

function MasterCard({ kind, title }: { kind: 'departments' | 'designations'; title: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: [kind], queryFn: () => get<Master[]>(`/${kind}`), staleTime: 60_000 });
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await post(`/${kind}`, { name: name.trim(), active: true });
      setName('');
      await qc.invalidateQueries({ queryKey: [kind] });
      toast.success(`${title.slice(0, -1)} added.`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const toggle = async (m: Master) => {
    try {
      await put(`/${kind}/${m.id}`, { active: !m.active });
      await qc.invalidateQueries({ queryKey: [kind] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  return (
    <Card title={title} padded={false}>
      <form
        className="flex gap-2 border-b border-line px-4 py-3"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <Input aria-label={`New ${title.toLowerCase().slice(0, -1)} name`} placeholder={`New ${title.toLowerCase().slice(0, -1)}`} value={name} onChange={(e) => setName(e.target.value)} />
        <Button type="submit" icon={<Plus className="h-4 w-4" />} loading={busy}>
          Add
        </Button>
      </form>
      <DataTable<Master>
        dense
        rows={q.data}
        loading={q.isLoading}
        error={q.error ? errorMessage(q.error) : null}
        rowKey={(m) => m.id}
        empty={<EmptyState title={`No ${title.toLowerCase()} yet`} />}
        columns={[
          { key: 'name', header: 'Name', render: (m) => m.name },
          { key: 'used', header: 'Employees', align: 'right', render: (m) => m._count?.employees ?? 0 },
          { key: 'status', header: 'Status', render: (m) => <StatusBadge status={m.active ? 'ACTIVE' : 'INACTIVE'} /> },
          { key: 't', header: '', align: 'right', render: (m) => <Button size="sm" variant="ghost" onClick={() => toggle(m)}>{m.active ? 'Deactivate' : 'Activate'}</Button> },
        ]}
      />
    </Card>
  );
}
