import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import { AppError } from './errors';
import type { UploadedFile } from './registry';

export const MAX_IMPORT_ROWS = 5000;

/**
 * Neutralises spreadsheet formula injection (CWE-1236): text that a spreadsheet
 * application would interpret as a formula is prefixed with an apostrophe.
 */
export function sanitizeCell(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export interface ParsedSheet {
  headers: string[];
  rows: Record<string, string>[];
}

function cellToText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((r) => r.text).join('');
    if ('result' in value) return cellToText((value as { result?: ExcelJS.CellValue }).result ?? null); // cached result only; formulas are never evaluated
    if ('text' in value) return String((value as { text: unknown }).text);
    if ('error' in value) return '';
    return '';
  }
  return String(value);
}

/** Safely parses an uploaded CSV or XLSX file into header-keyed string rows. */
export async function parseSpreadsheet(file: UploadedFile): Promise<ParsedSheet> {
  const ext = file.originalName.toLowerCase().split('.').pop();
  let headers: string[] = [];
  let rows: Record<string, string>[] = [];
  if (ext === 'xlsx') {
    const isZip = file.buffer.length > 4 && file.buffer[0] === 0x50 && file.buffer[1] === 0x4b && file.buffer[2] === 0x03 && file.buffer[3] === 0x04;
    if (!isZip) throw new AppError('UNSUPPORTED_FILE', 'The file is not a valid .xlsx workbook.');
    const wb = new ExcelJS.Workbook();
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await wb.xlsx.load(file.buffer as any);
    } catch {
      throw new AppError('UNSUPPORTED_FILE', 'The workbook could not be read. Save it again as .xlsx and retry.');
    }
    const ws = wb.worksheets[0];
    if (!ws) throw new AppError('VALIDATION_ERROR', 'The workbook has no worksheets.');
    const headerRow = ws.getRow(1);
    const colCount = ws.actualColumnCount;
    const seenHeaders = new Set<string>();
    for (let c = 1; c <= colCount; c++) {
      const h = cellToText(headerRow.getCell(c).value).trim();
      if (h) {
        const norm = h.toLowerCase();
        if (seenHeaders.has(norm)) throw new AppError('VALIDATION_ERROR', `Duplicate column heading "${h}" in the uploaded spreadsheet.`);
        seenHeaders.add(norm);
      }
      headers.push(h);
    }
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber === 1) return;
      const rec: Record<string, string> = {};
      let any = false;
      headers.forEach((h, i) => {
        if (!h) return;
        const t = cellToText(row.getCell(i + 1).value).trim();
        if (t) any = true;
        rec[h] = t;
      });
      if (any) rows.push(rec);
    });
  } else if (ext === 'csv') {
    const text = file.buffer.toString('utf8').replace(/^\uFEFF/, '');
    const seenCsvHeaders = new Set<string>();
    let dupCsvHeader: string | null = null;
    const parsed = Papa.parse<Record<string, string>>(text, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (raw) => {
        const h = raw.trim();
        if (h) {
          const norm = h.toLowerCase();
          if (seenCsvHeaders.has(norm) && !dupCsvHeader) dupCsvHeader = h;
          seenCsvHeaders.add(norm);
        }
        return h;
      },
    });
    if (dupCsvHeader) throw new AppError('VALIDATION_ERROR', `Duplicate column heading "${dupCsvHeader}" in the uploaded CSV file.`);
    const fatalCsvError = parsed.errors.find((e) => e.type === 'Quotes' || e.type === 'FieldMismatch');
    if (fatalCsvError) {
      const rowNum = typeof fatalCsvError.row === 'number' ? fatalCsvError.row + 2 : 1;
      throw new AppError('VALIDATION_ERROR', `Malformed CSV at row ${rowNum}: ${fatalCsvError.message}`);
    }
    headers = parsed.meta.fields ?? [];
    rows = parsed.data.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v ?? '').trim()])));
  } else {
    throw new AppError('UNSUPPORTED_FILE', 'Only .csv and .xlsx files are accepted.');
  }
  headers = headers.filter(Boolean);
  if (headers.length === 0) throw new AppError('VALIDATION_ERROR', 'The first row must contain column headings.');
  if (rows.length > MAX_IMPORT_ROWS) throw new AppError('VALIDATION_ERROR', `The file has ${rows.length} rows; the maximum per import is ${MAX_IMPORT_ROWS}.`);
  return { headers, rows };
}

export interface SheetColumn {
  header: string;
  key: string;
  width?: number;
  /** Excel number format, e.g. '#,##0.00' for money. */
  numFmt?: string;
  align?: 'left' | 'center' | 'right';
}

export interface SheetSpec {
  name: string;
  title?: string[];
  columns: SheetColumn[];
  rows: Record<string, unknown>[];
  /** Optional summary/totals row rendered below data rows with distinct accounting borders & fill. */
  totalsRow?: Record<string, unknown>;
}

const THIN_BORDER = { style: 'thin' as const, color: { argb: 'FFE2E8F0' } };
const HEADER_BORDER = { style: 'thin' as const, color: { argb: 'FF334155' } };

function displayLength(value: unknown, numFmt?: string): number {
  if (value === null || value === undefined || value === '') return 0;
  if (typeof value === 'number') {
    const formatted = numFmt?.includes('0.00') ? value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(value);
    return formatted.length + 2;
  }
  const s = String(value);
  const longestLine = s.split(/\r?\n/).reduce((m, line) => Math.max(m, line.length), 0);
  return longestLine;
}

/** Builds a clean, print-ready XLSX workbook with sanitised cells, auto-sized columns, and crisp styling. */
export async function buildXlsx(sheets: SheetSpec[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'NexziByte Payroll';
  wb.created = new Date();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name.slice(0, 31), {
      views: [{ showGridLines: true }],
    });
    const colCount = Math.max(1, s.columns.length);
    let start = 1;

    // Optional executive title banner (merged cleanly across the table width only)
    const titles = (s.title ?? []).filter((t) => t !== undefined && t !== null && String(t).trim() !== '');
    titles.forEach((rawLine, idx) => {
      const row = ws.getRow(start);
      const cell = row.getCell(1);
      cell.value = String(sanitizeCell(rawLine));
      if (colCount > 1) ws.mergeCells(start, 1, start, colCount);
      if (idx === 0) {
        cell.font = { name: 'Calibri', size: 13.5, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF16324F' } };
        cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
        row.height = 30;
      } else if (idx === 1) {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1E293B' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDF2F7' } };
        cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
        row.height = 22;
      } else {
        cell.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF92400E' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFBEB' } };
        cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1, wrapText: true };
        row.height = 20;
      }
      for (let c = 1; c <= colCount; c++) {
        const mc = row.getCell(c);
        mc.border = {
          top: idx === 0 ? { style: 'medium', color: { argb: 'FF16324F' } } : undefined,
          bottom: idx === titles.length - 1 ? { style: 'thin', color: { argb: 'FFCBD5E1' } } : undefined,
          left: c === 1 ? { style: 'thin', color: { argb: 'FFCBD5E1' } } : undefined,
          right: c === colCount ? { style: 'thin', color: { argb: 'FFCBD5E1' } } : undefined,
        };
      }
      start++;
    });
    if (titles.length) {
      ws.getRow(start).height = 8;
      start++;
    }

    // Track smart column widths
    const maxLengths = s.columns.map((c) => {
      const headerWords = c.header.split(/\s+/).reduce((m, w) => Math.max(m, w.length), 0);
      const headerFit = Math.min(c.header.length + 3, Math.max(headerWords + 4, 16));
      return Math.max(10, c.width ?? 0, headerFit);
    });

    // Header row — styled strictly on columns 1..colCount (no infinite bar across empty columns)
    const headerRow = ws.getRow(start);
    let maxHeaderLines = 1;
    s.columns.forEach((c, i) => {
      const cell = headerRow.getCell(i + 1);
      cell.value = c.header;
      const align = c.align ?? (c.numFmt ? 'right' : 'left');
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
      cell.alignment = { vertical: 'middle', horizontal: align, wrapText: true };
      cell.border = { top: HEADER_BORDER, bottom: { style: 'medium', color: { argb: 'FF16324F' } }, left: HEADER_BORDER, right: HEADER_BORDER };
      if (c.header.length > 26) maxHeaderLines = Math.max(maxHeaderLines, Math.ceil(c.header.length / 24));
    });
    headerRow.height = Math.min(48, Math.max(26, maxHeaderLines * 15 + 8));

    const isLopCol = (c: SheetColumn) => /\blop\b/i.test(c.header) || /^lop/i.test(c.key);
    const isNetCol = (c: SheetColumn) => /\bnet\b/i.test(c.header) || /^net/i.test(c.key);

    // Data rows with subtle zebra striping, hairline gridlines & clear burgundy LOP / green Net highlighting
    s.rows.forEach((r, idx) => {
      const row = ws.getRow(start + 1 + idx);
      row.height = 20.5;
      const isZebra = idx % 2 === 1;
      s.columns.forEach((c, i) => {
        const v = r[c.key];
        const cell = row.getCell(i + 1);
        const sanitized = v === undefined || v === null ? null : (sanitizeCell(v) as ExcelJS.CellValue);
        cell.value = sanitized;
        const align = c.align ?? (c.numFmt || typeof v === 'number' ? 'right' : 'left');
        const hasLopVal = isLopCol(c) && typeof v === 'number' && v > 0;
        const isNet = isNetCol(c) && typeof v === 'number';
        cell.font = {
          name: 'Calibri',
          size: 10,
          bold: hasLopVal || isNet,
          color: { argb: hasLopVal ? 'FF7A2429' : isNet ? 'FF14532D' : 'FF0F172A' },
        };
        if (hasLopVal) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDF2F2' } };
        else if (isNet) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEEF7F0' } };
        else if (isZebra) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        cell.alignment = { vertical: 'middle', horizontal: align, wrapText: false };
        if (c.numFmt) cell.numFmt = c.numFmt;
        cell.border = { top: THIN_BORDER, bottom: THIN_BORDER, left: THIN_BORDER, right: THIN_BORDER };
        maxLengths[i] = Math.max(maxLengths[i], displayLength(sanitized, c.numFmt) + 3);
      });
    });

    // Optional totals row with formal double-ruled accounting emphasis
    if (s.totalsRow) {
      const totRow = ws.getRow(start + 1 + s.rows.length);
      totRow.height = 24;
      s.columns.forEach((c, i) => {
        const v = s.totalsRow![c.key];
        const cell = totRow.getCell(i + 1);
        const sanitized = v === undefined || v === null ? null : (sanitizeCell(v) as ExcelJS.CellValue);
        cell.value = sanitized;
        const align = c.align ?? (c.numFmt || typeof v === 'number' ? 'right' : 'left');
        const hasLopVal = isLopCol(c) && typeof v === 'number' && v > 0;
        const isNet = isNetCol(c);
        cell.font = {
          name: 'Calibri',
          size: 10,
          bold: true,
          color: { argb: hasLopVal ? 'FF7A2429' : isNet ? 'FF14532D' : 'FF0F172A' },
        };
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: hasLopVal ? 'FFFEE2E2' : isNet ? 'FFDFF0E3' : 'FFE8EEF5' },
        };
        cell.alignment = { vertical: 'middle', horizontal: align };
        if (c.numFmt) cell.numFmt = c.numFmt;
        cell.border = {
          top: { style: 'medium', color: { argb: 'FF16324F' } },
          bottom: { style: 'double', color: { argb: 'FF16324F' } },
          left: THIN_BORDER,
          right: THIN_BORDER,
        };
        maxLengths[i] = Math.max(maxLengths[i], displayLength(sanitized, c.numFmt) + 3);
      });
    }

    // Apply bounded auto-fit column widths
    s.columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      const bounded = Math.min(44, Math.max(10, Math.ceil(maxLengths[i])));
      col.width = c.width ? Math.min(48, Math.max(c.width, bounded)) : bounded;
    });

    // Freeze header row & configure clean print layout
    ws.views = [{ state: 'frozen', ySplit: start, showGridLines: true }];
    if (titles.length && s.rows.length > 0) {
      ws.autoFilter = {
        from: { row: start, column: 1 },
        to: { row: start + s.rows.length, column: colCount },
      };
    }
    ws.pageSetup = {
      paperSize: 9, // A4
      orientation: colCount > 6 ? 'landscape' : 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: `${start}:${start}`,
      margins: { left: 0.35, right: 0.35, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 },
    };
  }
  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}

export function buildCsv(columns: SheetColumn[], rows: Record<string, unknown>[]): Buffer {
  const data = rows.map((r) => columns.map((c) => sanitizeCell(r[c.key] ?? '')));
  return Buffer.from('﻿' + Papa.unparse({ fields: columns.map((c) => c.header), data }), 'utf8');
}

/** Content-Disposition header with a safe ASCII filename. */
export function attachment(filename: string): string {
  const safe = filename.replace(/[^\w.\-]+/g, '_');
  return `attachment; filename="${safe}"`;
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
