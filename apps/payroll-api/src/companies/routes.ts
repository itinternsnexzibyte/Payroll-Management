import { z } from 'zod';
import { AppError, notFound, type ApiRegistry } from '@nexzi/server-core';
import type { Logger } from 'pino';
import { prisma, Prisma, rawPrisma } from '../db';
import { audit } from '../audit';
import { COMPANY_2_ID, COMPANY_3_ID, DEFAULT_COMPANY_ID, currentCompanyId, requireTenantCompanyId } from '../tenant';
import { SR_GROUP_BRAND_LIGHT_URL, SR_GROUP_BRAND_URL, SR_GROUP_LOGO_DATA_URL } from './assets';
import { DEFAULT_LOGO_DATA_URL } from '../output/brand-logo';

export interface PublicCompany {
  id: string;
  slug: string;
  code: string;
  slot: number;
  name: string;
  shortDescription: string | null;
  logoDataUrl: string | null;
  /** Optional light-lettering transparent logo for dark navy login panels & dashboard sidebars. */
  logoLightUrl: string | null;
  primaryColor: string;
  accentColor: string;
  active: boolean;
}

const dbSelect = {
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

type DbCompany = Prisma.CompanyGetPayload<{ select: typeof dbSelect }>;

const companyNameCache = new Map<string, string>();

export function setCachedCompanyName(companyId: string, name: string) {
  companyNameCache.set(companyId, name);
}

/** Converts an organization name into a clean filename prefix (e.g. "SR_Engineer_Private_Limited"). */
export function formatOrgFilePrefix(name: string): string {
  const clean = name
    .trim()
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  return clean || 'Company';
}

/** Prefixes a downloadable filename with the active authenticated organization's name unless already prefixed. */
export function prefixOrgFilename(filename: string, explicitCompanyName?: string | null): string {
  const name = explicitCompanyName?.trim() || companyNameCache.get(currentCompanyId()) || '';
  if (!name) return filename;
  const prefix = formatOrgFilePrefix(name);
  if (filename.toLowerCase().startsWith(prefix.toLowerCase() + '_') || filename.toLowerCase().startsWith(prefix.toLowerCase() + '-')) {
    return filename;
  }
  return `${prefix}_${filename}`;
}

/** Derives the transparent white-text logo URL when a company uses the built-in SR Group transparent logo. */
export function resolveLogoLightUrl(logoDataUrl: string | null | undefined): string | null {
  if (!logoDataUrl) return null;
  if (logoDataUrl === SR_GROUP_BRAND_URL) return SR_GROUP_BRAND_LIGHT_URL;
  return logoDataUrl;
}

/** Resolves a data URL suitable for server-side PDF rendering (Chromium). */
export function resolvePdfLogoDataUrl(logoDataUrl: string | null | undefined): string | null {
  if (!logoDataUrl) return null;
  if (logoDataUrl.startsWith('data:image/')) return logoDataUrl;
  if (logoDataUrl === SR_GROUP_BRAND_URL) return SR_GROUP_LOGO_DATA_URL;
  return null;
}

function toPublicCompany(c: DbCompany): PublicCompany {
  companyNameCache.set(c.id, c.name);
  return {
    ...c,
    logoLightUrl: resolveLogoLightUrl(c.logoDataUrl),
  };
}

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
  const c1Name = process.env.COMPANY_1_NAME?.trim() || 'Alcade Engineers Private Limited';
  const c2Name = process.env.COMPANY_2_NAME?.trim() || 'SR Engineer Private Limited';
  const c3Name = process.env.COMPANY_3_NAME?.trim() || 'SR Group';
  return [
    {
      id: DEFAULT_COMPANY_ID,
      slot: 1,
      slug: (process.env.COMPANY_1_SLUG?.trim().toLowerCase() || 'company-1').replace(/[^a-z0-9-]/g, '-'),
      code: 'COMP-1',
      name: c1Name,
      shortDescription: process.env.COMPANY_1_DESCRIPTION?.trim() || 'Engineering & Contracting — Independent Payroll, EPFO, ESIC & Statutory Compliance',
      logoDataUrl: process.env.COMPANY_1_LOGO_URL?.trim() || SR_GROUP_BRAND_URL,
      primaryColor: '#16324F',
      accentColor: '#0CB884',
    },
    {
      id: COMPANY_2_ID,
      slot: 2,
      slug: (process.env.COMPANY_2_SLUG?.trim().toLowerCase() || 'company-2').replace(/[^a-z0-9-]/g, '-'),
      code: 'COMP-2',
      name: c2Name,
      shortDescription: process.env.COMPANY_2_DESCRIPTION?.trim() || 'SR Engineering Operations — Dedicated Payroll, Attendance & Statutory Environment',
      logoDataUrl: process.env.COMPANY_2_LOGO_URL?.trim() || SR_GROUP_BRAND_URL,
      primaryColor: '#162845',
      accentColor: '#F36F21',
    },
    {
      id: COMPANY_3_ID,
      slot: 3,
      slug: (process.env.COMPANY_3_SLUG?.trim().toLowerCase() || 'company-3').replace(/[^a-z0-9-]/g, '-'),
      code: 'COMP-3',
      name: c3Name,
      shortDescription: process.env.COMPANY_3_DESCRIPTION?.trim() || 'SR Group Corporate & Operations — Independent Payroll, Payslips & Reports',
      logoDataUrl: process.env.COMPANY_3_LOGO_URL?.trim() || SR_GROUP_BRAND_URL,
      primaryColor: '#1A2438',
      accentColor: '#E31E24',
    },
  ];
}

/**
 * Ensures the 3 configured company slots exist idempotently (never duplicates on deploy).
 * Upgrades placeholder names/logos ("Company 2", "Company 3") to the official SR Engineer Private Limited
 * and SR Group identities with their transparent logo automatically.
 */
export async function ensureCompanies(logger?: Pick<Logger, 'info'>): Promise<PublicCompany[]> {
  const slots = configuredCompanySlots();
  const results: PublicCompany[] = [];
  for (const s of slots) {
    const existing = await rawPrisma.company.findUnique({ where: { slot: s.slot }, select: dbSelect });
    if (existing) {
      const envName = process.env[`COMPANY_${s.slot}_NAME`]?.trim();
      const envDesc = process.env[`COMPANY_${s.slot}_DESCRIPTION`]?.trim();
      const envLogo = process.env[`COMPANY_${s.slot}_LOGO_URL`]?.trim();
      const updates: Prisma.CompanyUpdateInput = {};

      if (envName && envName !== existing.name) {
        updates.name = envName;
      } else if (
        s.slot === 1 &&
        (/nexzibyte/i.test(existing.name) || /^company\s*1$/i.test(existing.name.trim()) || existing.name === 'ALCADE ENGINEERS PRIVATE LIMITED')
      ) {
        updates.name = s.name;
      } else if (s.slot === 2 && (/^company\s*2$/i.test(existing.name.trim()) || /nexzibyte/i.test(existing.name))) {
        updates.name = s.name;
      } else if (s.slot === 3 && (/^company\s*3$/i.test(existing.name.trim()) || /nexzibyte/i.test(existing.name))) {
        updates.name = s.name;
      }

      if (envDesc && envDesc !== existing.shortDescription) {
        updates.shortDescription = envDesc;
      } else if (
        existing.shortDescription &&
        (/configure company name/i.test(existing.shortDescription) || /primary operating company/i.test(existing.shortDescription) || /nexzibyte/i.test(existing.shortDescription))
      ) {
        updates.shortDescription = s.shortDescription;
      }

      if (envLogo && envLogo !== existing.logoDataUrl) {
        updates.logoDataUrl = envLogo;
      } else if (existing.logoDataUrl && (/nexzibyte/i.test(existing.logoDataUrl) || existing.logoDataUrl === DEFAULT_LOGO_DATA_URL)) {
        updates.logoDataUrl = s.logoDataUrl;
      } else if (!existing.logoDataUrl && s.logoDataUrl) {
        updates.logoDataUrl = s.logoDataUrl;
      }

      if ((s.slot === 2 || s.slot === 3) && (existing.accentColor === '#2563EB' || existing.accentColor === '#059669')) {
        updates.primaryColor = s.primaryColor;
        updates.accentColor = s.accentColor;
      }

      // Clean up legacy NexziByte branding stored on Company 1 in payroll_settings so payslips/reports print Alcade Engineers Private Limited
      if (s.slot === 1) {
        const brandingRow = await rawPrisma.payrollSetting.findUnique({
          where: { companyId_key: { companyId: existing.id, key: 'branding' } },
          select: { id: true, value: true },
        });
        const b = brandingRow?.value as { companyName?: string | null; logoDataUrl?: string | null } | null;
        const needsBrandingLogo = !b?.logoDataUrl || b.logoDataUrl === DEFAULT_LOGO_DATA_URL;
        if (brandingRow && b && ((b.companyName && /nexzibyte/i.test(b.companyName)) || needsBrandingLogo)) {
          await rawPrisma.payrollSetting.update({
            where: { id: brandingRow.id },
            data: {
              value: {
                ...b,
                ...(b.companyName && /nexzibyte/i.test(b.companyName) ? { companyName: s.name } : {}),
                ...(needsBrandingLogo ? { logoDataUrl: SR_GROUP_LOGO_DATA_URL } : {}),
              } as Prisma.InputJsonValue,
            },
          });
        }
      }

      if (Object.keys(updates).length > 0) {
        const updated = await rawPrisma.company.update({ where: { id: existing.id }, data: updates, select: dbSelect });
        results.push(toPublicCompany(updated));
      } else {
        results.push(toPublicCompany(existing));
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
      select: dbSelect,
    });
    results.push(toPublicCompany(created));
  }
  logger?.info({ count: results.length }, 'Verified 3 independent company tenants');
  return results;
}

/** Resolves a company by slug (or returns Company 1 when slug is omitted for legacy API clients/tests). */
export async function resolveCompanyBySlug(slug?: string): Promise<PublicCompany | null> {
  if (!slug) {
    const row = await rawPrisma.company.findFirst({ where: { slot: 1, active: true }, select: dbSelect });
    return row ? toPublicCompany(row) : null;
  }
  const row = await rawPrisma.company.findFirst({
    where: { slug: { equals: slug.trim().toLowerCase(), mode: 'insensitive' }, active: true },
    select: dbSelect,
  });
  return row ? toPublicCompany(row) : null;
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
        select: dbSelect,
        orderBy: { slot: 'asc' },
        take: 3,
      });
      return { items: items.map(toPublicCompany) };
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
      const company = await rawPrisma.company.findUnique({ where: { id: companyId }, select: dbSelect });
      if (!company) throw notFound('Company');
      return toPublicCompany(company);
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
      const before = await rawPrisma.company.findUnique({ where: { id: companyId }, select: dbSelect });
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
        select: dbSelect,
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
      return toPublicCompany(updated);
    },
  });
}

export function assertSameCompany(recordCompanyId: string | null | undefined, expectedCompanyId: string, resource = 'Resource'): void {
  if (!recordCompanyId || recordCompanyId !== expectedCompanyId) {
    throw new AppError('NOT_FOUND', `${resource} was not found.`);
  }
}
