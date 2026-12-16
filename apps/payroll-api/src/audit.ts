import { redact, type AuditEntry, type AuditWriter } from '@nexzi/server-core';
import { rawPrisma, type Tx } from './db';
import { DEFAULT_COMPANY_ID, getTenantContext } from './tenant';

function toRow(e: AuditEntry, companyId: string, actorEmail?: string | null) {
  return {
    companyId,
    actorId: e.actorId,
    actorEmail: actorEmail ?? null,
    action: e.action,
    entity: e.entity,
    entityId: e.entityId,
    before: e.before === undefined ? undefined : (redact(e.before) as object),
    after: e.after === undefined ? undefined : (redact(e.after) as object),
    metadata: e.metadata === undefined ? undefined : (redact(e.metadata) as object),
    ip: e.ip ?? null,
  };
}

function resolveAuditCompanyId(e: AuditEntry, actorCompanyId?: string | null): string {
  const ctx = getTenantContext();
  if (ctx && !ctx.unscoped && ctx.companyId) return ctx.companyId;
  if (actorCompanyId) return actorCompanyId;
  const metaCid = e.metadata && typeof e.metadata === 'object' ? (e.metadata as Record<string, unknown>).companyId : undefined;
  if (typeof metaCid === 'string' && metaCid) return metaCid;
  return DEFAULT_COMPANY_ID;
}

/** Writes company-scoped audit rows; pass a transaction client to make the audit entry atomic with the change. */
export const audit: AuditWriter & { tx(tx: Tx, entry: AuditEntry): Promise<void> } = {
  async write(entry) {
    const actor = entry.actorId ? await rawPrisma.user.findUnique({ where: { id: entry.actorId }, select: { email: true, companyId: true } }) : null;
    const companyId = resolveAuditCompanyId(entry, actor?.companyId);
    await rawPrisma.auditLog.create({ data: toRow(entry, companyId, actor?.email) });
  },
  async tx(tx, entry) {
    const actor = entry.actorId ? await rawPrisma.user.findUnique({ where: { id: entry.actorId }, select: { email: true, companyId: true } }) : null;
    const companyId = resolveAuditCompanyId(entry, actor?.companyId);
    await tx.auditLog.create({ data: toRow(entry, companyId, actor?.email) });
  },
};
