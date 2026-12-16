import { XLSX_MIME, attachment, buildXlsx, renderPdf, type SheetColumn } from '@nexzi/server-core';
import type { Response } from 'express';
import { prefixOrgFilename } from '../companies/routes';
import { renderReportHtml, type ReportData } from './templates';

export function sendPdf(res: Response, pdf: Buffer, filename: string, inline: boolean) {
  const orgFile = prefixOrgFilename(filename);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', inline ? `inline; filename="${orgFile.replace(/[^\w.\-]+/g, '_')}"` : attachment(orgFile));
  res.send(pdf);
}

/** Returns the report as JSON, or streams it as PDF / XLSX. */
export async function sendReport(res: Response, format: 'json' | 'pdf' | 'xlsx', report: ReportData, filename: string) {
  if (format === 'json') return report;
  if (format === 'pdf') {
    const pdf = await renderPdf(renderReportHtml(report), {
      landscape: report.columns.length > 6,
      margin: { top: '11mm', right: '9mm', bottom: '15mm', left: '9mm' },
      footerText: report.title,
    });
    sendPdf(res, pdf, `${filename}.pdf`, false);
    return;
  }
  const cols: SheetColumn[] = report.columns.map((c) => ({
    header: c.header,
    key: c.key,
    width: c.numeric ? 15 : 20,
    numFmt: c.numeric ? '#,##0.00' : undefined,
    align: c.numeric ? 'right' : 'left',
  }));
  const toCell = (row: Record<string, string | number | null>) =>
    Object.fromEntries(
      report.columns.map((c) => {
        const raw = row[c.key];
        if (!c.numeric || raw === null || raw === undefined || raw === '') return [c.key, raw ?? ''];
        const n = Number(raw);
        return [c.key, Number.isFinite(n) ? n : ''];
      }),
    );
  const rows = report.rows.map(toCell);
  const totalsRow = report.totals ? toCell(report.totals) : undefined;
  const buf = await buildXlsx([{ name: report.title.slice(0, 31), title: [report.title, report.subtitle, ...report.banners], columns: cols, rows, totalsRow }]);
  res.setHeader('Content-Type', XLSX_MIME);
  res.setHeader('Content-Disposition', attachment(prefixOrgFilename(`${filename}.xlsx`)));
  res.send(buf);
}
