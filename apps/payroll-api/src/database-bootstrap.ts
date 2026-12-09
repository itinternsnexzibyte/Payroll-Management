import { hashPassword, passwordSchema } from '@nexzi/server-core';
import type { Logger } from 'pino';
import { createUser, ensureRoles } from './bootstrap';
import { ensureDefaultChecklist } from './knowledge/routes';
import { prisma } from './db';

let preparation: Promise<void> | undefined;
let prepared = false;

export const isDatabasePrepared = () => prepared;

export function prepareDatabase(logger: Logger): Promise<void> {
  if (!preparation) {
    preparation = (async () => {
      await ensureRoles();
      await ensureDefaultChecklist();

      const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim();
      if (email) {
        const password = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? '';
        if (!passwordSchema.safeParse(password).success) {
          logger.error('BOOTSTRAP_ADMIN_PASSWORD is missing or too weak — first Administrator not created');
        } else {
          const existing = await prisma.user.findFirst({
            where: { email: { equals: email, mode: 'insensitive' } },
            include: { role: true },
          });
          if (!existing) {
            await createUser(email, process.env.BOOTSTRAP_ADMIN_NAME?.trim() || 'Administrator', 'ADMIN', password, false);
            logger.info({ email }, 'First Administrator created');
          } else if (process.env.BOOTSTRAP_ADMIN_FORCE_RESET === 'true') {
            await prisma.user.update({
              where: { id: existing.id },
              data: {
                passwordHash: await hashPassword(password),
                failedLoginCount: 0,
                lockedUntil: null,
                mustChangePassword: false,
              },
            });
            logger.warn({ email }, 'Administrator password reset because BOOTSTRAP_ADMIN_FORCE_RESET=true');
          }
        }
      }
      prepared = true;
    })().catch((err) => {
      preparation = undefined;
      throw err;
    });
  }
  return preparation;
}

const CLEANUP_LOCK_ID = 742_901_331;
let cleanupRunning = false;

/** Prunes stale expired/revoked sessions and consumed/expired signup verifications under a transaction-scoped DB advisory lock. */
export async function cleanupExpiredAuthRecords(logger: Pick<Logger, 'info' | 'error'>): Promise<void> {
  if (cleanupRunning) return;
  cleanupRunning = true;
  try {
    const counts = await prisma.$transaction(async (tx) => {
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(${CLEANUP_LOCK_ID}) AS locked`;
      if (!locked) return null;
      const now = new Date();
      const sessionCutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      const verificationCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const [sessions, verifications] = await Promise.all([
        tx.session.deleteMany({
          where: {
            OR: [{ expiresAt: { lt: sessionCutoff } }, { revokedAt: { lt: sessionCutoff } }],
          },
        }),
        tx.emailVerification.deleteMany({
          where: {
            OR: [{ expiresAt: { lt: verificationCutoff } }, { consumedAt: { lt: verificationCutoff } }],
          },
        }),
      ]);
      return { sessions: sessions.count, verifications: verifications.count };
    });
    if (counts && (counts.sessions || counts.verifications)) {
      logger.info(counts, 'Pruned expired auth records');
    }
  } catch (err) {
    logger.error({ err: err instanceof Error ? err.message : String(err) }, 'Expired auth cleanup failed');
  } finally {
    cleanupRunning = false;
  }
}
