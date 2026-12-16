import { z } from 'zod';
import { AppError, notFound, type ApiRegistry } from '@nexzi/server-core';
import type { Logger } from 'pino';
import { prisma, Prisma, rawPrisma } from '../db';
import { audit } from '../audit';
import { COMPANY_2_ID, COMPANY_3_ID, DEFAULT_COMPANY_ID, requireTenantCompanyId } from '../tenant';
import { config } from '../config';

export interface PublicCompany {
  id: string;
  slug: string;
  code: string;
  slot: number;
  name: string;
  shortDescription: string | null;
  logoDataUrl: string | null;
  primaryColor: string;
  accentColor: string;
  active: boolean;
}

const publicSelect = {
  id: true,
  slug: true,
  code: true,
  slot: true,
  name: true,
  shortDescription: true,
  logoDataUrl: true,
  primaryColor: true,
  accentColor: true,
  active: true,
} as const;

interface DefaultCompanySlot {
  id: string;
  slot: number;
  slug: string;
  code: string;
  name: string;
  shortDescription: string;
  logoDataUrl: string | null;
  primaryColor: string;
  accentColor: string;
}

function configuredCompanySlots(): DefaultCompanySlot[] {
  const c1Name = process.env.COMPANY_1_NAME?.trim() || config.PAYSLIP_COMPANY_NAME || 'ALCADE ENGINEERS PRIVATE LIMITED';
  const c2Name = process.env.COMPANY_2_NAME?.trim() || 'Company 2';
  const c3Name = process.env.COMPANY_3_NAME?.trim() || 'Company 3';
  return [
    {
      id: DEFAULT_COMPANY_ID,
      slot: 1,
      slug: (process.env.COMPANY_1_SLUG?.trim().toLowerCase() || 'company-1').replace(/[^a-z0-9-]/g, '-'),
      code: 'COMP-1',
      name: c1Name,
      shortDescription: process.env.COMPANY_1_DESCRIPTION?.trim() || 'Primary Operating Company — Payroll & Statutory Compliance',
      logoDataUrl: process.env.COMPANY_1_LOGO_URL?.trim() || null,
      primaryColor: '#16324F',
      accentColor: '#0CB884',
    },
    {
      id: COMPANY_2_ID,
      slot: 2,
      slug: (process.env.COMPANY_2_SLUG?.trim().toLowerCase() || 'company-2').replace(/[^a-z0-9-]/g, '-'),
      code: 'COMP-2',
      name: c2Name,
      shortDescription: process.env.COMPANY_2_DESCRIPTION?.trim() || 'Configure company name, logo and payroll settings in Admin Settings',
      logoDataUrl: process.env.COMPANY_2_LOGO_URL?.trim() || null,
      primaryColor: '#1E3A5F',
      accentColor: '#2563EB',
    },
    {
      id: COMPANY_3_ID,
      slot: 3,
      slug: (process.env.COMPANY_3_SLUG?.trim().toLowerCase() || 'company-3').replace(/[^a-z0-9-]/g, '-'),
      code: 'COMP-3',
      name: c3Name,
      shortDescription: process.env.COMPANY_3_DESCRIPTION?.trim() || 'Configure company name, logo and payroll settings in Admin Settings',
      logoDataUrl: process.env.COMPANY_3_LOGO_URL?.trim() || null,
      primaryColor: '#1F2937',
      accentColor: '#059669',
    },
  ];
}

/**
 * Ensures the 3 configured company slots exist idempotently (never duplicates on deploy).
 * Also syncs Company 1 branding from existing PayrollSetting.branding if present and Company 1
 * has not yet been customized via environment variables.
 */
export async function ensureCompanies(logger?: Pick<Logger, 'info'>): Promise<PublicCompany[]> {
  const slots = configuredCompanySlots();
  const results: PublicCompany[] = [];
  for (const s of slots) {
    const existing = await rawPrisma.company.findUnique({ where: { slot: s.slot }, select: publicSelect });
    if (existing) {
      // Apply explicit env overrides only when provided in environment
      const envName = process.env[`COMPANY_${s.slot}_NAME`]?.trim();
      const envDesc = process.env[`COMPANY_${s.slot}_DESCRIPTION`]?.trim();
      const envLogo = process.env[`COMPANY_${s.slot}_LOGO_URL`]?.trim();
      const updates: Prisma.CompanyUpdateInput = {};
      if (envName && envName !== existing.name) updates.name = envName;
      if (envDesc && envDesc !== existing.shortDescription) updates.shortDescription = envDesc;
      if (envLogo && envLogo !== existing.logoDataUrl) updates.logoDataUrl = envLogo;

      // Sync existing Company 1 branding row (logo/name) if Company 1 still has no logo set
      if (s.slot === 1 && !existing.logoDataUrl && !envLogo) {
        const brandingRow = await rawPrisma.payrollSetting.findUnique({
          where: { companyId_key: { companyId: existing.id, key: 'branding' } },
          select: { value: true },
        });
        const b = brandingRow?.value as { companyName?: string | null; logoDataUrl?: string | null } | null;
        if (b?.logoDataUrl) updates.logoDataUrl = b.logoDataUrl;
        if (b?.companyName && !envName && existing.name === 'ALCADE ENGINEERS PRIVATE LIMITED' && b.companyName !== existing.name) {
          updates.name = b.companyName;
        }
      }

      if (Object.keys(updates).length > 0) {
        const updated = await rawPrisma.company.update({ where: { id: existing.id }, data: updates, select: publicSelect });
        results.push(updated);
      } else {
        results.push(existing);
      }
      continue;
    }

    const created = await rawPrisma.company.create({
      data: {
        id: s.id,
        slot: s.slot,
        slug: s.slug,
        code: s.code,
        name: s.name,
        shortDescription: s.shortDescription,
        logoDataUrl: s.logoDataUrl,
        primaryColor: s.primaryColor,
        accentColor: s.accentColor,
        active: true,
      },
      select: publicSelect,
    });
    results.push(created);
  }
  logger?.info({ count: results.length }, 'Verified 3 independent company tenants');
  return results;
}

/** Resolves a company by slug (or returns Company 1 when slug is omitted for legacy API clients/tests). */
export async function resolveCompanyBySlug(slug?: string): Promise<PublicCompany | null> {
  if (!slug) {
    return rawPrisma.company.findFirst({ where: { slot: 1, active: true }, select: publicSelect });
  }
  return rawPrisma.company.findFirst({
    where: { slug: { equals: slug.trim().toLowerCase(), mode: 'insensitive' }, active: true },
    select: publicSelect,
  });
}

const companyProfileUpdate = z.object({
  name: z.string().trim().min(2, 'Enter the company name.').max(160).optional(),
  shortDescription: z.string().trim().max(240).nullable().optional(),
  logoDataUrl: z
    .string()
    .max(700_000)
    .refine(
      (v) => /^data:image\/(png|jpeg|svg\+xml|webp);base64,[A-Za-z0-9+/=]+$/.test(v) || /^\/brand\/[a-z0-9._-]+$/i.test(v),
      'Upload a PNG, JPEG, WebP or SVG image.',
    )
    .nullable()
    .optional(),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});

export function registerCompanyRoutes(r: ApiRegistry) {
  r.add({
    method: 'get',
    path: '/companies',
    tag: 'Companies',
    summary: 'List the three configured companies for the landing selection screen (public branding only)',
    auth: false,
    handler: async () => {
      const items = await rawPrisma.company.findMany({
        where: { active: true },
        select: publicSelect,
        orderBy: { slot: 'asc' },
        take: 3,
      });
      return { items };
    },
  });

  r.add({
    method: 'get',
    path: '/companies/:slug',
    tag: 'Companies',
    summary: 'Get public branding details for a selected company by slug',
    auth: false,
    params: z.object({ slug: z.string().trim().min(1).max(60) }),
    handler: async ({ params }) => {
      const company = await resolveCompanyBySlug(params.slug);
      if (!company) throw notFound('Company');
      return company;
    },
  });

  r.add({
    method: 'get',
    path: '/company/current',
    tag: 'Companies',
    summary: 'Get the authenticated user company profile',
    handler: async () => {
      const companyId = requireTenantCompanyId();
      const company = await rawPrisma.company.findUnique({ where: { id: companyId }, select: publicSelect });
      if (!company) throw notFound('Company');
      return company;
    },
  });

  r.add({
    method: 'put',
    path: '/company/current',
    tag: 'Companies',
    summary: 'Update the authenticated company name, description, logo, and theme colours',
    permission: 'settings.manage',
    body: companyProfileUpdate,
    handler: async ({ body, user, ip }) => {
      const companyId = requireTenantCompanyId();
      const before = await rawPrisma.company.findUnique({ where: { id: companyId }, select: publicSelect });
      if (!before) throw notFound('Company');
      const updated = await rawPrisma.company.update({
        where: { id: companyId },
        data: {
          ...(body.name !== undefined ? { name: body.name } : {}),
          ...(body.shortDescription !== undefined ? { shortDescription: body.shortDescription } : {}),
          ...(body.logoDataUrl !== undefined ? { logoDataUrl: body.logoDataUrl } : {}),
          ...(body.primaryColor !== undefined ? { primaryColor: body.primaryColor } : {}),
          ...(body.accentColor !== undefined ? { accentColor: body.accentColor } : {}),
        },
        select: publicSelect,
      });

      // Keep PayrollSetting.branding in sync for payslips and statutory documents
      const existingBranding = await prisma.payrollSetting.findUnique({
        where: { companyId_key: { companyId, key: 'branding' } },
      });
      const prevBranding = (existingBranding?.value as Record<string, unknown> | undefined) ?? {};
      const nextBranding = {
        ...prevBranding,
        ...(body.name !== undefined ? { companyName: body.name } : {}),
        ...(body.logoDataUrl !== undefined && (!body.logoDataUrl || body.logoDataUrl.startsWith('data:image/')) ? { logoDataUrl: body.logoDataUrl } : {}),
        ...(body.primaryColor !== undefined ? { primaryColor: body.primaryColor } : {}),
        ...(body.accentColor !== undefined ? { accentColor: body.accentColor } : {}),
      };
      if (existingBranding) {
        await prisma.payrollSetting.update({
          where: { id: existingBranding.id },
          data: { value: nextBranding as Prisma.InputJsonValue, updatedById: user.id },
        });
      }

      await audit.write({
        actorId: user.id,
        action: 'company.profile_updated',
        entity: 'company',
        entityId: companyId,
        before: { name: before.name, shortDescription: before.shortDescription, hasLogo: Boolean(before.logoDataUrl) },
        after: { name: updated.name, shortDescription: updated.shortDescription, hasLogo: Boolean(updated.logoDataUrl) },
        ip,
      });
      return updated;
    },
  });
}

export function assertSameCompany(recordCompanyId: string | null | undefined, expectedCompanyId: string, resource = 'Resource'): void {
  if (!recordCompanyId || recordCompanyId !== expectedCompanyId) {
    throw new AppError('NOT_FOUND', `${resource} was not found.`);
  }
}
