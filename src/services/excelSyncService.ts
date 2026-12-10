import * as XLSX from 'xlsx';
import { OtrRecord } from '../types';
import {
  ImportBatchItem,
  normalizeDateToken,
  parseFechaSegura,
  parsePrice,
  formatCurrency,
} from './dataService';

// ============================================================================
// CONFIGURACIÓN CENTRALIZADA (Fácil de ampliar)
// ============================================================================

export interface SheetTabConfig {
  tabName: string;
  cliente: string;
  hasEnvioColA: boolean;
}

export const SHEET_CONFIG: SheetTabConfig[] = [
  { tabName: 'CERRO VANGUARDIA', cliente: 'CERRO VANGUARDIA', hasEnvioColA: true },
  { tabName: 'VELADERO', cliente: 'VELADERO', hasEnvioColA: true },
  { tabName: 'NEUM. PIOLI', cliente: 'NEUMATICOS PIOLI', hasEnvioColA: false },
];

// Valor asignado a CONTROL_ENTREGA cuando tanto FECHA_TT como FECHA_COMPROMETIDA son "BAJA"
export const CONTROL_ENTREGA_PARA_BAJA = 'CUMPLIDO';

// Valor por defecto para ESTADO cuando viene vacío en Excel y ninguna fecha tiene "BAJA"
export const DEFAULT_ESTADO_WHEN_EMPTY = 'PLANTA';

// Valores aceptados para ESTADO en Excel (cualquier otro dispara advertencia)
export const ESTADO_ACEPTADOS = [
  'ENTREGADO',
  'PLANTA',
  'BAJA',
  'ENTREGADO - BAJA',
] as const;

// Campos que pertenecen exclusivamente a BD_PLANTA y NUNCA deben sobreescribirse desde Excel
export const BD_ONLY_PROTECTED_FIELDS = [
  'NRO_INTERNO',
  'FIT',
  'DISENIO_RECAUCHAJE',
  'DISENIO_NEUMATICO',
  'TIPO',
  'CANT_LOTE',
] as const;

export type ExcelMappedField =
  | 'CLIENTE'
  | 'ENVIO'
  | 'FECHA_INGRESO'
  | 'REMITO_INGRESO'
  | 'MARCA'
  | 'MEDIDA'
  | 'SERIE'
  | 'TRABAJO_A_REALIZAR'
  | 'N_COTIZACION'
  | 'LINK_COTIZACION'
  | 'FECHA_COMPROMETIDA'
  | 'FECHA_TT'
  | 'CONTROL_ENTREGA'
  | 'SOLPED'
  | 'REMITO_SALIDA'
  | 'LINK_REMITO'
  | 'FECHA_RETIRO'
  | 'PRECIO'
  | 'OC'
  | 'LINK_OC'
  | 'FACTURA'
  | 'LINK_FACTURA'
  | 'FECHA_FACTURA'
  | 'HESS'
  | 'ESTADO';

// Sinónimos exactos tras normalizar encabezado (sin tildes, mayúsculas, sin º ° ª . $, espacios colapsados)
export const EXCEL_HEADER_SYNONYMS: Record<
  Exclude<
    ExcelMappedField,
    | 'CLIENTE'
    | 'ENVIO'
    | 'CONTROL_ENTREGA'
    | 'LINK_COTIZACION'
    | 'LINK_REMITO'
    | 'LINK_OC'
    | 'LINK_FACTURA'
  >,
  string[]
> = {
  FECHA_INGRESO: ['FECHA INGRESO', 'FECHA DE INGRESO'],
  REMITO_INGRESO: ['REMITO INGRESO', 'REMITO'],
  MARCA: ['MARCA'],
  MEDIDA: ['MEDIDA'],
  SERIE: ['SERIE'],
  TRABAJO_A_REALIZAR: ['TRABAJO A REALIZAR'],
  N_COTIZACION: ['N COTIZACION', 'N A COTIZACION', 'NA COTIZACION', 'NRO COTIZACION', 'NO COTIZACION'],
  FECHA_COMPROMETIDA: ['FECHA COMPROMETIDA'],
  FECHA_TT: ['FECHA TT'],
  SOLPED: ['SOLPED'],
  REMITO_SALIDA: ['REMITO ENTREGA', 'REMITO SALIDA'],
  FECHA_RETIRO: ['FECHA RETIRO'],
  PRECIO: ['PRECIO', 'VALOR US', 'VALOR U S'],
  OC: ['OC', 'O C', 'ORDEN DE COMPRA'],
  FACTURA: ['FACTURA', 'N FACTURA', 'N A FACTURA', 'NA FACTURA', 'NRO FACTURA'],
  FECHA_FACTURA: ['FECHA FACTURA'],
  HESS: ['HES', 'HESS'],
  ESTADO: ['ESTADO'],
};

export const FIELD_LABELS: Record<ExcelMappedField, string> = {
  CLIENTE: 'Cliente',
  ENVIO: 'Envío',
  FECHA_INGRESO: 'F. Ingreso',
  REMITO_INGRESO: 'Remito Ingreso',
  MARCA: 'Marca',
  MEDIDA: 'Medida',
  SERIE: 'Serie',
  TRABAJO_A_REALIZAR: 'Trabajo a Realizar',
  N_COTIZACION: 'N° Cotización',
  LINK_COTIZACION: 'Link Cotización',
  FECHA_COMPROMETIDA: 'F. Comprometida',
  FECHA_TT: 'F. TT',
  CONTROL_ENTREGA: 'Control Entrega',
  SOLPED: 'SOLPED',
  REMITO_SALIDA: 'Remito Entrega',
  LINK_REMITO: 'Link Remito',
  FECHA_RETIRO: 'F. Retiro',
  PRECIO: 'Precio',
  OC: 'O. C.',
  LINK_OC: 'Link O. C.',
  FACTURA: 'Factura',
  LINK_FACTURA: 'Link Factura',
  FECHA_FACTURA: 'F. Factura',
  HESS: 'HES',
  ESTADO: 'Estado',
};

const FIELD_TO_LINK_FIELD: Partial<
  Record<ExcelMappedField, 'LINK_COTIZACION' | 'LINK_REMITO' | 'LINK_OC' | 'LINK_FACTURA'>
> = {
  N_COTIZACION: 'LINK_COTIZACION',
  REMITO_SALIDA: 'LINK_REMITO',
  OC: 'LINK_OC',
  FACTURA: 'LINK_FACTURA',
};

const LINK_FIELDS_SET = new Set<ExcelMappedField>([
  'LINK_COTIZACION',
  'LINK_REMITO',
  'LINK_OC',
  'LINK_FACTURA',
]);

const DATE_FIELDS_CHECK: ExcelMappedField[] = [
  'FECHA_INGRESO',
  'FECHA_COMPROMETIDA',
  'FECHA_TT',
  'FECHA_RETIRO',
  'FECHA_FACTURA',
];

const SPECIAL_TOKEN_DATE_FIELDS: ExcelMappedField[] = [
  'FECHA_COMPROMETIDA',
  'FECHA_TT',
  'FECHA_RETIRO',
  'FECHA_FACTURA',
];

const TEXT_ID_FIELDS = new Set<ExcelMappedField>([
  'REMITO_INGRESO',
  'REMITO_SALIDA',
  'SOLPED',
  'OC',
  'FACTURA',
  'HESS',
]);

// ============================================================================
// TIPOS DEL PARSER Y MOTOR DE DIFF
// ============================================================================

export type RowWarningSeverity = 'warning' | 'blocking';

export interface ExcelRowWarning {
  id: string;
  sheetName: string;
  excelRow: number;
  serie: string;
  cliente: string;
  field?: ExcelMappedField;
  code:
    | 'invalid_date_text'
    | 'date_out_of_range'
    | 'missing_key'
    | 'missing_envio'
    | 'non_contiguous_envio'
    | 'invalid_estado'
    | 'duplicate_key';
  severity: RowWarningSeverity;
  originalValue?: string;
  message: string;
}

export interface EstadoMeta {
  source: 'excel' | 'inferred' | 'default';
  reason?: string;
}

export interface ParsedExcelRow {
  rowId: string;
  sheetName: string;
  excelRow: number;
  cliente: string;
  keyMode: 'remito' | 'fecha' | 'missing';
  compositeKey: string; // R|CLIENTE|SERIE|REMITO o F|CLIENTE|SERIE|FECHA_ISO
  syncable: boolean;
  isDuplicateInExcel: boolean;
  mappedFields: ExcelMappedField[];
  excludedDateFields: ExcelMappedField[]; // Campos con texto inválido en fecha que NO se importan
  precioHasValue: boolean; // Si el Excel trajo un valor numérico explícito en PRECIO
  estadoMeta: EstadoMeta;
  warnings: ExcelRowWarning[];
  values: {
    CLIENTE: string;
    ENVIO: string;
    FECHA_INGRESO: string; // yyyy-mm-dd o '' si faltó/inválida
    REMITO_INGRESO: string;
    MARCA: string;
    MEDIDA: string;
    SERIE: string;
    TRABAJO_A_REALIZAR: string;
    N_COTIZACION: string;
    LINK_COTIZACION: string;
    FECHA_COMPROMETIDA: string; // yyyy-mm-dd | token | ''
    FECHA_TT: string; // yyyy-mm-dd | token | ''
    CONTROL_ENTREGA: string;
    SOLPED: string;
    REMITO_SALIDA: string;
    LINK_REMITO: string;
    FECHA_RETIRO: string; // yyyy-mm-dd | token | ''
    PRECIO: number;
    OC: string;
    LINK_OC: string;
    FACTURA: string;
    LINK_FACTURA: string;
    FECHA_FACTURA: string; // yyyy-mm-dd | token | ''
    HESS: string;
    ESTADO: string;
  };
}

export interface IgnoredColumnInfo {
  sheetName: string;
  columnLetter: string;
  headerName: string;
}

export interface ParsedTabSummary {
  tabName: string;
  cliente: string;
  rowCount: number;
  mappedFields: ExcelMappedField[];
  ignoredColumns: IgnoredColumnInfo[];
}

export interface EnvioGroupSummary {
  cliente: string;
  envio: string;
  hasEnvio: boolean;
  count: number;
  totalPrecio: number;
  minFechaIngreso: string; // yyyy-mm-dd o ''
  maxFechaIngreso: string; // yyyy-mm-dd o ''
}

export interface ParsedExcelWorkbook {
  fileName: string;
  processedTabs: ParsedTabSummary[];
  ignoredTabs: string[];
  missingTabs: string[];
  rows: ParsedExcelRow[];
  warnings: ExcelRowWarning[];
  envioSummaries: EnvioGroupSummary[];
  totalExcelRowsScanned: number;
}

export interface FieldDiff {
  field: ExcelMappedField;
  label: string;
  before: string;
  after: string;
  isDateOrToken?: boolean;
  isLink?: boolean;
}

export interface DiffCreateEntry {
  excelRow: ParsedExcelRow;
  batchItem: ImportBatchItem;
}

export interface DiffUpdateEntry {
  excelRow: ParsedExcelRow;
  existingRecord: OtrRecord;
  fieldDiffs: FieldDiff[];
  batchItem: ImportBatchItem;
}

export interface DiffUnchangedEntry {
  excelRow: ParsedExcelRow;
  existingRecord: OtrRecord;
}

export interface DiffAmbiguousEntry {
  excelRow: ParsedExcelRow;
  candidateRecords: OtrRecord[];
  reason: string;
}

export interface DiffSkippedEntry {
  excelRow: ParsedExcelRow;
  reason: string;
}

export interface ExcelDiffResult {
  creates: DiffCreateEntry[];
  updates: DiffUpdateEntry[];
  unchanged: DiffUnchangedEntry[];
  ambiguous: DiffAmbiguousEntry[];
  skipped: DiffSkippedEntry[];
  batchItems: ImportBatchItem[];
}

// ============================================================================
// UTILIDADES DE NORMALIZACIÓN
// ============================================================================

export function normalizeKeyPart(val: unknown): string {
  if (val === null || val === undefined) return '';
  let s = String(val).trim().toUpperCase();
  if (!s) return '';
  if (typeof s.normalize === 'function') {
    s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  return s.replace(/\s+/g, ' ').trim();
}

const EMPTY_REMITO_PLACEHOLDERS = new Set(['-', '—', 'S/R', 'S/N', 'SIN REMITO']);

/**
 * Normaliza REMITO_INGRESO como texto canónico para clave y diff:
 * trim, sin ".0" final, sin espacios, sin ceros a la izquierda en remitos numéricos
 * (ej. Excel "0160" == Google Sheets "160") y placeholders ("-", "S/R") tratados como vacío.
 */
export function normalizeRemitoValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  let s = String(val).trim();
  if (!s) return '';
  const collapsedUpper = s.toUpperCase().replace(/\s+/g, ' ');
  if (EMPTY_REMITO_PLACEHOLDERS.has(collapsedUpper)) {
    return '';
  }
  if (/^\d+\.0+$/.test(s)) {
    s = s.replace(/\.0+$/, '');
  }
  s = s.replace(/\s+/g, '').toUpperCase();
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) {
    s = s.replace(/[.,]/g, '');
  }
  if (/^\d+$/.test(s)) {
    s = s.replace(/^0+(?=\d)/, '');
  }
  return s;
}

function normalizeNumericIdForDiff(val: unknown): string {
  if (val === null || val === undefined) return '';
  let s = String(val).trim().replace(/\s+/g, ' ');
  if (!s) return '';
  if (/^\d+\.0+$/.test(s)) {
    s = s.replace(/\.0+$/, '');
  }
  if (/^\d+$/.test(s)) {
    s = s.replace(/^0+(?=\d)/, '');
  }
  return s;
}

export function normalizeHeaderName(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  let s = String(raw).trim().toUpperCase();
  if (!s) return '';
  if (typeof s.normalize === 'function') {
    s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }
  // Quitar caracteres º ° ª . $
  s = s.replace(/[º°ª.$]/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

function matchHeaderSynonym(
  normalizedHeader: string
):
  | Exclude<
      ExcelMappedField,
      | 'CLIENTE'
      | 'ENVIO'
      | 'CONTROL_ENTREGA'
      | 'LINK_COTIZACION'
      | 'LINK_REMITO'
      | 'LINK_OC'
      | 'LINK_FACTURA'
    >
  | null {
  if (!normalizedHeader) return null;
  const entries = Object.entries(EXCEL_HEADER_SYNONYMS) as Array<
    [
      Exclude<
        ExcelMappedField,
        | 'CLIENTE'
        | 'ENVIO'
        | 'CONTROL_ENTREGA'
        | 'LINK_COTIZACION'
        | 'LINK_REMITO'
        | 'LINK_OC'
        | 'LINK_FACTURA'
      >,
      string[],
    ]
  >;
  for (const [field, synonyms] of entries) {
    if (synonyms.includes(normalizedHeader)) {
      return field;
    }
  }
  return null;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function formatUtcYmd(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function isValidCalendarYmd(year: number, month: number, day: number): boolean {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    !isNaN(dt.getTime()) &&
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Convierte un objeto Date proveniente de SheetJS (cellDates:true) a componentes UTC seguros,
 * evitando desfases de 1 día en zonas horarias negativas (ej. Argentina UTC-3) o derivas LMT de segundos.
 */
function extractUtcDatePartsFromSheetDate(date: Date): { year: number; month: number; day: number } {
  let safeDate = date;
  if (date.getUTCHours() === 23 && date.getUTCMinutes() >= 50) {
    safeDate = new Date(date.getTime() + 10 * 60 * 1000);
  }
  return {
    year: safeDate.getUTCFullYear(),
    month: safeDate.getUTCMonth() + 1,
    day: safeDate.getUTCDate(),
  };
}

/**
 * Expande todas las celdas combinadas (sheet["!merges"]) copiando el valor de la celda
 * superior izquierda hacia todas las celdas del rango combinado (ENVIO, año, etc.).
 */
export function expandWorksheetMerges(ws: XLSX.WorkSheet): void {
  const merges = ws['!merges'];
  if (!Array.isArray(merges) || merges.length === 0) return;

  for (const merge of merges) {
    const topAddr = XLSX.utils.encode_cell({ r: merge.s.r, c: merge.s.c });
    const topCell = ws[topAddr] as XLSX.CellObject | undefined;
    if (!topCell || topCell.v === undefined || topCell.v === null || String(topCell.v).trim() === '') {
      continue;
    }

    for (let r = merge.s.r; r <= merge.e.r; r++) {
      for (let c = merge.s.c; c <= merge.e.c; c++) {
        if (r === merge.s.r && c === merge.s.c) continue;
        const targetAddr = XLSX.utils.encode_cell({ r, c });
        const existing = ws[targetAddr] as XLSX.CellObject | undefined;
        if (!existing || existing.v === undefined || existing.v === null || String(existing.v).trim() === '') {
          ws[targetAddr] = { ...topCell };
        }
      }
    }
  }
}

type ExcelDateParseResult =
  | { kind: 'empty' }
  | { kind: 'date'; iso: string }
  | { kind: 'token'; token: string }
  | { kind: 'out_of_range'; original: string }
  | { kind: 'invalid_text'; original: string };

function parseExcelDateCell(
  cell: XLSX.CellObject | undefined,
  allowDateTokens: boolean
): ExcelDateParseResult {
  if (!cell || cell.v === undefined || cell.v === null) {
    return { kind: 'empty' };
  }

  if (cell.v instanceof Date) {
    if (isNaN(cell.v.getTime())) {
      return { kind: 'invalid_text', original: String(cell.w || '') };
    }
    const { year, month, day } = extractUtcDatePartsFromSheetDate(cell.v);
    if (year < 2000 || year > 2100) {
      return { kind: 'out_of_range', original: formatUtcYmd(year, month, day) };
    }
    if (!isValidCalendarYmd(year, month, day)) {
      return { kind: 'invalid_text', original: String(cell.w || cell.v.toISOString()) };
    }
    return { kind: 'date', iso: formatUtcYmd(year, month, day) };
  }

  if (typeof cell.v === 'number') {
    if (isNaN(cell.v)) return { kind: 'empty' };
    if (cell.t === 'n' && cell.z && /[dmy]/i.test(String(cell.z))) {
      const code = XLSX.SSF.parse_date_code(cell.v);
      if (code && code.y && code.m && code.d) {
        if (code.y < 2000 || code.y > 2100) {
          return { kind: 'out_of_range', original: formatUtcYmd(code.y, code.m, code.d) };
        }
        if (isValidCalendarYmd(code.y, code.m, code.d)) {
          return { kind: 'date', iso: formatUtcYmd(code.y, code.m, code.d) };
        }
      }
    }
    return {
      kind: 'invalid_text',
      original: cell.w ? String(cell.w).trim() : String(cell.v),
    };
  }

  const rawStr = String(cell.v).trim();
  if (!rawStr || rawStr === '-' || rawStr === '—') {
    return { kind: 'empty' };
  }

  const token = normalizeDateToken(rawStr);
  if (token) {
    if (allowDateTokens) {
      return { kind: 'token', token };
    }
    return { kind: 'invalid_text', original: rawStr };
  }

  // ISO yyyy-mm-dd
  const isoMatch = rawStr.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10);
    const d = parseInt(isoMatch[3], 10);
    if (y < 2000 || y > 2100) {
      return { kind: 'out_of_range', original: rawStr };
    }
    if (isValidCalendarYmd(y, m, d)) {
      return { kind: 'date', iso: formatUtcYmd(y, m, d) };
    }
    return { kind: 'invalid_text', original: rawStr };
  }

  // Argentino d/m/yyyy o d-m-yyyy
  const slashMatch = rawStr.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (slashMatch) {
    const p1 = parseInt(slashMatch[1], 10);
    const p2 = parseInt(slashMatch[2], 10);
    const yRaw = parseInt(slashMatch[3], 10);
    const y = yRaw < 100 ? 2000 + yRaw : yRaw;

    const day = p2 > 12 && p1 <= 12 ? p2 : p1;
    const month = p2 > 12 && p1 <= 12 ? p1 : p2;

    if (y < 2000 || y > 2100) {
      return { kind: 'out_of_range', original: rawStr };
    }
    if (isValidCalendarYmd(y, month, day)) {
      return { kind: 'date', iso: formatUtcYmd(y, month, day) };
    }
    return { kind: 'invalid_text', original: rawStr };
  }

  return { kind: 'invalid_text', original: rawStr };
}

function cellToCleanIdText(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';

  if (typeof cell.v === 'number') {
    if (!Number.isFinite(cell.v)) return '';
    if (Math.abs(cell.v - Math.round(cell.v)) < 1e-6) {
      return Math.round(cell.v).toFixed(0);
    }
    return Math.trunc(cell.v).toFixed(0);
  }

  if (cell.v instanceof Date) {
    const { year, month, day } = extractUtcDatePartsFromSheetDate(cell.v);
    return `${pad2(day)}/${pad2(month)}/${year}`;
  }

  const s = String(cell.v).trim();
  if (!s) return '';
  if (/^\d+\.0+$/.test(s)) {
    return s.replace(/\.0+$/, '');
  }
  return s;
}

function cellToPlainText(cell: XLSX.CellObject | undefined): string {
  if (!cell || cell.v === undefined || cell.v === null) return '';
  if (typeof cell.v === 'number') {
    if (!Number.isFinite(cell.v)) return '';
    return Number.isInteger(cell.v) ? String(cell.v) : String(cell.v);
  }
  if (cell.v instanceof Date) {
    const { year, month, day } = extractUtcDatePartsFromSheetDate(cell.v);
    return formatUtcYmd(year, month, day);
  }
  return String(cell.v).trim();
}

function normalizeWebHyperlinkUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^www\./i.test(trimmed)) return `https://${trimmed}`;
  return '';
}

/**
 * Extrae hipervínculos web reales (http/https/www) embebidos en una celda de Excel:
 * 1) Vínculo nativo de celda (`cell.l.Target` generado por SheetJS)
 * 2) Fórmula `=HYPERLINK("https://...", ...)` como respaldo
 * Ignora rutas locales (C:\..., file://...) o anclas internas (#...).
 */
function extractCellHyperlinkUrl(cell: XLSX.CellObject | undefined): string {
  if (!cell) return '';
  const target = cell.l && typeof cell.l.Target === 'string' ? cell.l.Target : '';
  const fromTarget = normalizeWebHyperlinkUrl(target);
  if (fromTarget) return fromTarget;

  if (typeof cell.f === 'string' && cell.f.trim()) {
    const match = cell.f.match(/^=?\s*(?:_xlfn\.)?HYPERLINK\s*\(\s*"([^"]+)"\s*(?:[,;)]|$)/i);
    if (match) {
      const fromFormula = normalizeWebHyperlinkUrl(match[1]);
      if (fromFormula) return fromFormula;
    }
  }
  return '';
}

function extractYearStringFromCell(cell: XLSX.CellObject | undefined): string {
  const txt = cellToCleanIdText(cell);
  if (!txt) return '';
  const m = txt.match(/^(20\d{2}|2100)$/);
  return m ? m[1] : '';
}

/**
 * Normaliza ENVIO al formato canónico "N° ENVIO AAAA" (ej. "1° ENVIO 2026").
 * Si no incluye año, toma el de la celda de año (ej. Col B en CERRO VANGUARDIA)
 * o, en su defecto, el año de FECHA_INGRESO.
 */
export function canonicalizeEnvioValue(
  rawEnvio: string,
  yearFromCol: string,
  fechaIngresoIso: string
): string {
  if (!rawEnvio) return '';
  let s = rawEnvio
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[ºª]/g, '°')
    .toUpperCase()
    .replace(/ENVÍO/g, 'ENVIO');

  if (!s || s === '-' || s === '—' || s === 'SIN ENVIO') {
    return '';
  }

  // Asegurar formato "N° ENVIO" (ej: "1°ENVIO" o "1 ° ENVIO" o "1 ENVIO" -> "1° ENVIO")
  s = s.replace(/(\d+)\s*°\s*/g, '$1° ');
  s = s.replace(/^(\d+)\s+(ENVIO\b)/, '$1° $2');
  s = s.replace(/\s+/g, ' ').trim();

  // Si aún no incluye año de 4 dígitos (2000–2100), tomarlo de yearFromCol o FECHA_INGRESO
  if (!/\b(20\d{2}|2100)\b/.test(s)) {
    const fallbackYear =
      yearFromCol ||
      (/^(20\d{2}|2100)-\d{2}-\d{2}$/.test(fechaIngresoIso) ? fechaIngresoIso.slice(0, 4) : '');
    if (fallbackYear) {
      s = `${s} ${fallbackYear}`;
    }
  }

  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Recalcula CONTROL_ENTREGA según regla de negocio:
 * - Ambos fechas reales: "CUMPLIDO" si FECHA_TT <= FECHA_COMPROMETIDA, si no "NO CUMPLIDO".
 * - Ambos token "BAJA": CONTROL_ENTREGA_PARA_BAJA ("CUMPLIDO").
 * - Cualquier otra combinación: "".
 */
export function calculateControlEntrega(
  fechaTT: string,
  fechaComprometida: string
): string {
  if (!fechaTT || !fechaComprometida) return '';

  const isoRe = /^\d{4}-\d{2}-\d{2}$/;
  if (isoRe.test(fechaTT) && isoRe.test(fechaComprometida)) {
    return fechaTT <= fechaComprometida ? 'CUMPLIDO' : 'NO CUMPLIDO';
  }

  if (fechaTT === 'BAJA' && fechaComprometida === 'BAJA') {
    return CONTROL_ENTREGA_PARA_BAJA;
  }

  return '';
}

function findMatchingSheetName(wb: XLSX.WorkBook, targetTabName: string): string | null {
  const normTarget = targetTabName.trim().toUpperCase().replace(/\s+/g, ' ');
  for (const name of wb.SheetNames) {
    if (name.trim().toUpperCase().replace(/\s+/g, ' ') === normTarget) {
      return name;
    }
  }
  return null;
}

function buildEnvioSummaries(rows: ParsedExcelRow[]): EnvioGroupSummary[] {
  const map = new Map<string, EnvioGroupSummary>();

  for (const row of rows) {
    const envVal = row.values.ENVIO.trim();
    const hasEnvio = envVal !== '';
    const displayEnvio = hasEnvio ? envVal : '(Sin envío)';
    const groupKey = `${row.cliente}|||${hasEnvio ? envVal : '__EMPTY__'}`;

    let entry = map.get(groupKey);
    if (!entry) {
      entry = {
        cliente: row.cliente,
        envio: displayEnvio,
        hasEnvio,
        count: 0,
        totalPrecio: 0,
        minFechaIngreso: '',
        maxFechaIngreso: '',
      };
      map.set(groupKey, entry);
    }

    entry.count++;
    if (row.precioHasValue && row.values.PRECIO > 0) {
      entry.totalPrecio = Math.round((entry.totalPrecio + row.values.PRECIO) * 100) / 100;
    }

    const fi = row.values.FECHA_INGRESO;
    if (/^\d{4}-\d{2}-\d{2}$/.test(fi)) {
      if (!entry.minFechaIngreso || fi < entry.minFechaIngreso) {
        entry.minFechaIngreso = fi;
      }
      if (!entry.maxFechaIngreso || fi > entry.maxFechaIngreso) {
        entry.maxFechaIngreso = fi;
      }
    }
  }

  const summaries = Array.from(map.values());
  summaries.sort((a, b) => {
    const cliCmp = a.cliente.localeCompare(b.cliente);
    if (cliCmp !== 0) return cliCmp;
    if (a.hasEnvio !== b.hasEnvio) return a.hasEnvio ? -1 : 1;
    return a.envio.localeCompare(b.envio, undefined, { numeric: true });
  });
  return summaries;
}

// ============================================================================
// PARSER PRINCIPAL DEL EXCEL (.xlsx)
// ============================================================================

export function parseExcelWorkbook(
  arrayBuffer: ArrayBuffer,
  fileName: string = 'Matriz de Neumáticos.xlsx'
): ParsedExcelWorkbook {
  const wb = XLSX.read(arrayBuffer, { type: 'array', cellDates: true });

  const processedTabs: ParsedTabSummary[] = [];
  const missingTabs: string[] = [];
  const matchedSheetNames = new Set<string>();
  const allRows: ParsedExcelRow[] = [];
  const allWarnings: ExcelRowWarning[] = [];
  let totalExcelRowsScanned = 0;

  for (const tabCfg of SHEET_CONFIG) {
    const actualSheetName = findMatchingSheetName(wb, tabCfg.tabName);
    if (!actualSheetName) {
      missingTabs.push(tabCfg.tabName);
      continue;
    }
    matchedSheetNames.add(actualSheetName);

    const ws = wb.Sheets[actualSheetName];
    if (!ws || !ws['!ref']) {
      processedTabs.push({
        tabName: actualSheetName,
        cliente: tabCfg.cliente,
        rowCount: 0,
        mappedFields: ['CLIENTE'],
        ignoredColumns: [],
      });
      continue;
    }

    // 0. Resolver celdas combinadas (!merges) en ENVIO y cualquier columna combinada (ej. año en Col B)
    expandWorksheetMerges(ws);

    const range = XLSX.utils.decode_range(ws['!ref']);
    const maxCol = range.e.c;
    const maxRow = range.e.r;

    // 1. Detectar columnas en fila 1 (índice 0) por igualdad exacta normalizada
    const colToField = new Map<number, ExcelMappedField>();
    const detectedHeaderFields = new Set<ExcelMappedField>();
    const mappedFieldSet = new Set<ExcelMappedField>(['CLIENTE', 'ESTADO', 'CONTROL_ENTREGA']);
    const ignoredColumns: IgnoredColumnInfo[] = [];
    let yearAuxColIdx = -1;

    for (let c = 0; c <= maxCol; c++) {
      const headerCell = ws[XLSX.utils.encode_cell({ r: 0, c })] as XLSX.CellObject | undefined;
      const rawHeader =
        headerCell && headerCell.v !== undefined && headerCell.v !== null
          ? String(headerCell.v).trim()
          : '';
      const normHeader = normalizeHeaderName(rawHeader);
      const colLetter = XLSX.utils.encode_col(c);

      // Columna A (índice 0) sin título = ENVIO en CERRO VANGUARDIA y VELADERO
      if (c === 0 && !normHeader && tabCfg.hasEnvioColA) {
        colToField.set(0, 'ENVIO');
        detectedHeaderFields.add('ENVIO');
        mappedFieldSet.add('ENVIO');
        continue;
      }

      const matchedField = matchHeaderSynonym(normHeader);
      if (matchedField) {
        if (!detectedHeaderFields.has(matchedField)) {
          colToField.set(c, matchedField);
          detectedHeaderFields.add(matchedField);
          mappedFieldSet.add(matchedField);
          const linkedField = FIELD_TO_LINK_FIELD[matchedField];
          if (linkedField) {
            mappedFieldSet.add(linkedField);
          }
        } else {
          ignoredColumns.push({
            sheetName: actualSheetName,
            columnLetter: colLetter,
            headerName: `${rawHeader} (duplicada)`,
          });
        }
        continue;
      }

      // Detectar columna auxiliar de Año (ej. Columna B sin título o con título AÑO / YEAR en CERRO VANGUARDIA)
      let isYearAuxCol = false;
      if (tabCfg.hasEnvioColA && yearAuxColIdx === -1 && c > 0) {
        if (normHeader === 'ANO' || normHeader === 'ANIO' || normHeader === 'YEAR') {
          isYearAuxCol = true;
        } else if (!normHeader) {
          let nonEmptyCount = 0;
          let allYears = true;
          for (let probeR = 1; probeR <= maxRow; probeR++) {
            const probeCell = ws[XLSX.utils.encode_cell({ r: probeR, c })] as XLSX.CellObject | undefined;
            const plainProbe = cellToPlainText(probeCell).trim();
            if (!plainProbe) continue;
            nonEmptyCount++;
            if (!extractYearStringFromCell(probeCell)) {
              allYears = false;
              break;
            }
          }
          if (nonEmptyCount > 0 && allYears) {
            isYearAuxCol = true;
          }
        }
      }

      if (isYearAuxCol) {
        yearAuxColIdx = c;
        ignoredColumns.push({
          sheetName: actualSheetName,
          columnLetter: colLetter,
          headerName: rawHeader ? `${rawHeader} (Año auxiliar para ENVIO)` : `Columna ${colLetter} (Año auxiliar para ENVIO)`,
        });
        continue;
      }

      // Verificar si la columna tiene título o algún dato en las filas siguientes para evitar ruido de columnas vacías
      let hasAnyValue = Boolean(rawHeader);
      if (!hasAnyValue) {
        for (let probeR = 1; probeR <= Math.min(maxRow, 50); probeR++) {
          const probeCell = ws[XLSX.utils.encode_cell({ r: probeR, c })] as XLSX.CellObject | undefined;
          if (probeCell && probeCell.v !== undefined && probeCell.v !== null && String(probeCell.v).trim() !== '') {
            hasAnyValue = true;
            break;
          }
        }
      }
      if (hasAnyValue) {
        ignoredColumns.push({
          sheetName: actualSheetName,
          columnLetter: colLetter,
          headerName: rawHeader || `Columna ${colLetter} (sin título)`,
        });
      }
    }

    let serieColIdx = -1;
    colToField.forEach((field, colIdx) => {
      if (field === 'SERIE') serieColIdx = colIdx;
    });

    let tabValidCount = 0;
    let prevValidEnvio = '';
    const closedEnviosInTab = new Set<string>();

    for (let r = 1; r <= maxRow; r++) {
      totalExcelRowsScanned++;
      const excelRow = r + 1;

      if (serieColIdx === -1) continue;
      const serieCell = ws[XLSX.utils.encode_cell({ r, c: serieColIdx })] as XLSX.CellObject | undefined;
      const rawSerie = cellToCleanIdText(serieCell) || cellToPlainText(serieCell);
      const serie = normalizeKeyPart(rawSerie);
      if (!serie) {
        // Regla 1: Fila válida solo si SERIE no está vacía
        continue;
      }

      const rowWarnings: ExcelRowWarning[] = [];
      const excludedDateFields: ExcelMappedField[] = [];
      const rowValues: ParsedExcelRow['values'] = {
        CLIENTE: tabCfg.cliente,
        ENVIO: '',
        FECHA_INGRESO: '',
        REMITO_INGRESO: '',
        MARCA: '',
        MEDIDA: '',
        SERIE: serie,
        TRABAJO_A_REALIZAR: '',
        N_COTIZACION: '',
        LINK_COTIZACION: '',
        FECHA_COMPROMETIDA: '',
        FECHA_TT: '',
        CONTROL_ENTREGA: '',
        SOLPED: '',
        REMITO_SALIDA: '',
        LINK_REMITO: '',
        FECHA_RETIRO: '',
        PRECIO: 0,
        OC: '',
        LINK_OC: '',
        FACTURA: '',
        LINK_FACTURA: '',
        FECHA_FACTURA: '',
        HESS: '',
        ESTADO: '',
      };

      let precioHasValue = false;
      let explicitEstado = '';

      colToField.forEach((field, colIdx) => {
        if (field === 'ENVIO' || field === 'SERIE') return;
        const cell = ws[XLSX.utils.encode_cell({ r, c: colIdx })] as XLSX.CellObject | undefined;

        if (DATE_FIELDS_CHECK.includes(field)) {
          const allowTokens = SPECIAL_TOKEN_DATE_FIELDS.includes(field);
          const parsed = parseExcelDateCell(cell, allowTokens);

          if (parsed.kind === 'date') {
            (rowValues as any)[field] = parsed.iso;
          } else if (parsed.kind === 'token') {
            (rowValues as any)[field] = parsed.token;
          } else if (parsed.kind === 'invalid_text') {
            excludedDateFields.push(field);
            rowWarnings.push({
              id: `${actualSheetName}-${excelRow}-${field}-invalid`,
              sheetName: actualSheetName,
              excelRow,
              serie,
              cliente: tabCfg.cliente,
              field,
              code: 'invalid_date_text',
              severity: 'warning',
              originalValue: parsed.original,
              message: `Texto no válido en columna de fecha ${FIELD_LABELS[field]}: "${parsed.original}" (campo omitido)`,
            });
          } else if (parsed.kind === 'out_of_range') {
            excludedDateFields.push(field);
            rowWarnings.push({
              id: `${actualSheetName}-${excelRow}-${field}-range`,
              sheetName: actualSheetName,
              excelRow,
              serie,
              cliente: tabCfg.cliente,
              field,
              code: 'date_out_of_range',
              severity: 'warning',
              originalValue: parsed.original,
              message: `Fecha fuera de rango (2000–2100) en ${FIELD_LABELS[field]}: "${parsed.original}" (campo omitido)`,
            });
          }
          return;
        }

        if (field === 'PRECIO') {
          if (cell && cell.v !== undefined && cell.v !== null && String(cell.v).trim() !== '') {
            const rawStr = String(cell.v).trim();
            const isPlaceholder =
              rawStr === '-' ||
              rawStr.toUpperCase() === 'BAJA' ||
              rawStr.toUpperCase() === 'ATENCION COMERCIAL';
            if (!isPlaceholder) {
              const num = typeof cell.v === 'number' ? cell.v : parsePrice(rawStr);
              if (typeof num === 'number' && Number.isFinite(num) && (num > 0 || /^[\d.,$\s]+$/.test(rawStr))) {
                rowValues.PRECIO = Math.round(num * 100) / 100;
                precioHasValue = rowValues.PRECIO > 0;
              }
            }
          }
          return;
        }

        if (field === 'ESTADO') {
          explicitEstado = cellToPlainText(cell).trim().toUpperCase().replace(/\s+/g, ' ');
          return;
        }

        if (field === 'REMITO_INGRESO') {
          rowValues.REMITO_INGRESO = normalizeRemitoValue(cellToCleanIdText(cell));
          return;
        }

        if (TEXT_ID_FIELDS.has(field)) {
          (rowValues as any)[field] = cellToCleanIdText(cell);
        } else {
          const plain = cellToPlainText(cell).trim();
          if (field === 'MARCA') {
            rowValues.MARCA = plain.toUpperCase();
          } else {
            (rowValues as any)[field] = plain;
          }
        }

        const linkedField = FIELD_TO_LINK_FIELD[field];
        if (linkedField) {
          const linkUrl = extractCellHyperlinkUrl(cell);
          if (linkUrl) {
            rowValues[linkedField] = linkUrl;
          }
        }
      });

      // Resolver ENVIO (solo en pestañas con Columna A: CERRO VANGUARDIA y VELADERO)
      if (tabCfg.hasEnvioColA) {
        const colACell = ws[XLSX.utils.encode_cell({ r, c: 0 })] as XLSX.CellObject | undefined;
        const rawEnvio = cellToPlainText(colACell).trim();
        const yearCell =
          yearAuxColIdx !== -1
            ? (ws[XLSX.utils.encode_cell({ r, c: yearAuxColIdx })] as XLSX.CellObject | undefined)
            : undefined;
        const yearFromCol = extractYearStringFromCell(yearCell);

        rowValues.ENVIO = canonicalizeEnvioValue(rawEnvio, yearFromCol, rowValues.FECHA_INGRESO);

        if (!rowValues.ENVIO) {
          rowWarnings.push({
            id: `${actualSheetName}-${excelRow}-missing-envio`,
            sheetName: actualSheetName,
            excelRow,
            serie,
            cliente: tabCfg.cliente,
            field: 'ENVIO',
            code: 'missing_envio',
            severity: 'warning',
            message: 'Fila sin envío asignado en Columna A (importable igualmente)',
          });
          if (prevValidEnvio) {
            closedEnviosInTab.add(prevValidEnvio);
          }
          prevValidEnvio = '';
        } else {
          if (prevValidEnvio !== rowValues.ENVIO) {
            if (prevValidEnvio) {
              closedEnviosInTab.add(prevValidEnvio);
            }
            if (closedEnviosInTab.has(rowValues.ENVIO)) {
              rowWarnings.push({
                id: `${actualSheetName}-${excelRow}-non-contig-envio`,
                sheetName: actualSheetName,
                excelRow,
                serie,
                cliente: tabCfg.cliente,
                field: 'ENVIO',
                code: 'non_contiguous_envio',
                severity: 'warning',
                originalValue: rowValues.ENVIO,
                message: `El envío "${rowValues.ENVIO}" aparece en bloques no contiguos dentro de "${actualSheetName}"`,
              });
            }
            prevValidEnvio = rowValues.ENVIO;
          }
        }
      } else {
        // NEUM. PIOLI no tiene columna de envío: dejar vacío sin advertencias
        rowValues.ENVIO = '';
      }

      // CONTROL_ENTREGA recalculado en parser
      rowValues.CONTROL_ENTREGA = calculateControlEntrega(
        rowValues.FECHA_TT,
        rowValues.FECHA_COMPROMETIDA
      );

      // ESTADO explícito vs inferido vs por defecto
      let estadoMeta: EstadoMeta;
      if (explicitEstado) {
        rowValues.ESTADO = explicitEstado;
        estadoMeta = { source: 'excel' };
        if (!(ESTADO_ACEPTADOS as readonly string[]).includes(explicitEstado)) {
          rowWarnings.push({
            id: `${actualSheetName}-${excelRow}-estado`,
            sheetName: actualSheetName,
            excelRow,
            serie,
            cliente: tabCfg.cliente,
            field: 'ESTADO',
            code: 'invalid_estado',
            severity: 'warning',
            originalValue: explicitEstado,
            message: `Valor de ESTADO no reconocido: "${explicitEstado}" (aceptados: ${ESTADO_ACEPTADOS.join(', ')})`,
          });
        }
      } else {
        const hasBajaTokenInDates = SPECIAL_TOKEN_DATE_FIELDS.some(
          (df) => (rowValues as any)[df] === 'BAJA'
        );
        if (hasBajaTokenInDates) {
          rowValues.ESTADO = 'BAJA';
          estadoMeta = {
            source: 'inferred',
            reason: 'Valor inferido: columna de fecha contiene "BAJA"',
          };
        } else {
          rowValues.ESTADO = DEFAULT_ESTADO_WHEN_EMPTY;
          estadoMeta = {
            source: 'default',
            reason: `Valor por defecto (${DEFAULT_ESTADO_WHEN_EMPTY}) al venir vacío`,
          };
        }
      }

      // Nueva Clave Única:
      // 1) CLIENTE + SERIE + REMITO_INGRESO
      // 2) Fallback solo si REMITO_INGRESO está vacío: CLIENTE + SERIE + FECHA_INGRESO
      let syncable = true;
      let keyMode: ParsedExcelRow['keyMode'] = 'missing';
      let compositeKey = '';
      const normCli = normalizeKeyPart(tabCfg.cliente);

      if (rowValues.REMITO_INGRESO) {
        keyMode = 'remito';
        compositeKey = `R|${normCli}|${serie}|${rowValues.REMITO_INGRESO}`;
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(rowValues.FECHA_INGRESO)) {
        keyMode = 'fecha';
        compositeKey = `F|${normCli}|${serie}|${rowValues.FECHA_INGRESO}`;
      } else {
        syncable = false;
        rowWarnings.push({
          id: `${actualSheetName}-${excelRow}-missing-key`,
          sheetName: actualSheetName,
          excelRow,
          serie,
          cliente: tabCfg.cliente,
          field: 'REMITO_INGRESO',
          code: 'missing_key',
          severity: 'blocking',
          message:
            'Falta REMITO DE INGRESO y FECHA DE INGRESO válida para formar la clave única. Fila excluida de la sincronización.',
        });
      }

      allWarnings.push(...rowWarnings);
      allRows.push({
        rowId: `${actualSheetName}::${excelRow}`,
        sheetName: actualSheetName,
        excelRow,
        cliente: tabCfg.cliente,
        keyMode,
        compositeKey,
        syncable,
        isDuplicateInExcel: false,
        mappedFields: Array.from(mappedFieldSet),
        excludedDateFields,
        precioHasValue,
        estadoMeta,
        warnings: rowWarnings,
        values: rowValues,
      });
      tabValidCount++;
    }

    processedTabs.push({
      tabName: actualSheetName,
      cliente: tabCfg.cliente,
      rowCount: tabValidCount,
      mappedFields: Array.from(mappedFieldSet),
      ignoredColumns,
    });
  }

  // Detectar claves duplicadas dentro del mismo Excel con la nueva clave
  const seenKeys = new Map<string, ParsedExcelRow>();
  for (const row of allRows) {
    if (!row.compositeKey) continue;
    const first = seenKeys.get(row.compositeKey);
    if (first) {
      row.isDuplicateInExcel = true;
      row.syncable = false;
      const dupWarning: ExcelRowWarning = {
        id: `${row.rowId}-dup`,
        sheetName: row.sheetName,
        excelRow: row.excelRow,
        serie: row.values.SERIE,
        cliente: row.cliente,
        code: 'duplicate_key',
        severity: 'blocking',
        message: `Clave duplicada en el Excel (${
          row.keyMode === 'remito' ? `Remito ${row.values.REMITO_INGRESO}` : `Fecha ${row.values.FECHA_INGRESO}`
        }, igual a fila ${first.excelRow} de "${first.sheetName}"). Esta fila no se enviará.`,
      };
      row.warnings.push(dupWarning);
      allWarnings.push(dupWarning);
    } else {
      seenKeys.set(row.compositeKey, row);
    }
  }

  const ignoredTabs = wb.SheetNames.filter((name) => !matchedSheetNames.has(name));
  const envioSummaries = buildEnvioSummaries(allRows);

  return {
    fileName,
    processedTabs,
    ignoredTabs,
    missingTabs,
    rows: allRows,
    warnings: allWarnings,
    envioSummaries,
    totalExcelRowsScanned,
  };
}

// ============================================================================
// PARTE 2: MOTOR DE DIFF CONTRA BD_PLANTA
// ============================================================================

export function toCanonicalDateOrToken(val: unknown): string {
  const token = normalizeDateToken(val);
  if (token) return token;
  const parsed = parseFechaSegura(val);
  if (parsed.tipo === 'fecha') {
    const d = parsed.date;
    return formatUtcYmd(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }
  return '';
}

function formatDiffDisplayValue(field: ExcelMappedField, canonValue: string | number): string {
  if (canonValue === '' || canonValue === null || canonValue === undefined) {
    return '(vacío)';
  }
  if (field === 'PRECIO') {
    const num = typeof canonValue === 'number' ? canonValue : Number(canonValue);
    return isNaN(num) || num === 0 ? '(vacío)' : formatCurrency(num);
  }
  const str = String(canonValue);
  if (DATE_FIELDS_CHECK.includes(field)) {
    const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (isoMatch) {
      return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
    }
    return str;
  }
  return str;
}

function getExistingFieldCanonical(
  record: OtrRecord,
  field: ExcelMappedField
): { canon: string; numVal?: number; display: string } {
  switch (field) {
    case 'CLIENTE':
      return {
        canon: normalizeKeyPart(record.cliente),
        display: (record.cliente || '').trim() || '(vacío)',
      };
    case 'ENVIO': {
      const s = (record.envio || '').trim();
      return { canon: s.replace(/\s+/g, ' '), display: s || '(vacío)' };
    }
    case 'FECHA_INGRESO': {
      const c = toCanonicalDateOrToken(record.fechaIngreso);
      return { canon: c, display: formatDiffDisplayValue(field, c) };
    }
    case 'REMITO_INGRESO': {
      const norm = normalizeRemitoValue(record.remitoIngreso);
      return { canon: norm, display: norm || '(vacío)' };
    }
    case 'MARCA': {
      const s = (record.marca || '').trim().toUpperCase().replace(/\s+/g, ' ');
      return { canon: s, display: s || '(vacío)' };
    }
    case 'MEDIDA': {
      const s = (record.medida || '').trim().replace(/\s+/g, ' ');
      return { canon: s, display: s || '(vacío)' };
    }
    case 'SERIE': {
      const s = normalizeKeyPart(record.serie);
      return { canon: s, display: s || '(vacío)' };
    }
    case 'TRABAJO_A_REALIZAR': {
      const s = (record.trabajoRealizar || '').trim().replace(/\s+/g, ' ');
      return { canon: s, display: s || '(vacío)' };
    }
    case 'N_COTIZACION': {
      const s = (record.nCotizacion || '').trim().replace(/\s+/g, ' ');
      return { canon: s, display: s || '(vacío)' };
    }
    case 'LINK_COTIZACION': {
      const raw = (record.linkCotizacion || '').trim();
      const norm = normalizeWebHyperlinkUrl(raw) || raw;
      return { canon: norm, display: norm || '(vacío)' };
    }
    case 'FECHA_COMPROMETIDA': {
      const c = toCanonicalDateOrToken(record.fechaComprometida);
      return { canon: c, display: formatDiffDisplayValue(field, c) };
    }
    case 'FECHA_TT': {
      const c = toCanonicalDateOrToken(record.fechaTT);
      return { canon: c, display: formatDiffDisplayValue(field, c) };
    }
    case 'CONTROL_ENTREGA': {
      const s = (record.controlEntrega || '').trim().toUpperCase().replace(/\s+/g, ' ');
      return { canon: s, display: s || '(vacío)' };
    }
    case 'SOLPED': {
      const s = normalizeNumericIdForDiff(record.solped);
      return { canon: s, display: s || '(vacío)' };
    }
    case 'REMITO_SALIDA': {
      const s = normalizeNumericIdForDiff(record.remitoSalida);
      return { canon: s, display: s || '(vacío)' };
    }
    case 'LINK_REMITO': {
      const raw = (record.linkRemito || '').trim();
      const norm = normalizeWebHyperlinkUrl(raw) || raw;
      return { canon: norm, display: norm || '(vacío)' };
    }
    case 'FECHA_RETIRO': {
      const c = toCanonicalDateOrToken(record.fechaRetiro);
      return { canon: c, display: formatDiffDisplayValue(field, c) };
    }
    case 'PRECIO': {
      const num = Math.round((Number(record.precio) || 0) * 100) / 100;
      const hasVal = num > 0;
      return {
        canon: hasVal ? num.toFixed(2) : '',
        numVal: num,
        display: hasVal ? formatCurrency(num) : '(vacío)',
      };
    }
    case 'OC': {
      const s = normalizeNumericIdForDiff(record.oc);
      return { canon: s, display: s || '(vacío)' };
    }
    case 'LINK_OC': {
      const raw = (record.linkOc || '').trim();
      const norm = normalizeWebHyperlinkUrl(raw) || raw;
      return { canon: norm, display: norm || '(vacío)' };
    }
    case 'FACTURA': {
      const s = normalizeNumericIdForDiff(record.factura);
      return { canon: s, display: s || '(vacío)' };
    }
    case 'LINK_FACTURA': {
      const raw = (record.linkFactura || '').trim();
      const norm = normalizeWebHyperlinkUrl(raw) || raw;
      return { canon: norm, display: norm || '(vacío)' };
    }
    case 'FECHA_FACTURA': {
      const c = toCanonicalDateOrToken(record.fechaFactura);
      return { canon: c, display: formatDiffDisplayValue(field, c) };
    }
    case 'HESS': {
      const s = normalizeNumericIdForDiff(record.hess);
      return { canon: s, display: s || '(vacío)' };
    }
    case 'ESTADO': {
      const raw = record.estadoRaw !== undefined ? record.estadoRaw : record.estado || '';
      const s = raw.trim().toUpperCase().replace(/\s+/g, ' ');
      return { canon: s, display: s || '(vacío)' };
    }
  }
}

function extractRowNumberHint(id?: string): number | null {
  if (!id) return null;
  const m = id.match(/^row-(\d+)$/i);
  if (m) return parseInt(m[1], 10);
  const asMatch = id.match(/^otr-as-(\d+)-/i);
  if (asMatch) return parseInt(asMatch[1], 10) + 2;
  return null;
}

export function buildCreateBatchData(row: ParsedExcelRow): Record<string, string | number> {
  const data: Record<string, string | number> = {};
  for (const field of row.mappedFields) {
    if ((BD_ONLY_PROTECTED_FIELDS as readonly string[]).includes(field)) continue;
    if (row.excludedDateFields.includes(field)) continue;

    if (field === 'PRECIO') {
      data.PRECIO = row.precioHasValue ? row.values.PRECIO : '';
    } else {
      data[field] = row.values[field] ?? '';
    }
  }
  return data;
}

function pushRecordIndex(map: Map<string, OtrRecord[]>, key: string, rec: OtrRecord): void {
  const arr = map.get(key);
  if (arr) {
    arr.push(rec);
  } else {
    map.set(key, [rec]);
  }
}

export function computeExcelDiff(
  parsedWorkbook: ParsedExcelWorkbook,
  existingRecords: OtrRecord[],
  allowEmptyOverwrite: boolean = false
): ExcelDiffResult {
  // Índices en memoria sobre BD_PLANTA:
  // 1) CLIENTE|SERIE|REMITO_INGRESO (para filas con remito)
  // 2) CLIENTE|SERIE|FECHA_INGRESO (solo filas BD con remito vacío, fallback cuando Excel sí trae remito)
  // 3) CLIENTE|SERIE|FECHA_INGRESO (todas las filas BD, fallback cuando Excel trae remito vacío)
  const remitoMap = new Map<string, OtrRecord[]>();
  const fallbackEmptyRemitoMap = new Map<string, OtrRecord[]>();
  const fallbackAnyDateMap = new Map<string, OtrRecord[]>();

  for (const rec of existingRecords) {
    const cli = normalizeKeyPart(rec.cliente);
    const ser = normalizeKeyPart(rec.serie);
    if (!cli || !ser) continue;

    const remNorm = normalizeRemitoValue(rec.remitoIngreso);
    const fiIso = toCanonicalDateOrToken(rec.fechaIngreso);
    const hasValidFi = /^\d{4}-\d{2}-\d{2}$/.test(fiIso);

    if (remNorm) {
      pushRecordIndex(remitoMap, `${cli}|${ser}|${remNorm}`, rec);
    } else if (hasValidFi) {
      pushRecordIndex(fallbackEmptyRemitoMap, `${cli}|${ser}|${fiIso}`, rec);
    }

    if (hasValidFi) {
      pushRecordIndex(fallbackAnyDateMap, `${cli}|${ser}|${fiIso}`, rec);
    }
  }

  const creates: DiffCreateEntry[] = [];
  const updates: DiffUpdateEntry[] = [];
  const unchanged: DiffUnchangedEntry[] = [];
  const ambiguous: DiffAmbiguousEntry[] = [];
  const skipped: DiffSkippedEntry[] = [];
  const batchItems: ImportBatchItem[] = [];

  // Primera pasada: resolver match en BD_PLANTA y detectar ambigüedades (incluyendo colisiones 2->1)
  interface ResolvedRow {
    excelRow: ParsedExcelRow;
    existing: OtrRecord | null;
  }
  const tentativelyResolved: ResolvedRow[] = [];
  const bdMatchCount = new Map<OtrRecord, ParsedExcelRow[]>();

  for (const excelRow of parsedWorkbook.rows) {
    if (!excelRow.syncable || !excelRow.compositeKey) {
      skipped.push({
        excelRow,
        reason: excelRow.isDuplicateInExcel
          ? 'Fila duplicada en el mismo Excel'
          : 'Falta REMITO DE INGRESO y FECHA DE INGRESO válida para la clave única',
      });
      continue;
    }

    const cli = normalizeKeyPart(excelRow.values.CLIENTE);
    const ser = normalizeKeyPart(excelRow.values.SERIE);
    const remNorm = normalizeRemitoValue(excelRow.values.REMITO_INGRESO);
    const fiIso = /^\d{4}-\d{2}-\d{2}$/.test(excelRow.values.FECHA_INGRESO)
      ? excelRow.values.FECHA_INGRESO
      : '';

    let matchedRecord: OtrRecord | null = null;
    let ambigReason = '';
    let ambigCandidates: OtrRecord[] = [];

    if (remNorm) {
      const remMatches = remitoMap.get(`${cli}|${ser}|${remNorm}`) || [];
      if (remMatches.length > 1) {
        ambigCandidates = remMatches;
        ambigReason = `Múltiples filas (${remMatches.length}) en BD_PLANTA coinciden con (${cli}, ${ser}, Remito ${remNorm}).`;
      } else if (remMatches.length === 1) {
        matchedRecord = remMatches[0];
      } else if (fiIso) {
        // Fallback: fila en BD_PLANTA sin remito pero misma fecha de ingreso
        const fbMatches = fallbackEmptyRemitoMap.get(`${cli}|${ser}|${fiIso}`) || [];
        if (fbMatches.length > 1) {
          ambigCandidates = fbMatches;
          ambigReason = `Remito "${remNorm}" no figura en BD_PLANTA y hay ${fbMatches.length} filas sin remito para (${cli}, ${ser}, ${fiIso}).`;
        } else if (fbMatches.length === 1) {
          matchedRecord = fbMatches[0];
        } else {
          // Seguridad anti-duplicados: si ya existe en BD_PLANTA la misma (CLIENTE, SERIE, FECHA_INGRESO) con OTRO remito, marcar como AMBIGUO en lugar de duplicar como NUEVO
          const dateConflictMatches = fallbackAnyDateMap.get(`${cli}|${ser}|${fiIso}`) || [];
          if (dateConflictMatches.length > 0) {
            const bdRemitos = dateConflictMatches
              .map((r) => normalizeRemitoValue(r.remitoIngreso) || '(vacío)')
              .join(', ');
            ambigCandidates = dateConflictMatches;
            ambigReason = `Posible duplicado: ya existe en BD_PLANTA (${cli}, ${ser}, ${fiIso}) con otro Remito de Ingreso (${bdRemitos} vs Excel "${remNorm}").`;
          }
        }
      }
    } else if (fiIso) {
      const dateMatches = fallbackAnyDateMap.get(`${cli}|${ser}|${fiIso}`) || [];
      if (dateMatches.length > 1) {
        ambigCandidates = dateMatches;
        ambigReason = `Remito vacío en Excel y hay ${dateMatches.length} filas en BD_PLANTA para (${cli}, ${ser}, ${fiIso}).`;
      } else if (dateMatches.length === 1) {
        matchedRecord = dateMatches[0];
      }
    }

    if (ambigReason) {
      ambiguous.push({
        excelRow,
        candidateRecords: ambigCandidates,
        reason: ambigReason,
      });
      continue;
    }

    if (matchedRecord) {
      const arr = bdMatchCount.get(matchedRecord);
      if (arr) {
        arr.push(excelRow);
      } else {
        bdMatchCount.set(matchedRecord, [excelRow]);
      }
    }

    tentativelyResolved.push({ excelRow, existing: matchedRecord });
  }

  // Segunda pasada: construir creates / updates / unchanged (excluyendo colisiones M->1 hacia BD_PLANTA)
  for (const item of tentativelyResolved) {
    const { excelRow, existing } = item;

    if (existing) {
      const collidingRows = bdMatchCount.get(existing) || [];
      if (collidingRows.length > 1) {
        const otherRows = collidingRows
          .filter((r) => r !== excelRow)
          .map((r) => `fila ${r.excelRow}`)
          .join(', ');
        ambiguous.push({
          excelRow,
          candidateRecords: [existing],
          reason: `Colisión: este registro de BD_PLANTA también coincide con otra(s) fila(s) del Excel (${otherRows}).`,
        });
        continue;
      }
    }

    const keyPayload = {
      cliente: excelRow.values.CLIENTE,
      serie: excelRow.values.SERIE,
      remitoIngreso: excelRow.values.REMITO_INGRESO,
      fechaIngreso: excelRow.values.FECHA_INGRESO,
    };

    if (!existing) {
      const data = buildCreateBatchData(excelRow);
      const batchItem: ImportBatchItem = {
        op: 'create',
        key: keyPayload,
        data,
      };
      creates.push({ excelRow, batchItem });
      batchItems.push(batchItem);
      continue;
    }

    // Registro existente -> comparar campo a campo (FECHA_INGRESO y REMITO_INGRESO SÍ son actualizables)
    const fieldDiffs: FieldDiff[] = [];
    const updateData: Record<string, string | number> = {};

    for (const field of excelRow.mappedFields) {
      if ((BD_ONLY_PROTECTED_FIELDS as readonly string[]).includes(field)) continue;
      if (excelRow.excludedDateFields.includes(field)) continue;
      if (field === 'CLIENTE' || field === 'SERIE') continue;

      const existingVal = getExistingFieldCanonical(existing, field);

      if (field === 'PRECIO') {
        const excelNum = excelRow.precioHasValue
          ? Math.round(excelRow.values.PRECIO * 100) / 100
          : 0;
        const excelHasVal = excelRow.precioHasValue && excelNum > 0;
        const excelCanon = excelHasVal ? excelNum.toFixed(2) : '';

        if (!excelRow.precioHasValue) {
          if (!allowEmptyOverwrite) continue;
          if (existingVal.canon !== '') {
            fieldDiffs.push({
              field,
              label: FIELD_LABELS[field],
              before: existingVal.display,
              after: '(vacío)',
            });
            updateData.PRECIO = '';
          }
        } else if (existingVal.canon !== excelCanon) {
          fieldDiffs.push({
            field,
            label: FIELD_LABELS[field],
            before: existingVal.display,
            after: formatDiffDisplayValue('PRECIO', excelNum),
          });
          updateData.PRECIO = excelNum;
        }
        continue;
      }

      const isLinkField = LINK_FIELDS_SET.has(field);
      const rawExcelVal = isLinkField
        ? String(excelRow.values[field] ?? '').trim()
        : String(excelRow.values[field] ?? '').trim().replace(/\s+/g, ' ');
      const excelCanon = isLinkField
        ? normalizeWebHyperlinkUrl(rawExcelVal) || rawExcelVal
        : field === 'MARCA' || field === 'ESTADO' || field === 'CONTROL_ENTREGA'
        ? rawExcelVal.toUpperCase()
        : field === 'REMITO_INGRESO'
        ? normalizeRemitoValue(rawExcelVal)
        : field === 'SOLPED' ||
          field === 'REMITO_SALIDA' ||
          field === 'OC' ||
          field === 'FACTURA' ||
          field === 'HESS'
        ? normalizeNumericIdForDiff(rawExcelVal)
        : rawExcelVal;

      if (excelCanon === '') {
        if (!allowEmptyOverwrite) continue;
        if (existingVal.canon !== '') {
          fieldDiffs.push({
            field,
            label: FIELD_LABELS[field],
            before: existingVal.display,
            after: '(vacío)',
            isDateOrToken: DATE_FIELDS_CHECK.includes(field),
            isLink: isLinkField,
          });
          updateData[field] = '';
        }
        continue;
      }

      if (existingVal.canon !== excelCanon) {
        fieldDiffs.push({
          field,
          label: FIELD_LABELS[field],
          before: existingVal.display,
          after: formatDiffDisplayValue(field, excelCanon),
          isDateOrToken: DATE_FIELDS_CHECK.includes(field),
          isLink: isLinkField,
        });
        updateData[field] = excelCanon;
      }
    }

    if (fieldDiffs.length > 0) {
      const batchItem: ImportBatchItem = {
        op: 'update',
        key: keyPayload,
        rowNumber: extractRowNumberHint(existing.id),
        data: updateData,
      };
      updates.push({
        excelRow,
        existingRecord: existing,
        fieldDiffs,
        batchItem,
      });
      batchItems.push(batchItem);
    } else {
      unchanged.push({ excelRow, existingRecord: existing });
    }
  }

  return {
    creates,
    updates,
    unchanged,
    ambiguous,
    skipped,
    batchItems,
  };
}
