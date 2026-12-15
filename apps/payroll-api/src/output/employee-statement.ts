import { z } from 'zod';
import { AppError, Dec, money, notFound, renderPdf, type ApiRegistry, type AuthUser } from '@nexzi/server-core';
import { prisma } from '../db';
import { audit } from '../audit';
import { config } from '../config';
import { MONTHS, periodLabel } from '../payroll/service';
import { employedDaysInMonth, type CalcSummary } from '../payroll/engine';
import { getSettings } from '../settings';
import { amountInWords, type ReportData } from './templates';
import { renderEmployeeStatementHtml, type EmployeeStatementData, type EmployeeStatementRow } from './statutory-templates';
import { sendPdf, sendReport } from './report-export';
import { computeLopBreakdown } from './lop-helper';
import { isBasicComponent, isConveyanceComponent, isDaComponent, isHraComponent, isLegacySpecialComponent, splitLegacySpecial } from './special-split';

const formatQ = z.enum(['json', 'pdf', 'xlsx']).default('json');
const canSeeAmounts = (u: AuthUser) => u.permissions.has('payroll.view_amounts');
const fmtDay = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}`;

const isBasic = isBasicComponent;
const isDa = isDaComponent;
const isHra = isHraComponent;
const isSpecial = isLegacySpecialComponent;
const isConv = isConveyanceComponent;

export function registerEmployeeStatementRoutes(r: ApiRegistry) {
  r.add({
    method: 'get',
    path: '/reports/employee-statement',
    tag: 'Reports',
    summary: 'Employee-wise salary statement (month by month)',
    permission: ['reports.view'],
    produces: 'xlsx',
    query: z.object({ employeeId: z.string().uuid(), year: z.coerce.number().int().min(2000).max(2100).optional(), format: formatQ }),
    handler: async ({ query, res, user, ip }) => {
      if (!canSeeAmounts(user)) throw new AppError('FORBIDDEN', 'You do not have permission to view payroll amounts.');
      const [emp, settings] = await Promise.all([
        prisma.employee.findUnique({
          where: { id: query.employeeId },
          include: { department: true, designation: true, bankAccount: true },
        }),
        getSettings(),
      ]);
      if (!emp) throw notFound('Employee');

      const rowsDb = await prisma.payrollRunEmployee.findMany({
        where: { employeeId: emp.id, payrollRun: { status: { not: 'DRAFT' }, ...(query.year ? { year: query.year } : {}) } },
        include: {
          payrollRun: true,
          salaryVersion: { include: { values: { include: { component: true } } } },
        },
        orderBy: [{ payrollRun: { year: 'asc' } }, { payrollRun: { month: 'asc' } }],
      });

      const runIds = rowsDb.map((m) => m.payrollRunId);
      const lines = runIds.length
        ? await prisma.payrollLine.findMany({
            where: { employeeId: emp.id, payrollRunId: { in: runIds } },
            orderBy: [{ sortOrder: 'asc' }, { componentCode: 'asc' }],
          })
        : [];

      const brand = settings.branding;
      const companyName = brand.companyName || config.PAYSLIP_COMPANY_NAME;
      const companyAddress = brand.address ?? 'PLOT NO: 29, IInd FLOOR, PHASE II, PAIGHA COLONY,\nS.P ROAD, SECUNDERABAD. 500003 TELANGANA.';
      const employerPfNumber = brand.employerPfNumber || 'AP/HYD/1358124';
      const employerEsiCode = brand.employerEsiCode || '52-00-052639-000-1099';
      const advanceKey = settings.inputMappings.advanceRecovery;

      let totRate = new Dec(0);
      let totBasic = new Dec(0);
      let totDa = new Dec(0);
      let totHra = new Dec(0);
      let totSpecial = new Dec(0);
      let totConv = new Dec(0);
      let totOtherEarn = new Dec(0);
      let totGross = new Dec(0);
      let totEpf = new Dec(0);
      let totEsi = new Dec(0);
      let totPt = new Dec(0);
      let totAdv = new Dec(0);
      let totLopDed = new Dec(0);
      let totTds = new Dec(0);
      let totOtherDed = new Dec(0);
      let totLopAndOther = new Dec(0);
      let totDed = new Dec(0);
      let totEpfWages = new Dec(0);
      let totEsiWages = new Dec(0);
      let totEmployerPf = new Dec(0);
      let totEmployerEsi = new Dec(0);
      let totNet = new Dec(0);

      const stmtRows: EmployeeStatementRow[] = rowsDb.map((m, idx) => {
        const monthLines = lines.filter((l) => l.payrollRunId === m.payrollRunId);
        const earnLines = monthLines.filter((l) => l.componentType === 'EARNING');
        const dedLines = monthLines.filter((l) => l.componentType === 'DEDUCTION');
        const summary = (m.calcSummary ?? {}) as Partial<CalcSummary>;
        const daysInMonth = new Date(Date.UTC(m.payrollRun.year, m.payrollRun.month, 0)).getUTCDate();
        const employedDays = summary.employedDays ?? employedDaysInMonth(emp, m.payrollRun.year, m.payrollRun.month);
        const lopDays = summary.lopDays ?? '0';
        const payableDays = summary.payableDays ?? String(employedDays);

        const lopInfo = computeLopBreakdown({
          lines: monthLines,
          salaryVersionValues: m.salaryVersion?.values ?? [],
          summary,
          daysInMonthFallback: daysInMonth,
          employedDaysFallback: employedDays,
          grossFallback: m.gross ? new Dec(m.gross.toString()) : undefined,
        });

        let basic = new Dec(0);
        let da = new Dec(0);
        let hra = new Dec(0);
        let conveyance = new Dec(0);
        let otherEarning = new Dec(0);
        for (const l of earnLines) {
          const amt = new Dec(l.amount.toString());
          if (isBasic(l.componentCode, l.componentName)) basic = basic.add(amt);
          else if (isDa(l.componentCode, l.componentName)) da = da.add(amt);
          else if (isHra(l.componentCode, l.componentName)) hra = hra.add(amt);
          else if (isSpecial(l.componentCode, l.componentName)) {
            const sp = splitLegacySpecial(amt);
            da = da.add(sp.da);
            hra = hra.add(sp.hra);
          } else if (isConv(l.componentCode, l.componentName)) conveyance = conveyance.add(amt);
          else otherEarning = otherEarning.add(amt);
        }
        const special = da.add(hra);

        let epf = new Dec(0);
        let esi = new Dec(0);
        let pt = new Dec(0);
        let advance = new Dec(0);
        let explicitLop = new Dec(0);
        let tds = new Dec(0);
        let otherDed = new Dec(0);
        let epfWages = new Dec(0);
        let esiWages = new Dec(0);
        let empEmployerPf = new Dec(0);
        let empEmployerEsi = new Dec(0);

        for (const l of dedLines) {
          const det = (l.calcDetail ?? {}) as Record<string, unknown>;
          const amt = new Dec(l.amount.toString());
          if (det.formulaRef === 'STATUTORY_PF' || /^(E?PF)(_|$)/i.test(l.componentCode)) {
            epf = epf.add(amt);
            if (typeof det.pfWages === 'string') epfWages = new Dec(det.pfWages);
            if (typeof det.employerContribution === 'string') empEmployerPf = empEmployerPf.add(new Dec(det.employerContribution));
          } else if (det.formulaRef === 'STATUTORY_ESI' || /^ESI(C)?(_|$)/i.test(l.componentCode)) {
            esi = esi.add(amt);
            if (det.esiCovered === 'yes' || amt.gt(0)) {
              if (typeof det.esiWages === 'string') esiWages = new Dec(det.esiWages);
              if (typeof det.employerContribution === 'string') empEmployerEsi = empEmployerEsi.add(new Dec(det.employerContribution));
            }
          } else if (/^(PT|PROF_TAX|PROFESSIONAL_TAX)$/i.test(l.componentCode) || /professional tax/i.test(l.componentName)) {
            pt = pt.add(amt);
          } else if ((advanceKey && det.inputKey === advanceKey) || /^(SALARY_)?ADV(ANCE)?(_REC(OVERY)?)?$/i.test(l.componentCode)) {
            advance = advance.add(amt);
          } else if (/^(LOP|LOSS_OF_PAY)$/i.test(l.componentCode) || /loss\s*of\s*pay/i.test(l.componentName)) {
            explicitLop = explicitLop.add(amt);
          } else if (det.formulaRef === 'STATUTORY_TDS' || /^TDS$/i.test(l.componentCode)) {
            tds = tds.add(amt);
          } else {
            otherDed = otherDed.add(amt);
          }
        }

        const lopDedDec = lopInfo.lopDeduction;
        const lopAndOtherDed = explicitLop.add(tds).add(otherDed);
        const grossDec = m.gross ? new Dec(m.gross.toString()) : basic.add(special).add(conveyance).add(otherEarning);
        const dedDec = m.deductions ? new Dec(m.deductions.toString()) : epf.add(esi).add(pt).add(advance).add(lopAndOtherDed);
        const netDec = m.net ? new Dec(m.net.toString()) : grossDec.sub(dedDec);

        totRate = totRate.add(lopInfo.monthlyRateTotal);
        totBasic = totBasic.add(basic);
        totDa = totDa.add(da);
        totHra = totHra.add(hra);
        totSpecial = totSpecial.add(special);
        totConv = totConv.add(conveyance);
        totOtherEarn = totOtherEarn.add(otherEarning);
        totGross = totGross.add(grossDec);
        totEpf = totEpf.add(epf);
        totEsi = totEsi.add(esi);
        totPt = totPt.add(pt);
        totAdv = totAdv.add(advance);
        totLopDed = totLopDed.add(lopDedDec);
        totTds = totTds.add(tds);
        totOtherDed = totOtherDed.add(otherDed);
        totLopAndOther = totLopAndOther.add(lopAndOtherDed);
        totDed = totDed.add(dedDec);
        totEpfWages = totEpfWages.add(epfWages);
        totEsiWages = totEsiWages.add(esiWages);
        totEmployerPf = totEmployerPf.add(empEmployerPf);
        totEmployerEsi = totEmployerEsi.add(empEmployerEsi);
        totNet = totNet.add(netDec);

        return {
          sno: idx + 1,
          period: periodLabel(m.payrollRun.year, m.payrollRun.month),
          status: m.payrollRun.status.replace('_', ' '),
          payableDays,
          lopDays,
          daysInMonth: String(summary.daysInMonth ?? daysInMonth),
          monthlyRate: money(lopInfo.monthlyRateTotal),
          lopDeduction: money(lopDedDec),
          basic: money(basic),
          da: money(da),
          hra: money(hra),
          special: money(special),
          conveyance: money(conveyance),
          otherEarning: money(otherEarning),
          gross: money(grossDec),
          epf: money(epf),
          esi: money(esi),
          pt: money(pt),
          advance: money(advance),
          tds: money(tds),
          otherDed: money(otherDed),
          lopAndOtherDed: money(lopAndOtherDed),
          totalDeductions: money(dedDec),
          epfWages: money(epfWages),
          esiWages: money(esiWages),
          netPay: money(netDec),
        };
      });

      const hasUnfinalised = rowsDb.some((m) => m.payrollRun.status !== 'FINALISED');
      const periodBadge = query.year ? `YEAR ${query.year}` : 'ALL PERIODS';
      const pfDisplay = emp.pfNumber || `${employerPfNumber}/${emp.employeeCode}`;
      const esiDisplay = emp.esiNumber || (totEsi.gt(0) ? 'PENDING' : 'EXEMPTED');
      const bankSummary = emp.bankAccount ? `${emp.bankAccount.bankName} · XXXXXXXX${emp.bankAccount.accountLast4}` : 'N/A';

      if (query.format !== 'json') await audit.write({ actorId: user.id, action: 'report.exported', entity: 'employee', entityId: emp.id, metadata: { report: 'employee-statement', format: query.format }, ip });

      if (query.format === 'pdf') {
        const statementData: EmployeeStatementData = {
          companyName,
          companyAddress,
          employerEsiCode,
          employerPfNumber,
          periodBadge,
          hasUnfinalised,
          employee: {
            employeeCode: emp.employeeCode,
            employeeName: emp.fullName,
            department: emp.department?.name ?? 'N/A',
            designation: emp.designation?.name ?? 'N/A',
            dateJoined: fmtDay(emp.joiningDate),
            pfNumber: pfDisplay,
            esiNumber: esiDisplay,
            uan: emp.uanNumber ?? 'N/A',
            pan: emp.panNumber ?? 'N/A',
            bankSummary,
          },
          rows: stmtRows,
          totals: {
            monthlyRate: money(totRate),
            lopDeduction: money(totLopDed),
            basic: money(totBasic),
            da: money(totDa),
            hra: money(totHra),
            special: money(totSpecial),
            conveyance: money(totConv),
            otherEarning: money(totOtherEarn),
            gross: money(totGross),
            epf: money(totEpf),
            esi: money(totEsi),
            pt: money(totPt),
            advance: money(totAdv),
            tds: money(totTds),
            otherDed: money(totOtherDed),
            lopAndOtherDed: money(totLopAndOther),
            totalDeductions: money(totDed),
            epfWages: money(totEpfWages),
            esiWages: money(totEsiWages),
            employerPf: money(totEmployerPf),
            employerEsi: money(totEmployerEsi),
            netPay: money(totNet),
            netInWords: amountInWords(money(totNet)),
          },
        };
        const pdf = await renderPdf(renderEmployeeStatementHtml(statementData), {
          landscape: true,
          margin: { top: '8mm', right: '7mm', bottom: '12mm', left: '7mm' },
          footerText: `${companyName} · Employee Salary Statement (${emp.employeeCode}) · ${periodBadge}`,
        });
        return sendPdf(res, pdf, `salary-statement-${emp.employeeCode}${query.year ? `-${query.year}` : ''}.pdf`, false);
      }

      const report: ReportData = {
        title: `Salary Statement — ${emp.fullName} (${emp.employeeCode})`,
        subtitle: `${companyName} · ${query.year ? `Year ${query.year}` : 'All periods'} · PF: ${pfDisplay} · ESI: ${esiDisplay}`,
        banners: [...(hasUnfinalised ? ['Includes payroll months that are not finalised.'] : [])],
        columns: [
          { header: 'Month', key: 'period' },
          { header: 'Status', key: 'status' },
          { header: 'Payable Days', key: 'days' },
          { header: 'LOP Days', key: 'lopDays', numeric: true },
          { header: 'Monthly Rate', key: 'monthlyRate', numeric: true },
          { header: 'LOP Deduction', key: 'lopDeduction', numeric: true },
          { header: 'Basic', key: 'basic', numeric: true },
          { header: 'Dearness Allowance (DA)', key: 'da', numeric: true },
          { header: 'House Rent Allowance (HRA)', key: 'hra', numeric: true },
          { header: 'Conveyance', key: 'conveyance', numeric: true },
          { header: 'Gross Earned', key: 'gross', numeric: true },
          { header: 'EPF', key: 'epf', numeric: true },
          { header: 'ESI', key: 'esi', numeric: true },
          { header: 'Prof. Tax', key: 'pt', numeric: true },
          { header: 'Advance', key: 'advance', numeric: true },
          { header: 'TDS', key: 'tds', numeric: true },
          { header: 'Other Ded.', key: 'otherDed', numeric: true },
          { header: 'Total Deductions', key: 'deductions', numeric: true },
          { header: 'Net Pay', key: 'net', numeric: true },
        ],
        rows: stmtRows.map((row) => ({
          period: row.period,
          status: row.status,
          days: `${row.payableDays}/${row.daysInMonth}`,
          lopDays: row.lopDays,
          monthlyRate: row.monthlyRate ?? row.gross,
          lopDeduction: row.lopDeduction ?? '0.00',
          basic: row.basic,
          da: row.da ?? '0.00',
          hra: row.hra ?? '0.00',
          conveyance: row.conveyance,
          gross: row.gross,
          epf: row.epf,
          esi: row.esi,
          pt: row.pt,
          advance: row.advance,
          tds: row.tds ?? '0.00',
          otherDed: row.otherDed ?? '0.00',
          deductions: row.totalDeductions,
          net: row.netPay,
        })),
        totals: {
          period: 'Total',
          status: '',
          days: '',
          lopDays: '',
          monthlyRate: money(totRate),
          lopDeduction: money(totLopDed),
          basic: money(totBasic),
          da: money(totDa),
          hra: money(totHra),
          conveyance: money(totConv),
          gross: money(totGross),
          epf: money(totEpf),
          esi: money(totEsi),
          pt: money(totPt),
          advance: money(totAdv),
          tds: money(totTds),
          otherDed: money(totOtherDed),
          deductions: money(totDed),
          net: money(totNet),
        },
      };
      return sendReport(res, query.format, report, `salary-statement-${emp.employeeCode}`);
    },
  });
}
