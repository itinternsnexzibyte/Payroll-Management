import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { z } from 'zod';
import { AppError, attachment, idParam, notFound, type ApiRegistry } from '@nexzi/server-core';
import { prisma, rawPrisma } from '../db';
import { audit } from '../audit';
import { PT_STATES } from '../compliance/routes';
import { currentCompanyId } from '../tenant';

const branchBody = z.object({
  code: z.string().trim().regex(/^[A-Z0-9_-]{2,24}$/, 'Use upper-case letters, numbers, hyphens or underscores (e.g. HYD-HQ).'),
  name: z.string().trim().min(2).max(160),
  state: z.enum(PT_STATES).default('TELANGANA'),
  address: z.string().trim().max(400).nullable().optional(),
  pfCode: z.string().trim().max(40).nullable().optional(),
  esiCode: z.string().trim().max(40).nullable().optional(),
  ptNumber: z.string().trim().max(40).nullable().optional(),
  active: z.boolean().default(true),
});

const branchUpdateBody = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  state: z.enum(PT_STATES).optional(),
  address: z.string().trim().max(400).nullable().optional(),
  pfCode: z.string().trim().max(40).nullable().optional(),
  esiCode: z.string().trim().max(40).nullable().optional(),
  ptNumber: z.string().trim().max(40).nullable().optional(),
  active: z.boolean().optional(),
});

export function registerOperationsRoutes(r: ApiRegistry) {
  // ------------------------------------------------------------------ Multi-Branch / Entity Management
  r.add({
    method: 'get',
    path: '/branches',
    tag: 'Branches',
    summary: 'List company branches / client-site establishments',
    permission: ['employees.view', 'settings.manage', 'reports.view'],
    handler: async () => {
      const branches = await prisma.branch.findMany({
        include: { _count: { select: { employees: true } } },
        orderBy: [{ active: 'desc' }, { code: 'asc' }],
      });
      return branches.map((b) => ({
        id: b.id,
        code: b.code,
        name: b.name,
        state: b.state,
        address: b.address,
        pfCode: b.pfCode,
        esiCode: b.esiCode,
        ptNumber: b.ptNumber,
        active: b.active,
        employeeCount: b._count.employees,
      }));
    },
  });

  r.add({
    method: 'post',
    path: '/branches',
    tag: 'Branches',
    summary: 'Create a branch / client-site establishment with its own state, PF, ESI, and PT codes',
    permission: 'settings.manage',
    status: 201,
    body: branchBody,
    handler: async ({ body, user, ip }) => {
      const companyId = currentCompanyId();
      const exists = await prisma.branch.findUnique({ where: { companyId_code: { companyId, code: body.code } } });
      if (exists) throw new AppError('CONFLICT', `Branch code ${body.code} already exists.`, { fields: [{ path: 'code', message: 'Already used.' }] });
      const created = await prisma.$transaction(async (tx) => {
        const row = await tx.branch.create({
          data: {
            code: body.code,
            name: body.name,
            state: body.state,
            address: body.address || null,
            pfCode: body.pfCode || null,
            esiCode: body.esiCode || null,
            ptNumber: body.ptNumber || null,
            active: body.active,
            createdById: user.id,
            updatedById: user.id,
          },
        });
        await audit.tx(tx, { actorId: user.id, action: 'branch.created', entity: 'branch', entityId: row.id, after: { code: row.code, name: row.name, state: row.state }, ip });
        return row;
      });
      return created;
    },
  });

  r.add({
    method: 'put',
    path: '/branches/:id',
    tag: 'Branches',
    summary: 'Update a branch / establishment',
    permission: 'settings.manage',
    params: idParam,
    body: branchUpdateBody,
    handler: async ({ params, body, user, ip }) => {
      const before = await prisma.branch.findUnique({ where: { id: params.id } });
      if (!before) throw notFound('Branch');
      const updated = await prisma.$transaction(async (tx) => {
        const row = await tx.branch.update({
          where: { id: params.id },
          data: { ...body, updatedById: user.id },
        });
        await audit.tx(tx, { actorId: user.id, action: 'branch.updated', entity: 'branch', entityId: row.id, before: { name: before.name, state: before.state, active: before.active }, after: { name: row.name, state: row.state, active: row.active }, ip });
        return row;
      });
      return updated;
    },
  });

  // ------------------------------------------------------------------ Automated Database Backup Export
  r.add({
    method: 'get',
    path: '/admin/backup/export',
    tag: 'Administration',
    summary: 'Download a compressed JSON.GZ full payroll database snapshot (excludes session secrets & password hashes)',
    permission: 'users.manage',
    handler: async ({ res, user, ip }) => {
      const [
        roles,
        users,
        departments,
        designations,
        branches,
        settings,
        salaryComponents,
        inputDefinitions,
        employees,
        salaryVersions,
        salaryValues,
        payrollRuns,
        payrollRunEmployees,
        payrollInputs,
        payrollLines,
        leaveTypes,
        leaveEntitlements,
        leaveRequests,
        loans,
        advanceRequests,
        healthInsuranceApplications,
        reimbursementClaims,
        tdsChallans,
        complianceFilings,
        attendanceRecords,
      ] = await Promise.all([
        prisma.role.findMany(),
        prisma.user.findMany({ select: { id: true, email: true, name: true, roleId: true, status: true, employeeId: true, createdAt: true } }),
        prisma.department.findMany(),
        prisma.designation.findMany(),
        prisma.branch.findMany(),
        prisma.payrollSetting.findMany(),
        prisma.salaryComponent.findMany(),
        prisma.payrollInputDefinition.findMany(),
        prisma.employee.findMany(),
        prisma.salaryVersion.findMany(),
        prisma.salaryValue.findMany({ where: { salaryVersion: { companyId: currentCompanyId() } } }),
        prisma.payrollRun.findMany(),
        prisma.payrollRunEmployee.findMany(),
        prisma.payrollInput.findMany(),
        prisma.payrollLine.findMany(),
        prisma.leaveType.findMany(),
        prisma.leaveEntitlement.findMany(),
        prisma.leaveRequest.findMany(),
        prisma.loan.findMany(),
        prisma.salaryAdvanceRequest.findMany(),
        prisma.healthInsuranceApplication.findMany(),
        prisma.reimbursementClaim.findMany(),
        prisma.tdsChallan.findMany(),
        prisma.complianceFiling.findMany(),
        prisma.attendanceRecord.findMany(),
      ]);

      const exportedAt = new Date().toISOString();
      const company = await rawPrisma.company.findUnique({ where: { id: currentCompanyId() }, select: { id: true, slug: true, code: true, name: true } });
      const snapshot = {
        format: 'nexzibyte-payroll-backup-v1',
        exportedAt,
        company,
        exportedBy: { id: user.id, email: user.email, name: user.name },
        counts: {
          roles: roles.length,
          users: users.length,
          branches: branches.length,
          employees: employees.length,
          payrollRuns: payrollRuns.length,
          payrollLines: payrollLines.length,
          leaveRequests: leaveRequests.length,
          loans: loans.length,
          reimbursementClaims: reimbursementClaims.length,
          tdsChallans: tdsChallans.length,
          complianceFilings: complianceFilings.length,
          attendanceRecords: attendanceRecords.length,
        },
        tables: {
          roles,
          users,
          departments,
          designations,
          branches,
          settings,
          salaryComponents,
          inputDefinitions,
          employees,
          salaryVersions,
          salaryValues,
          payrollRuns,
          payrollRunEmployees,
          payrollInputs,
          payrollLines,
          leaveTypes,
          leaveEntitlements,
          leaveRequests,
          loans,
          advanceRequests,
          healthInsuranceApplications,
          reimbursementClaims,
          tdsChallans,
          complianceFilings,
          attendanceRecords,
        },
      };

      const gz = gzipSync(Buffer.from(JSON.stringify(snapshot, null, 2), 'utf8'), { level: 9 });
      const sha256 = createHash('sha256').update(gz).digest('hex');
      const stamp = exportedAt.replace(/[:.]/g, '-').slice(0, 19);

      await audit.write({
        actorId: user.id,
        action: 'admin.backup_exported',
        entity: 'system',
        entityId: null,
        metadata: { bytes: gz.length, sha256, employees: employees.length, payrollRuns: payrollRuns.length },
        ip,
      });

      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Content-Disposition', attachment(`payroll-backup-${company?.slug ?? 'company'}-${stamp}.json.gz`));
      res.setHeader('X-Backup-Sha256', sha256);
      res.setHeader('Cache-Control', 'no-store');
      res.send(gz);
    },
  });
}
