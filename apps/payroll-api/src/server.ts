import { closePdfBrowser } from '@nexzi/server-core';
import { createApp, logger } from './app';
import { cleanupExpiredAuthRecords, prepareDatabase } from './database-bootstrap';
import { config } from './config';
import { prisma } from './db';
import { runAttendanceWatchdogSafely } from './attendance/sessions';

async function start() {
  await prepareDatabase(logger);
  void cleanupExpiredAuthRecords(logger);

  const app = createApp();
  const server = app.listen(config.PORT, () => {
    logger.info({ port: config.PORT, rulesApproved: config.PAYROLL_RULES_APPROVED }, `Payroll API listening on http://localhost:${config.PORT}`);
  });
  const attendanceWatchdog = setInterval(() => void runAttendanceWatchdogSafely(logger), 15_000);
  attendanceWatchdog.unref();
  const authCleanup = setInterval(() => void cleanupExpiredAuthRecords(logger), 60 * 60 * 1000);
  authCleanup.unref();

  let shuttingDown = false;
  async function shutdown(signal: string) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down');
    clearInterval(attendanceWatchdog);
    clearInterval(authCleanup);
    await Promise.race([
      new Promise<void>((resolve) => server.close(() => resolve())),
      new Promise<void>((resolve) => setTimeout(resolve, 10_000)),
    ]);
    await closePdfBrowser();
    await prisma.$disconnect();
    process.exit(0);
  }
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

start().catch(async (err: unknown) => {
  logger.error({ err: err instanceof Error ? err.message : String(err) }, 'Start-up failed');
  await prisma.$disconnect().catch(() => undefined);
  process.exit(1);
});
