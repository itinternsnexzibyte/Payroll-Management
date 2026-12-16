import { Prisma, PrismaClient } from '../generated/client';
import { config } from './config';
import { DEFAULT_COMPANY_ID, getTenantContext, TENANT_MODELS } from './tenant';

/** Unscoped Prisma client — use ONLY for Company discovery, Auth/Session lookup, and boot/system tasks. */
export const rawPrisma = new PrismaClient({
  datasources: { db: { url: config.DATABASE_URL } },
  log: [{ level: 'warn', emit: 'stdout' }],
});

function scopeWhere(where: Record<string, unknown> | undefined, companyId: string): Record<string, unknown> {
  if (!where || Object.keys(where).length === 0) return { companyId };
  return { AND: [where, { companyId }] };
}

function scopeUniqueWhere(where: Record<string, unknown> | undefined, companyId: string): Record<string, unknown> {
  const next: Record<string, unknown> = { ...(where ?? {}) };
  let hasCompoundWithCompany = false;
  for (const [k, v] of Object.entries(next)) {
    if (k.startsWith('companyId_') && v && typeof v === 'object' && !Array.isArray(v)) {
      next[k] = { ...(v as Record<string, unknown>), companyId };
      hasCompoundWithCompany = true;
    }
  }
  if (!hasCompoundWithCompany) {
    next.companyId = companyId;
  }
  return next;
}

function injectCompanyIntoData(data: unknown, companyId: string): unknown {
  if (!data || typeof data !== 'object') return data;
  if (Array.isArray(data)) return data.map((row) => injectCompanyIntoData(row, companyId));
  const record = { ...(data as Record<string, unknown>) };
  // Never allow caller to forge or switch companyId on writes
  if ('company' in record) {
    delete record.company;
  }
  record.companyId = companyId;
  return record;
}

function stripCompanyMutation(data: unknown): unknown {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  const record = { ...(data as Record<string, unknown>) };
  delete record.companyId;
  delete record.company;
  return record;
}

function resolveActiveCompanyId(): string | null {
  const ctx = getTenantContext();
  if (ctx?.unscoped) return null;
  return ctx?.companyId ?? DEFAULT_COMPANY_ID;
}

/**
 * Automatically tenant-scoped Prisma client.
 * Every read, count, aggregate, create, update, upsert, and delete on any of the 50 tenant-owned
 * models is transparently restricted to the verified AsyncLocalStorage companyId.
 */
export const prisma = rawPrisma.$extends({
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (!model || !TENANT_MODELS.has(model)) {
          return query(args);
        }
        const companyId = resolveActiveCompanyId();
        if (!companyId) {
          return query(args);
        }

        const nextArgs = (args ? { ...(args as Record<string, unknown>) } : {}) as Record<string, unknown>;

        switch (operation) {
          case 'findMany':
          case 'findFirst':
          case 'findFirstOrThrow':
          case 'count':
          case 'aggregate':
          case 'groupBy':
            nextArgs.where = scopeWhere(nextArgs.where as Record<string, unknown> | undefined, companyId);
            return query(nextArgs);

          case 'findUnique':
          case 'findUniqueOrThrow':
            nextArgs.where = scopeUniqueWhere(nextArgs.where as Record<string, unknown> | undefined, companyId);
            return query(nextArgs);

          case 'create':
            nextArgs.data = injectCompanyIntoData(nextArgs.data, companyId);
            return query(nextArgs);

          case 'createMany':
          case 'createManyAndReturn':
            nextArgs.data = injectCompanyIntoData(nextArgs.data, companyId);
            return query(nextArgs);

          case 'update':
          case 'delete':
            nextArgs.where = scopeUniqueWhere(nextArgs.where as Record<string, unknown> | undefined, companyId);
            if (operation === 'update') {
              nextArgs.data = stripCompanyMutation(nextArgs.data);
            }
            return query(nextArgs);

          case 'updateMany':
          case 'deleteMany':
            nextArgs.where = scopeWhere(nextArgs.where as Record<string, unknown> | undefined, companyId);
            if (operation === 'updateMany') {
              nextArgs.data = stripCompanyMutation(nextArgs.data);
            }
            return query(nextArgs);

          case 'upsert':
            nextArgs.where = scopeUniqueWhere(nextArgs.where as Record<string, unknown> | undefined, companyId);
            nextArgs.create = injectCompanyIntoData(nextArgs.create, companyId);
            nextArgs.update = stripCompanyMutation(nextArgs.update);
            return query(nextArgs);

          default:
            return query(args);
        }
      },
    },
  },
}) as unknown as PrismaClient;

export type Tx = Prisma.TransactionClient;
export { Prisma };
