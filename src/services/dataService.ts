import * as XLSX from 'xlsx';
import { OtrRecord, OperationsKPIs, ManagementKPIs, FilterState } from '../types';
import { RAW_CSV_DATA } from '../data/rawCsvData';

export const DEFAULT_APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbzttyY3RlmjL_cQIqT66grj6g-I1wu7giK8VYoOg23kh4xy_DcIEVajLBip8wnbpaHH/exec';

export const DEFAULT_SPREADSHEET_URL =
  'https://docs.google.com/spreadsheets/d/1q_7uygfvQJW72jk2FLpOedNbo0KBnHpNn8-2B8PNCok/edit?usp=sharing';

// Fuente única de datos: Excel SharePoint -> App (deshabilita altas/ediciones/bajas manuales en la UI)
export const MANUAL_EDIT_ENABLED = false;

// Parse monetary values like "$ 6.629,42", "$ 2,250.00", " $ 10.549,00 ", "$ 472.00", or "-"
export function parsePrice(val: string | number | undefined | null): number {
  if (val === undefined || val === null) return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  const str = String(val).trim();
  if (!str || str === '-' || str.toLowerCase() === 'baja' || str.toLowerCase() === 'atencion comercial') {
    return 0;
  }
  
  // Clean currency symbols, spaces, non-numeric except . and , and -
  let clean = str.replace(/[^0-9.,-]/g, '');
  if (!clean) return 0;
  
  const hasDot = clean.includes('.');
  const hasComma = clean.includes(',');
  
  if (hasDot && hasComma) {
    if (clean.lastIndexOf(',') > clean.lastIndexOf('.')) {
      // Argentine/EU format: 6.629,42 -> 6629.42
      clean = clean.replace(/\./g, '').replace(',', '.');
    } else {
      // US format: 6,629.42 -> 6629.42
      clean = clean.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = clean.split(',');
    if (parts[parts.length - 1].length <= 2) {
      // Decimal comma: 6629,42 -> 6629.42
      clean = parts[0] + '.' + parts[1];
    } else {
      // Thousands comma: 6,629 -> 6629
      clean = clean.replace(/,/g, '');
    }
  } else if (hasDot) {
    const parts = clean.split('.');
    if (parts.length > 2) {
      clean = clean.replace(/\./g, '');
    } else if (parts[parts.length - 1].length === 3 && parts[0].length <= 3) {
      // E.g. "6.629" -> 6629
      clean = clean.replace(/\./g, '');
    }
  }
  
  const num = parseFloat(clean);
  return isNaN(num) ? 0 : num;
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export const DATE_TEXT_TOKENS = ['BAJA', 'SINFECHA', 'ATEN.'] as const;

export type ParsedFechaSegura =
  | { tipo: 'fecha'; date: Date }
  | { tipo: 'token'; texto: string }
  | { tipo: 'vacio' };

/**
 * Normaliza un posible token textual en columna de fecha (trim + mayúsculas + espacios colapsados).
 * Devuelve el token si pertenece a DATE_TEXT_TOKENS, o null en caso contrario.
 */
export function normalizeDateToken(valor: unknown): string | null {
  if (valor === null || valor === undefined) return null;
  const normalized = String(valor).trim().toUpperCase().replace(/\s+/g, ' ');
  if (!normalized) return null;
  return (DATE_TEXT_TOKENS as readonly string[]).includes(normalized) ? normalized : null;
}

function buildValidLocalDate(year: number, month: number, day: number): Date | null {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 2000 ||
    year > 2100 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return null;
  }
  const d = new Date(year, month - 1, day);
  if (
    isNaN(d.getTime()) ||
    d.getFullYear() !== year ||
    d.getMonth() !== month - 1 ||
    d.getDate() !== day
  ) {
    return null;
  }
  return d;
}

/**
 * Utilidad única y segura para parsear fechas y tokens válidos en columnas de fecha.
 * Acepta "m/d/yyyy" (salida de doGet), "dd/mm/yyyy", ISO "yyyy-mm-dd", y objetos Date.
 * Nunca lanza excepciones ni devuelve Invalid Date.
 */
export function parseFechaSegura(valor: unknown): ParsedFechaSegura {
  try {
    if (valor === null || valor === undefined) {
      return { tipo: 'vacio' };
    }

    if (valor instanceof Date) {
      if (isNaN(valor.getTime())) return { tipo: 'vacio' };
      const valid = buildValidLocalDate(valor.getFullYear(), valor.getMonth() + 1, valor.getDate());
      return valid ? { tipo: 'fecha', date: valid } : { tipo: 'vacio' };
    }

    const clean = String(valor).trim();
    if (!clean || clean === '-' || clean === '—') {
      return { tipo: 'vacio' };
    }

    const token = normalizeDateToken(clean);
    if (token) {
      return { tipo: 'token', texto: token };
    }

    // 1. Formato ISO yyyy-mm-dd (con o sin sufijo horario)
    const isoMatch = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
    if (isoMatch) {
      const y = parseInt(isoMatch[1], 10);
      const m = parseInt(isoMatch[2], 10);
      const d = parseInt(isoMatch[3], 10);
      const valid = buildValidLocalDate(y, m, d);
      return valid ? { tipo: 'fecha', date: valid } : { tipo: 'vacio' };
    }

    // 2. Formato con barras: "m/d/yyyy" (doGet) o "dd/mm/yyyy" (AR normalizado)
    const slashMatch = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
    if (slashMatch) {
      const s1 = slashMatch[1];
      const s2 = slashMatch[2];
      const p1 = parseInt(s1, 10);
      const p2 = parseInt(s2, 10);
      const yRaw = parseInt(slashMatch[3], 10);
      const fullYear = yRaw < 100 ? 2000 + yRaw : yRaw;

      let day: number;
      let month: number;
      if (p1 > 12) {
        day = p1;
        month = p2;
      } else if (p2 > 12) {
        month = p1;
        day = p2;
      } else if (s1.length === 2 && s2.length === 2) {
        // Cero-relleno dd/mm/yyyy (formato interno ya normalizado)
        day = p1;
        month = p2;
      } else {
        // Sin cero-relleno m/d/yyyy (formato devuelto por doGet)
        month = p1;
        day = p2;
      }

      const valid = buildValidLocalDate(fullYear, month, day);
      return valid ? { tipo: 'fecha', date: valid } : { tipo: 'vacio' };
    }

    // 3. Formato dd-mm-yyyy con guiones
    const dashArMatch = clean.match(/^(\d{1,2})-(\d{1,2})-(\d{2,4})$/);
    if (dashArMatch) {
      const p1 = parseInt(dashArMatch[1], 10);
      const p2 = parseInt(dashArMatch[2], 10);
      const yRaw = parseInt(dashArMatch[3], 10);
      const fullYear = yRaw < 100 ? 2000 + yRaw : yRaw;
      const day = p2 > 12 ? p2 : p1;
      const month = p2 > 12 ? p1 : p2;
      const valid = buildValidLocalDate(fullYear, month, day);
      return valid ? { tipo: 'fecha', date: valid } : { tipo: 'vacio' };
    }

    return { tipo: 'vacio' };
  } catch {
    return { tipo: 'vacio' };
  }
}

/**
 * Compara dos valores de fecha para ordenamiento seguro.
 * Las fechas reales siempre se ordenan primero (desc o asc) y los tokens / vacíos quedan al final.
 */
export function compareDateValues(
  aVal: unknown,
  bVal: unknown,
  direction: 'asc' | 'desc' = 'desc'
): number {
  const pa = parseFechaSegura(aVal);
  const pb = parseFechaSegura(bVal);

  const hasA = pa.tipo === 'fecha';
  const hasB = pb.tipo === 'fecha';
  if (hasA && !hasB) return -1;
  if (!hasA && hasB) return 1;
  if (!hasA && !hasB) {
    if (pa.tipo === 'token' && pb.tipo === 'vacio') return -1;
    if (pa.tipo === 'vacio' && pb.tipo === 'token') return 1;
    return 0;
  }

  const diff =
    (pa as { tipo: 'fecha'; date: Date }).date.getTime() -
    (pb as { tipo: 'fecha'; date: Date }).date.getTime();
  return direction === 'desc' ? -diff : diff;
}

/**
 * Pruebas simples de auto-verificación para parseFechaSegura.
 */
export function runParseFechaSeguraTests(): {
  passed: number;
  failed: number;
  results: Array<{ label: string; ok: boolean; actual: string }>;
} {
  const cases: Array<{ label: string; input: unknown; check: (r: ParsedFechaSegura) => boolean }> = [
    {
      label: '"BAJA"',
      input: 'BAJA',
      check: (r) => r.tipo === 'token' && r.texto === 'BAJA',
    },
    {
      label: '"baja "',
      input: 'baja ',
      check: (r) => r.tipo === 'token' && r.texto === 'BAJA',
    },
    {
      label: '"SINFECHA"',
      input: 'SINFECHA',
      check: (r) => r.tipo === 'token' && r.texto === 'SINFECHA',
    },
    {
      label: '"ATEN."',
      input: 'ATEN.',
      check: (r) => r.tipo === 'token' && r.texto === 'ATEN.',
    },
    {
      label: '""',
      input: '',
      check: (r) => r.tipo === 'vacio',
    },
    {
      label: 'null',
      input: null,
      check: (r) => r.tipo === 'vacio',
    },
    {
      label: '"2/9/2026"',
      input: '2/9/2026',
      check: (r) =>
        r.tipo === 'fecha' &&
        r.date.getFullYear() === 2026 &&
        r.date.getMonth() === 1 &&
        r.date.getDate() === 9,
    },
    {
      label: '"2026-02-09"',
      input: '2026-02-09',
      check: (r) =>
        r.tipo === 'fecha' &&
        r.date.getFullYear() === 2026 &&
        r.date.getMonth() === 1 &&
        r.date.getDate() === 9,
    },
    {
      label: '"S3Y001582"',
      input: 'S3Y001582',
      check: (r) => r.tipo === 'vacio',
    },
  ];

  const results = cases.map((c) => {
    const out = parseFechaSegura(c.input);
    const ok = c.check(out);
    const actual =
      out.tipo === 'fecha'
        ? `fecha(${out.date.getFullYear()}-${String(out.date.getMonth() + 1).padStart(2, '0')}-${String(out.date.getDate()).padStart(2, '0')})`
        : out.tipo === 'token'
        ? `token(${out.texto})`
        : 'vacio';
    return { label: c.label, ok, actual };
  });

  const passed = results.filter((r) => r.ok).length;
  return { passed, failed: results.length - passed, results };
}

// Parse dates strictly via parseFechaSegura (returns Date | null, never Invalid Date)
export function parseDate(dateStr: string | Date | undefined | null): Date | null {
  const parsed = parseFechaSegura(dateStr);
  return parsed.tipo === 'fecha' ? parsed.date : null;
}

// Formateador Global Homogéneo de Fechas: DD/MM/AAAA, o token literal (BAJA, SINFECHA, ATEN.), o '-'
export function formatDateDisplay(dateVal: string | Date | undefined | null): string {
  const parsed = parseFechaSegura(dateVal);
  if (parsed.tipo === 'token') return parsed.texto;
  if (parsed.tipo === 'vacio') return '-';

  const d = parsed.date;
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
}

/**
 * Normaliza fechas provenientes de Google Apps Script (doGet devuelve M/D/YYYY)
 * o CSV legado al formato estándar argentino DD/MM/YYYY, preservando tokens como 'BAJA', 'SINFECHA', 'ATEN.'.
 */
export function normalizeIncomingUsDate(dateVal: string | undefined | null): string {
  if (!dateVal) return '';
  const clean = String(dateVal).trim();
  if (!clean || clean === '-' || clean === '—') return '';

  const token = normalizeDateToken(clean);
  if (token) return token;

  const slashMatch = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (slashMatch) {
    const s1 = slashMatch[1];
    const s2 = slashMatch[2];
    const p1 = parseInt(s1, 10);
    const p2 = parseInt(s2, 10);
    const yRaw = parseInt(slashMatch[3], 10);
    const fullYear = yRaw < 100 ? 2000 + yRaw : yRaw;

    // Si p1 > 12 o ambos vienen con cero a la izquierda (dd/mm/yyyy), conservar dd/mm; de lo contrario Apps Script envía M/D/YYYY
    let day = p2;
    let month = p1;
    if (p1 > 12) {
      day = p1;
      month = p2;
    } else if (p2 > 12) {
      month = p1;
      day = p2;
    } else if (s1.length === 2 && s2.length === 2) {
      day = p1;
      month = p2;
    }

    const valid = buildValidLocalDate(fullYear, month, day);
    if (valid) {
      return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${fullYear}`;
    }
    return clean;
  }

  const dashMatch = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (dashMatch) {
    const valid = buildValidLocalDate(
      parseInt(dashMatch[1], 10),
      parseInt(dashMatch[2], 10),
      parseInt(dashMatch[3], 10)
    );
    if (valid) {
      return `${dashMatch[3].padStart(2, '0')}/${dashMatch[2].padStart(2, '0')}/${dashMatch[1]}`;
    }
  }

  return clean;
}

export function differenceInDays(d1: Date | null, d2: Date | null): number | null {
  if (!d1 || !d2) return null;
  const msPerDay = 1000 * 60 * 60 * 24;
  const diffTime = d2.getTime() - d1.getTime();
  const days = Math.round(diffTime / msPerDay);
  return days;
}

// Parse CSV lines handling quoted fields with commas
function parseCsvLine(text: string): string[] {
  const result: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (inQuotes && text[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (c === ',' && !inQuotes) {
      result.push(cur.trim());
      cur = '';
    } else {
      cur += c;
    }
  }
  result.push(cur.trim());
  return result;
}

export function parseRawCsvToRecords(csvText: string): OtrRecord[] {
  const lines = csvText.split(/\r?\n/).filter(line => line.trim().length > 0);
  if (lines.length <= 1) return [];

  // Parse header
  const headers = parseCsvLine(lines[0]).map(h => h.trim().toUpperCase());

  // Reference date in case item is still in process (local time October 2026)
  const referenceDate = new Date(2026, 9, 19);

  const records: OtrRecord[] = [];

  for (let i = 1; i < lines.length; i++) {
    const row = parseCsvLine(lines[i]);
    if (row.length < 5) continue;

    const getValue = (colName: string): string => {
      const idx = headers.indexOf(colName);
      if (idx !== -1 && idx < row.length) {
        return row[idx].replace(/^"|"$/g, '').trim();
      }
      return '';
    };

    const cliente = getValue('CLIENTE') || 'CLIENTE NO DEFINIDO';
    const fechaIngreso = normalizeIncomingUsDate(getValue('FECHA_INGRESO') || getValue('FECHA INGRESO'));
    const remitoIngreso = getValue('REMITO_INGRESO') || getValue('REMITO INGRESO');
    const envioRaw = getValue('ENVIO') || getValue('LOTE_ENVIO') || getValue('REMITO_ENVIO') || '';
    const envio = envioRaw.trim();
    const marca = getValue('MARCA') || 'S/M';
    const medida = getValue('MEDIDA') || '';
    const serie = getValue('SERIE') || '';
    const solped = getValue('SOLPED') || '';
    const disenioRecauchaje = getValue('DISENIO_RECAUCHAJE') || getValue('DISEÑO RECAUCHAJE');
    const disenioNeumatico = getValue('DISENIO_NEUMATICO') || getValue('DISEÑO NEUMATICO');
    const tipo = getValue('TIPO') || '';
    const cantLote = getValue('CANT_LOTE') || getValue('CANT. LOTE');
    const nroInterno = getValue('NRO_INTERNO') || getValue('HOJA DE RUTA-NRO INTERNO') || '';
    const nCotizacion = getValue('N_COTIZACION') || getValue('N° COTIZACION') || '';
    const fit = normalizeIncomingUsDate(getValue('FIT') || getValue('F.I.T.') || getValue('FECHA_INICIO') || getValue('FECHA INICIO') || '');
    const trabajoRealizar = getValue('TRABAJO_A_REALIZAR') || getValue('TRABAJO A REALIZAR') || 'REPARACION';
    const estadoRaw = getValue('ESTADO') || '';
    
    // Normalise Estado
    let estado = estadoRaw.toUpperCase();
    if (estado.includes('ENTREG')) estado = 'ENTREGADO';
    else if (estado.includes('PLANTA')) estado = 'PLANTA';
    else if (estado.includes('BAJA')) estado = 'BAJA';
    else if (!estado) estado = 'ENTREGADO';

    const fechaComprometida = normalizeIncomingUsDate(getValue('FECHA_COMPROMETIDA') || getValue('FECHA COMPROMETIDA'));
    const fechaTT = normalizeIncomingUsDate(getValue('FECHA_TT') || getValue('FECHA TT'));
    const controlEntrega = getValue('CONTROL_ENTREGA') || getValue('CONTROL ENTREGA');
    const remitoSalida = getValue('REMITO_SALIDA') || getValue('REMITO SALIDA');
    const fechaRetiro = normalizeIncomingUsDate(getValue('FECHA_RETIRO') || getValue('FECHA RETIRO'));
    const rawPrecio = getValue('PRECIO');
    const oc = getValue('OC') || getValue('O. C.');
    const factura = getValue('FACTURA') || '';
    const fechaFactura = normalizeIncomingUsDate(getValue('FECHA_FACTURA') || getValue('FECHA FACTURA'));
    const hess = getValue('HESS') || '';

    // Document links
    const linkFactura = getValue('LINK_FACTURA') || getValue('LINK FACTURA') || getValue('LINK_FAC') || '';
    const linkOc = getValue('LINK_OC') || getValue('LINK OC') || getValue('LINK_ORDEN_COMPRA') || '';
    const linkCotizacion = getValue('LINK_COTIZACION') || getValue('LINK COTIZACION') || getValue('LINK_COT') || '';
    const linkRemito = getValue('LINK_REMITO') || getValue('LINK REMITO') || getValue('LINK_REMITO_SALIDA') || '';

    const precio = parsePrice(rawPrecio);

    // Calculate dates
    const dIngreso = parseDate(fechaIngreso);
    // Filtro estricto: Si FIT está vacío, EXCLUYE el registro del cálculo (no usar FECHA_INGRESO)
    const dFIT = parseDate(fit);
    const dTT = parseDate(fechaTT); // FTT (Fecha Término de Trabajo)
    const dComprometida = parseDate(fechaComprometida);
    const dRetiro = parseDate(fechaRetiro);

    // KPI "Días Promedio Proceso": FECHA_TT vs FIT
    // Filtro estricto: Si FIT está vacío o falta FECHA_TT, EXCLUYE el registro del cálculo (null)
    let diasProceso: number | null = null;
    if (dFIT && dTT) {
      const diff = differenceInDays(dFIT, dTT);
      if (diff !== null && diff >= 0) {
        diasProceso = diff;
      }
    }

    // KPI "Días Promedio Retiro": FECHA_RETIRO vs FIT
    // Filtro estricto: EXCLUYE registros si falta FECHA_RETIRO o FIT (null)
    let diasRetiro: number | null = null;
    if (dFIT && dRetiro) {
      const diff = differenceInDays(dFIT, dRetiro);
      if (diff !== null && diff >= 0) {
        diasRetiro = diff;
      }
    }

    // Días de Atraso: fechaTT (or referenceDate) vs fechaComprometida
    let diasAtraso: number | null = null;
    if (dComprometida) {
      const endPoint = dTT || (estado === 'PLANTA' ? referenceDate : null);
      if (endPoint) {
        const diff = differenceInDays(dComprometida, endPoint);
        diasAtraso = diff !== null && diff > 0 ? diff : 0;
      }
    }

    // Period year & month
    let periodoYear: number | null = null;
    let periodoMonth: string | null = null;
    const baseDate = dIngreso || dFIT || dTT || parseDate(fechaFactura);
    if (baseDate) {
      periodoYear = baseDate.getFullYear();
      periodoMonth = `${baseDate.getFullYear()}-${String(baseDate.getMonth() + 1).padStart(2, '0')}`;
    }

    records.push({
      id: `otr-${i}-${serie || nroInterno || Math.random().toString(36).substring(2, 7)}`,
      cliente: cliente.trim(),
      envio,
      fechaIngreso,
      remitoIngreso,
      marca: marca.trim().toUpperCase(),
      medida,
      serie,
      solped,
      disenioRecauchaje,
      disenioNeumatico,
      tipo,
      cantLote,
      nroInterno,
      nCotizacion,
      fit: fit.trim(),
      trabajoRealizar: trabajoRealizar.trim(),
      estado,
      fechaComprometida,
      fechaTT,
      controlEntrega,
      remitoSalida,
      fechaRetiro,
      precio,
      precioFormatted: formatCurrency(precio),
      oc,
      factura,
      fechaFactura,
      hess,
      linkFactura,
      linkOc,
      linkCotizacion,
      linkRemito,
      diasProceso,
      diasRetiro,
      diasAtraso,
      periodoYear,
      periodoMonth,
    });
  }

  return records;
}

// Compute Operations KPIs based on current filtered dataset
export function calculateOperationsKPIs(records: OtrRecord[]): OperationsKPIs {
  const procesoRecords = records.filter(r => r.diasProceso !== null && r.diasProceso >= 0);
  const avgProceso = procesoRecords.length > 0
    ? Math.round(procesoRecords.reduce((acc, r) => acc + (r.diasProceso || 0), 0) / procesoRecords.length)
    : 0;

  const retiroRecords = records.filter(r => r.diasRetiro !== null && r.diasRetiro >= 0);
  const avgRetiro = retiroRecords.length > 0
    ? Math.round(retiroRecords.reduce((acc, r) => acc + (r.diasRetiro || 0), 0) / retiroRecords.length)
    : 0;

  const atrasoRecords = records.filter(r => r.diasAtraso !== null);
  const avgAtraso = atrasoRecords.length > 0
    ? Math.round(atrasoRecords.reduce((acc, r) => acc + (r.diasAtraso || 0), 0) / atrasoRecords.length)
    : 0;

  const enProceso = records.filter(r => r.estado === 'PLANTA').length;

  return {
    diasPromedioProceso: avgProceso,
    diasPromedioRetiro: avgRetiro,
    diasPromedioAtraso: avgAtraso,
    enProceso,
    totalOperaciones: records.length,
  };
}

// Compute Management KPIs based on current filtered dataset
export function calculateManagementKPIs(records: OtrRecord[]): ManagementKPIs {
  const facturacionTotal = records.reduce((acc, r) => acc + r.precio, 0);
  const totalNeumaticos = records.length;
  // Distinct or total works performed
  const totalTrabajos = records.filter(r => r.trabajoRealizar && r.estado !== 'BAJA').length;
  const entregados = records.filter(r => r.estado === 'ENTREGADO').length;
  const pendientes = records.filter(r => r.estado === 'PLANTA').length;
  const bajas = records.filter(r => r.estado === 'BAJA').length;

  return {
    facturacionTotal,
    totalNeumaticos,
    totalTrabajos,
    entregados,
    pendientes,
    bajas,
  };
}

// Filter records helper
export function filterRecords(records: OtrRecord[], filters: FilterState): OtrRecord[] {
  return records.filter(r => {
    if (filters.cliente && filters.cliente !== 'ALL' && r.cliente !== filters.cliente) {
      return false;
    }
    if (filters.marca && filters.marca !== 'ALL' && r.marca !== filters.marca) {
      return false;
    }
    if (filters.estado && filters.estado !== 'ALL' && r.estado !== filters.estado) {
      return false;
    }
    if (filters.trabajo && filters.trabajo !== 'ALL') {
      const match = r.trabajoRealizar.toUpperCase().includes(filters.trabajo.toUpperCase());
      if (!match) return false;
    }

    // Multi-select year filter support (periodos / selectedYears)
    const activeYears = filters.periodos || filters.selectedYears;
    if (activeYears && activeYears.length > 0 && !activeYears.includes('ALL')) {
      const recordYear = r.periodoYear?.toString();
      if (!recordYear || !activeYears.includes(recordYear)) {
        return false;
      }
    } else if (filters.periodo && filters.periodo !== 'ALL') {
      if (r.periodoYear?.toString() !== filters.periodo) {
        return false;
      }
    }

    if (filters.search) {
      const q = filters.search.toLowerCase().trim();
      const matchSearch =
        r.serie.toLowerCase().includes(q) ||
        r.cliente.toLowerCase().includes(q) ||
        r.marca.toLowerCase().includes(q) ||
        r.medida.toLowerCase().includes(q) ||
        r.nroInterno.toLowerCase().includes(q) ||
        r.remitoIngreso.toLowerCase().includes(q) ||
        r.remitoSalida.toLowerCase().includes(q) ||
        r.solped.toLowerCase().includes(q) ||
        r.oc.toLowerCase().includes(q) ||
        r.trabajoRealizar.toLowerCase().includes(q) ||
        r.factura.toLowerCase().includes(q) ||
        (r.envio || '').toLowerCase().includes(q) ||
        (r.nCotizacion || '').toLowerCase().includes(q) ||
        (r.hess || '').toLowerCase().includes(q);
      if (!matchSearch) return false;
    }
    return true;
  });
}

// Recalculate metrics for an individual created or modified record
export function recalculateRecordMetrics(input: Partial<OtrRecord>): OtrRecord {
  const referenceDate = new Date(2026, 9, 19);

  const rawPrecio = input.precio ?? input.precioFormatted ?? 0;
  const precio = parsePrice(rawPrecio);

  const dIngreso = parseDate(input.fechaIngreso);
  // Filtro estricto: Si FIT está vacío, EXCLUYE el registro del cálculo (no usar FECHA_INGRESO)
  const dFIT = parseDate(input.fit);
  const dTT = parseDate(input.fechaTT);
  const dComprometida = parseDate(input.fechaComprometida);
  const dRetiro = parseDate(input.fechaRetiro);
  const estado = (input.estado || 'PLANTA').toUpperCase();

  // KPI "Días Promedio Proceso": FECHA_TT vs FIT
  // Filtro estricto: Si FIT está vacío o falta FECHA_TT, EXCLUYE el registro del cálculo (null)
  let diasProceso: number | null = null;
  if (dFIT && dTT) {
    const diff = differenceInDays(dFIT, dTT);
    if (diff !== null && diff >= 0) {
      diasProceso = diff;
    }
  }

  // KPI "Días Promedio Retiro": FECHA_RETIRO vs FIT
  // Filtro estricto: EXCLUYE registros si falta FECHA_RETIRO o FIT (null)
  let diasRetiro: number | null = null;
  if (dFIT && dRetiro) {
    const diff = differenceInDays(dFIT, dRetiro);
    if (diff !== null && diff >= 0) {
      diasRetiro = diff;
    }
  }

  let diasAtraso: number | null = null;
  if (dComprometida) {
    const endPoint = dTT || (estado === 'PLANTA' ? referenceDate : null);
    if (endPoint) {
      const diff = differenceInDays(dComprometida, endPoint);
      diasAtraso = diff !== null && diff > 0 ? diff : 0;
    }
  }

  let periodoYear: number | null = null;
  let periodoMonth: string | null = null;
  const baseDate = dIngreso || dFIT || dTT || parseDate(input.fechaFactura);
  if (baseDate) {
    periodoYear = baseDate.getFullYear();
    periodoMonth = `${baseDate.getFullYear()}-${String(baseDate.getMonth() + 1).padStart(2, '0')}`;
  }

  return {
    id: input.id || `otr-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    cliente: (input.cliente || 'CLIENTE').trim(),
    envio: (input.envio || '').trim(),
    fechaIngreso: input.fechaIngreso || '',
    remitoIngreso: input.remitoIngreso || '',
    marca: (input.marca || 'S/M').trim().toUpperCase(),
    medida: input.medida || '',
    serie: input.serie || '',
    solped: input.solped || '',
    disenioRecauchaje: input.disenioRecauchaje || '',
    disenioNeumatico: input.disenioNeumatico || '',
    tipo: input.tipo || '',
    cantLote: input.cantLote || '',
    nroInterno: input.nroInterno || '',
    nCotizacion: input.nCotizacion || '',
    fit: (input.fit || '').trim(),
    trabajoRealizar: (input.trabajoRealizar || 'REPARACION').trim(),
    estado: estado.includes('PLANTA') ? 'PLANTA' : estado.includes('BAJA') ? 'BAJA' : 'ENTREGADO',
    fechaComprometida: input.fechaComprometida || '',
    fechaTT: input.fechaTT || '',
    controlEntrega: input.controlEntrega || '',
    remitoSalida: input.remitoSalida || '',
    fechaRetiro: input.fechaRetiro || '',
    precio,
    precioFormatted: formatCurrency(precio),
    oc: input.oc || '',
    factura: input.factura || '',
    fechaFactura: input.fechaFactura || '',
    hess: input.hess || '',
    linkFactura: input.linkFactura || '',
    linkOc: input.linkOc || '',
    linkCotizacion: input.linkCotizacion || '',
    linkRemito: input.linkRemito || '',
    diasProceso,
    diasRetiro,
    diasAtraso,
    periodoYear,
    periodoMonth,
  };
}

const STORAGE_KEY = 'bailac_otr_records_v2_3';

export function saveStoredRecords(records: OtrRecord[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch (e) {
    console.error('Error saving records to localStorage', e);
  }
}

export function loadStoredRecords(): OtrRecord[] | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      // Re-run strict metric calculation on all records loaded from storage
      return parsed.map((item) => recalculateRecordMetrics(item));
    }
  } catch (e) {
    console.error('Error loading stored records', e);
  }
  return null;
}

// Fetch from Google Apps Script Web App
export async function fetchFromAppsScript(webAppUrl: string): Promise<OtrRecord[]> {
  const url = webAppUrl.trim();
  if (!url) throw new Error('URL de Google Apps Script no configurada');

  const response = await fetch(url, {
    method: 'GET',
    mode: 'cors',
  });

  if (!response.ok) {
    throw new Error(`Error HTTP ${response.status}: ${response.statusText}`);
  }

  const json = await response.json();
  
  // Apps script doGet can return { success: true, data: [...] } or direct array [...]
  const rawList = Array.isArray(json) ? json : (json.data || json.records || []);

  if (!Array.isArray(rawList) || rawList.length === 0) {
    throw new Error('La respuesta de Apps Script no contiene registros');
  }

  // Convert array of objects or arrays into OtrRecord[]
  return rawList.map((item: any, idx: number) => {
    const rawPrecio = item.PRECIO || item.precio || 0;
    const precio = parsePrice(rawPrecio);
    const fechaIngreso = normalizeIncomingUsDate(item.FECHA_INGRESO || item.fechaIngreso || '');
    // FIT: exact value from Google Sheets (stays empty if empty in the sheet)
    const fit = normalizeIncomingUsDate(item.FIT !== undefined && item.FIT !== null ? String(item.FIT) : (item.fit || ''));
    const remitoSalida = (item.REMITO_SALIDA || item.remitoSalida || '').trim();
    const fechaRetiro = normalizeIncomingUsDate(item.FECHA_RETIRO || item.fechaRetiro || '');
    const fechaComprometida = normalizeIncomingUsDate(item.FECHA_COMPROMETIDA || item.fechaComprometida || '');
    const fechaTT = normalizeIncomingUsDate(item.FECHA_TT || item.fechaTT || '');
    const fechaFactura = normalizeIncomingUsDate(item.FECHA_FACTURA || item.fechaFactura || '');

    const dIngreso = parseDate(fechaIngreso);
    // Filtro estricto: Si FIT está vacío, EXCLUYE el registro del cálculo (no usar FECHA_INGRESO)
    const dFIT = parseDate(fit);
    const dTT = parseDate(fechaTT);
    const dComprometida = parseDate(fechaComprometida);
    const dRetiro = parseDate(fechaRetiro);
    const estado = (item.ESTADO || item.estado || 'ENTREGADO').trim().toUpperCase();

    const diasProcesoRaw = dFIT && dTT ? differenceInDays(dFIT, dTT) : null;
    // KPI "Días Promedio Proceso": FECHA_TT vs FIT (Filtro estricto: requiere FIT y FECHA_TT)
    const diasProceso = diasProcesoRaw !== null && diasProcesoRaw >= 0 ? diasProcesoRaw : null;

    const diasRetiroRaw = dFIT && dRetiro ? differenceInDays(dFIT, dRetiro) : null;
    // KPI "Días Promedio Retiro": FECHA_RETIRO vs FIT (Filtro estricto: requiere FIT y FECHA_RETIRO)
    const diasRetiro = diasRetiroRaw !== null && diasRetiroRaw >= 0 ? diasRetiroRaw : null;

    const diasAtrasoRaw = dComprometida && dTT ? differenceInDays(dComprometida, dTT) : null;
    const diasAtraso = diasAtrasoRaw !== null ? Math.max(0, diasAtrasoRaw) : null;

    let periodoYear: number | null = null;
    let periodoMonth: string | null = null;
    const baseDate = dIngreso || dFIT || dTT || parseDate(fechaFactura);
    if (baseDate) {
      periodoYear = baseDate.getFullYear();
      periodoMonth = `${baseDate.getFullYear()}-${String(baseDate.getMonth() + 1).padStart(2, '0')}`;
    }

    const remitoIngreso = (item.REMITO_INGRESO || item.remitoIngreso || '').trim();
    // ENVIO: exact value from Google Sheets (never synthesize E1..E4)
    const envio = (item.ENVIO !== undefined && item.ENVIO !== null ? String(item.ENVIO) : (item.envio || '')).trim();

    return {
      id: item.id || `otr-as-${idx}-${item.SERIE || item.serie || idx}`,
      cliente: (item.CLIENTE || item.cliente || 'CLIENTE').trim(),
      envio,
      fechaIngreso,
      remitoIngreso,
      marca: (item.MARCA || item.marca || 'S/M').toUpperCase().trim(),
      medida: (item.MEDIDA || item.medida || '').trim(),
      serie: (item.SERIE || item.serie || '').trim(),
      solped: (item.SOLPED || item.solped || '').trim(),
      disenioRecauchaje: (item.DISENIO_RECAUCHAJE || item.disenioRecauchaje || '').trim(),
      disenioNeumatico: (item.DISENIO_NEUMATICO || item.disenioNeumatico || '').trim(),
      tipo: (item.TIPO || item.tipo || '').trim(),
      cantLote: (item.CANT_LOTE || item.cantLote || '').trim(),
      nroInterno: (item.NRO_INTERNO || item.nroInterno || item['HOJA DE RUTA-NRO INTERNO'] || '').trim(),
      nCotizacion: (item.N_COTIZACION || item.nCotizacion || '').trim(),
      fit,
      trabajoRealizar: (item.TRABAJO_A_REALIZAR || item.trabajoRealizar || 'REPARACION').trim(),
      estado: estado.includes('PLANTA') ? 'PLANTA' : estado.includes('BAJA') ? 'BAJA' : 'ENTREGADO',
      estadoRaw: (item.ESTADO ?? item.estado ?? '').toString().trim().toUpperCase().replace(/\s+/g, ' '),
      fechaComprometida,
      fechaTT,
      controlEntrega: (item.CONTROL_ENTREGA || item.controlEntrega || '').trim(),
      remitoSalida,
      fechaRetiro,
      precio,
      precioFormatted: formatCurrency(precio),
      oc: (item.OC || item.oc || item['O. C.'] || item['O.C.'] || '').trim(),
      factura: (item.FACTURA || item.factura || '').trim(),
      fechaFactura,
      hess: (item.HESS || item.hess || item.HES || item.hes || '').trim(),
      linkFactura: (item.LINK_FACTURA || item.linkFactura || item.LINK_FAC || '').trim(),
      linkOc: (item.LINK_OC || item.linkOc || item.LINK_ORDEN_COMPRA || '').trim(),
      linkCotizacion: (item.LINK_COTIZACION || item.linkCotizacion || item.LINK_COT || '').trim(),
      linkRemito: (item.LINK_REMITO || item.linkRemito || item.LINK_REMITO_SALIDA || '').trim(),
      diasProceso,
      diasRetiro,
      diasAtraso,
      periodoYear,
      periodoMonth,
    };
  });
}

export type SyncMutationAction = 'create' | 'update' | 'update_invoice' | 'delete';

export interface SyncMutationResult {
  success: boolean;
  record: OtrRecord;
  rawResponse?: any;
}

function extractSheetRowNumber(id?: string): number | null {
  if (!id) return null;
  const rowMatch = id.match(/^row-(\d+)$/i);
  if (rowMatch) return parseInt(rowMatch[1], 10);
  const asMatch = id.match(/^otr-as-(\d+)-/i);
  if (asMatch) return parseInt(asMatch[1], 10) + 2;
  const csvMatch = id.match(/^otr-(\d+)-/i);
  if (csvMatch) {
    const num = parseInt(csvMatch[1], 10);
    // Avoid treating Date.now() timestamps as row numbers
    if (num > 0 && num < 500000) return num + 1;
  }
  return null;
}

function mapRecordToSheetColumns(record: OtrRecord): Record<string, string | number> {
  return {
    CLIENTE: record.cliente || '',
    ENVIO: record.envio || '',
    FECHA_INGRESO: record.fechaIngreso || '',
    REMITO_INGRESO: record.remitoIngreso || '',
    MARCA: record.marca || '',
    MEDIDA: record.medida || '',
    SERIE: record.serie || '',
    SOLPED: record.solped || '',
    DISENIO_RECAUCHAJE: record.disenioRecauchaje || '',
    DISENIO_NEUMATICO: record.disenioNeumatico || '',
    TIPO: record.tipo || '',
    CANT_LOTE: record.cantLote || '',
    NRO_INTERNO: record.nroInterno || '',
    N_COTIZACION: record.nCotizacion || '',
    FIT: record.fit || '',
    TRABAJO_A_REALIZAR: record.trabajoRealizar || '',
    ESTADO: record.estado || '',
    FECHA_COMPROMETIDA: record.fechaComprometida || '',
    FECHA_TT: record.fechaTT || '',
    CONTROL_ENTREGA: record.controlEntrega || '',
    REMITO_SALIDA: record.remitoSalida || '',
    FECHA_RETIRO: record.fechaRetiro || '',
    PRECIO: record.precio > 0 ? record.precio : '',
    OC: record.oc || '',
    FACTURA: record.factura || '',
    FECHA_FACTURA: record.fechaFactura || '',
    HESS: record.hess || '',
    LINK_FACTURA: record.linkFactura || '',
    LINK_OC: record.linkOc || '',
    LINK_COTIZACION: record.linkCotizacion || '',
    LINK_REMITO: record.linkRemito || '',
  };
}

function extractAppsScriptHtmlError(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed.startsWith('<!DOCTYPE') && !trimmed.toLowerCase().includes('<html')) {
    return null;
  }

  if (trimmed.includes('Script function not found: doPost')) {
    return 'Script function not found: doPost — El Web App desplegado en Google Apps Script aún no incluye la función de escritura doPost(e). Abra "Ver Code.gs" para copiar el código actualizado e implementar una nueva versión.';
  }

  const monoMatch = trimmed.match(/font-family:monospace[^>]*>([\s\S]*?)<\/div>/i);
  if (monoMatch && monoMatch[1]) {
    const clean = monoMatch[1].replace(/<[^>]+>/g, '').trim();
    if (clean) return clean;
  }

  const errClassMatch = trimmed.match(/class="errorMessage"[^>]*>([\s\S]*?)<\/div>/i);
  if (errClassMatch && errClassMatch[1]) {
    const clean = errClassMatch[1].replace(/<[^>]+>/g, '').trim();
    if (clean) return clean;
  }

  return 'Google Apps Script devolvió una página HTML de error en lugar de JSON válido. Verifique los permisos ("Cualquier usuario") y que la función doPost(e) esté publicada.';
}

/**
 * Envía una operación de creación, actualización, carga de factura o eliminación
 * hacia el Web App de Google Apps Script y verifica estrictamente la respuesta.
 */
export async function syncMutationToAppsScript(
  webAppUrl: string,
  action: SyncMutationAction,
  record: OtrRecord
): Promise<SyncMutationResult> {
  const url = (webAppUrl || '').trim();
  if (!url) {
    throw new Error(
      'No hay una URL activa de Google Apps Script configurada. Vincule el endpoint en el Panel de Configuración para guardar en Google Sheets.'
    );
  }

  const sheetData = mapRecordToSheetColumns(record);
  const rowNumber = extractSheetRowNumber(record.id);

  const payload = {
    action,
    id: record.id,
    rowId: record.id,
    rowNumber,
    serie: record.serie,
    cliente: record.cliente,
    factura: record.factura,
    fechaFactura: record.fechaFactura,
    data: sheetData,
    record: {
      ...record,
      ...sheetData,
    },
  };

  let response: Response;
  try {
    // Usamos text/plain;charset=utf-8 para enviar JSON a Google Apps Script sin bloqueo CORS preflight (OPTIONS)
    response = await fetch(url, {
      method: 'POST',
      mode: 'cors',
      redirect: 'follow',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(payload),
    });
  } catch (networkErr: any) {
    throw new Error(
      `Fallo de red o conexión CORS (${networkErr?.message || 'Sin respuesta del servidor'}). Verifique su conexión a internet y que el Web App esté publicado con acceso para "Cualquier persona".`
    );
  }

  const rawText = await response.text();
  const htmlError = extractAppsScriptHtmlError(rawText);

  if (!response.ok) {
    throw new Error(
      htmlError || `Error HTTP ${response.status}: ${response.statusText || rawText.slice(0, 180)}`
    );
  }

  if (htmlError) {
    throw new Error(htmlError);
  }

  let json: any = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    throw new Error(
      `La respuesta del servidor no es un JSON válido: ${rawText.slice(0, 180) || 'Respuesta vacía'}`
    );
  }

  if (
    !json ||
    json.success === false ||
    json.status === 'error' ||
    json.result === 'error' ||
    Boolean(json.error)
  ) {
    const serverMsg =
      json?.error ||
      json?.message ||
      'El script de Google Sheets informó un fallo al procesar el guardado.';
    throw new Error(String(serverMsg));
  }

  const syncedId =
    json.id || (json.rowNumber ? `row-${json.rowNumber}` : record.id);

  return {
    success: true,
    record: {
      ...record,
      id: String(syncedId),
    },
    rawResponse: json,
  };
}

export type ImportBatchOp = 'create' | 'update';

export interface ImportBatchItem {
  op: ImportBatchOp;
  key: {
    cliente: string;
    serie: string;
    remitoIngreso: string;
    fechaIngreso: string; // yyyy-mm-dd
  };
  rowNumber?: number | null;
  data: Record<string, string | number>;
}

export interface ImportBatchResultItem {
  index: number;
  status: 'ok' | 'error';
  rowNumber: number | null;
  code: string;
  message: string;
}

export interface ImportBatchSummary {
  created: number;
  updated: number;
  errors: number;
}

export interface ImportBatchProgress {
  completedItems: number;
  totalItems: number;
  batchIndex: number;
  totalBatches: number;
  summary: ImportBatchSummary;
}

export interface ImportBatchResponse {
  success: boolean;
  action: 'import_batch';
  backupSheetName: string | null;
  summary: ImportBatchSummary;
  results: ImportBatchResultItem[];
}

/**
 * Envía ítems de importación en lotes de hasta 100 al endpoint action="import_batch"
 * de Google Apps Script, reportando progreso por lote.
 */
export async function sendImportBatchToAppsScript(
  webAppUrl: string,
  items: ImportBatchItem[],
  onProgress?: (progress: ImportBatchProgress) => void,
  userLabel?: string
): Promise<ImportBatchResponse> {
  const url = (webAppUrl || '').trim();
  if (!url) {
    throw new Error(
      'No hay una URL activa de Google Apps Script configurada. Vincule el endpoint en el Panel de Configuración para guardar en Google Sheets.'
    );
  }

  if (!items || items.length === 0) {
    return {
      success: true,
      action: 'import_batch',
      backupSheetName: null,
      summary: { created: 0, updated: 0, errors: 0 },
      results: [],
    };
  }

  const BATCH_SIZE = 100;
  const totalBatches = Math.ceil(items.length / BATCH_SIZE);
  const aggregatedSummary: ImportBatchSummary = { created: 0, updated: 0, errors: 0 };
  const aggregatedResults: ImportBatchResultItem[] = [];
  let firstBackupSheetName: string | null = null;

  for (let b = 0; b < totalBatches; b++) {
    const startIdx = b * BATCH_SIZE;
    const chunk = items.slice(startIdx, startIdx + BATCH_SIZE);

    const payload = {
      action: 'import_batch',
      skipBackup: b > 0,
      user: userLabel || '',
      items: chunk,
    };

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        mode: 'cors',
        redirect: 'follow',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
        },
        body: JSON.stringify(payload),
      });
    } catch (networkErr: any) {
      throw new Error(
        `Fallo de red o conexión CORS en lote ${b + 1}/${totalBatches} (${networkErr?.message || 'Sin respuesta del servidor'}).`
      );
    }

    const rawText = await response.text();
    const htmlError = extractAppsScriptHtmlError(rawText);

    if (!response.ok) {
      throw new Error(
        htmlError || `Error HTTP ${response.status} en lote ${b + 1}/${totalBatches}: ${response.statusText || rawText.slice(0, 180)}`
      );
    }
    if (htmlError) {
      throw new Error(htmlError);
    }

    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch {
      throw new Error(
        `La respuesta del servidor en lote ${b + 1}/${totalBatches} no es un JSON válido: ${rawText.slice(0, 180) || 'Respuesta vacía'}`
      );
    }

    if (!json || json.success === false || Boolean(json.error)) {
      throw new Error(
        String(json?.error || json?.message || `Error en lote ${b + 1}/${totalBatches} al procesar import_batch.`)
      );
    }

    if (b === 0 && json.backupSheetName) {
      firstBackupSheetName = String(json.backupSheetName);
    }

    const batchSummary = json.summary || {};
    aggregatedSummary.created += Number(batchSummary.created || 0);
    aggregatedSummary.updated += Number(batchSummary.updated || 0);
    aggregatedSummary.errors += Number(batchSummary.errors || 0);

    const chunkResults: any[] = Array.isArray(json.results) ? json.results : [];
    for (const r of chunkResults) {
      aggregatedResults.push({
        index: startIdx + Number(r.index || 0),
        status: r.status === 'ok' ? 'ok' : 'error',
        rowNumber: r.rowNumber !== undefined && r.rowNumber !== null ? Number(r.rowNumber) : null,
        code: String(r.code || ''),
        message: String(r.message || ''),
      });
    }

    if (onProgress) {
      onProgress({
        completedItems: Math.min(startIdx + chunk.length, items.length),
        totalItems: items.length,
        batchIndex: b + 1,
        totalBatches,
        summary: { ...aggregatedSummary },
      });
    }
  }

  return {
    success: true,
    action: 'import_batch',
    backupSheetName: firstBackupSheetName,
    summary: aggregatedSummary,
    results: aggregatedResults,
  };
}

/**
 * Determina si un neumático figura dado de BAJA (en ESTADO, TRABAJO, FACTURA o columnas de fecha).
 */
export function isRecordBaja(r: OtrRecord): boolean {
  if (!r) return false;
  const estado = (r.estado || '').trim().toUpperCase();
  const trabajo = (r.trabajoRealizar || '').trim().toUpperCase();
  const factura = (r.factura || '').trim().toUpperCase();
  const ctrl = (r.controlEntrega || '').trim().toUpperCase();

  return (
    estado === 'BAJA' ||
    estado.includes('BAJA') ||
    trabajo.includes('BAJA') ||
    factura === 'BAJA' ||
    normalizeDateToken(r.fechaTT) === 'BAJA' ||
    normalizeDateToken(r.fechaComprometida) === 'BAJA' ||
    normalizeDateToken(r.fechaRetiro) === 'BAJA' ||
    normalizeDateToken(r.fechaFactura) === 'BAJA' ||
    ctrl === 'BAJA'
  );
}

export const ENVIO_GROUP_SEP = ':::';

/**
 * Normaliza un código/etiqueta de ENVIO preservando tanto el formato nuevo ("1° ENVIO 2026")
 * como los valores históricos ya cargados ("E3", "E7"). Devuelve "" si es vacío o inválido.
 */
export function normalizeEnvioLabel(val?: string | null): string {
  if (val === null || val === undefined) return '';
  let s = String(val)
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[ºª]/g, '°')
    .toUpperCase();
  if (!s) return '';
  s = s.replace(/ENVÍO/g, 'ENVIO');
  if (s === '-' || s === '—' || s === 'SIN ENVIO' || s === 'SIN LOTE' || s === 'N/A') {
    return '';
  }
  return s;
}

export function isValidEnvioValue(val?: string | null): boolean {
  return normalizeEnvioLabel(val) !== '';
}

export type EnvioSelection = 'ALL' | { cliente: string; envio: string } | string;

export function encodeEnvioGroupKey(cliente: string, envio: string): string {
  const cli = (cliente || '').trim().toUpperCase().replace(/\s+/g, ' ');
  const env = normalizeEnvioLabel(envio);
  return `${cli}${ENVIO_GROUP_SEP}${env}`;
}

export function decodeEnvioSelection(
  selection: EnvioSelection
): { isAll: boolean; cliente: string; envio: string } {
  if (!selection || selection === 'ALL' || selection === 'TODOS') {
    return { isAll: true, cliente: '', envio: '' };
  }
  if (typeof selection === 'object') {
    return {
      isAll: false,
      cliente: (selection.cliente || '').trim().toUpperCase().replace(/\s+/g, ' '),
      envio: normalizeEnvioLabel(selection.envio),
    };
  }
  const str = String(selection).trim();
  if (str === '__SIN_LOTE__' || str === 'SIN_LOTE' || str === 'VACIO') {
    return { isAll: false, cliente: '', envio: '' };
  }
  if (str.includes(ENVIO_GROUP_SEP)) {
    const [rawCli, ...rest] = str.split(ENVIO_GROUP_SEP);
    return {
      isAll: false,
      cliente: (rawCli || '').trim().toUpperCase().replace(/\s+/g, ' '),
      envio: normalizeEnvioLabel(rest.join(ENVIO_GROUP_SEP)),
    };
  }
  return {
    isAll: false,
    cliente: '',
    envio: normalizeEnvioLabel(str),
  };
}

/**
 * Filtra los registros correspondientes a un lote de envío por CLIENTE + ENVIO (o todos los asignados).
 * Regla de negocio: si ENVIO está vacío, el registro queda siempre fuera de la exportación.
 */
export function filterEnvioRecords(records: OtrRecord[], envioSelection: EnvioSelection): OtrRecord[] {
  const safeRecords = Array.isArray(records) ? records : [];
  const decoded = decodeEnvioSelection(envioSelection);

  if (!decoded.isAll && !decoded.envio) {
    return [];
  }

  return safeRecords.filter(r => {
    if (!r) return false;
    const normEnvio = normalizeEnvioLabel(r.envio);
    if (!normEnvio) return false; // Registros con ENVIO vacío quedan fuera
    if (decoded.isAll) return true;
    if (normEnvio !== decoded.envio) return false;
    if (decoded.cliente) {
      const normCli = (r.cliente || '').trim().toUpperCase().replace(/\s+/g, ' ');
      return normCli === decoded.cliente;
    }
    return true;
  });
}

function normalizeExternalUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^www\./i.test(trimmed)) return `https://${trimmed}`;
  return '';
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export type EnvioExportColumnKey =
  | 'cliente'
  | 'envio'
  | 'fechaIngreso'
  | 'remitoIngreso'
  | 'marca'
  | 'medida'
  | 'serie'
  | 'trabajoRealizar'
  | 'nCotizacion'
  | 'fit'
  | 'fechaComprometida'
  | 'fechaTT'
  | 'controlEntrega'
  | 'solped'
  | 'remitoSalida'
  | 'fechaRetiro'
  | 'hess'
  | 'precio'
  | 'oc'
  | 'linkOc'
  | 'factura'
  | 'fechaFactura'
  | 'linkFactura'
  | 'linkCotizacion'
  | 'linkRemito'
  | 'estado'
  | 'condicion';

export interface EnvioExportColumnDef {
  key: EnvioExportColumnKey;
  label: string;
  width: number;
  align?: 'left' | 'right' | 'center';
  isLink?: boolean;
  linkLabel?: string;
  getExcelVal: (r: OtrRecord, isBaja: boolean) => string | number;
  getTextVal: (r: OtrRecord, isBaja: boolean) => string;
  getLink?: (r: OtrRecord) => string;
}

export const DEFAULT_ENVIO_EXPORT_KEYS: EnvioExportColumnKey[] = [
  'marca',
  'medida',
  'serie',
  'solped',
  'hess',
  'precio',
  'oc',
  'linkOc',
  'condicion',
];

export const ENVIO_EXPORT_COLUMNS: EnvioExportColumnDef[] = [
  { key: 'cliente', label: 'CLIENTE', width: 22, getExcelVal: r => r.cliente || '', getTextVal: r => r.cliente || '—' },
  { key: 'envio', label: 'ENVÍO', width: 10, align: 'center', getExcelVal: r => r.envio || '', getTextVal: r => r.envio || '—' },
  { key: 'fechaIngreso', label: 'FECHA INGRESO', width: 14, align: 'center', getExcelVal: r => formatDateDisplay(r.fechaIngreso), getTextVal: r => formatDateDisplay(r.fechaIngreso) },
  { key: 'remitoIngreso', label: 'REMITO INGRESO', width: 15, getExcelVal: r => r.remitoIngreso || '', getTextVal: r => r.remitoIngreso || '—' },
  { key: 'marca', label: 'MARCA', width: 24, getExcelVal: r => r.marca || '', getTextVal: r => r.marca || '—' },
  { key: 'medida', label: 'MEDIDA', width: 16, getExcelVal: r => r.medida || '', getTextVal: r => r.medida || '—' },
  {
    key: 'serie',
    label: 'SERIE',
    width: 24,
    getExcelVal: (r, baja) => (baja && r.serie ? `[BAJA] ${r.serie}` : r.serie || ''),
    getTextVal: (r, baja) => (baja && r.serie ? `[BAJA] ${r.serie}` : r.serie || '—'),
  },
  { key: 'trabajoRealizar', label: 'TRABAJO A REALIZAR', width: 24, getExcelVal: r => r.trabajoRealizar || '', getTextVal: r => r.trabajoRealizar || '—' },
  { key: 'nCotizacion', label: 'N° COTIZACIÓN', width: 15, getExcelVal: r => r.nCotizacion || '', getTextVal: r => r.nCotizacion || '—' },
  { key: 'fit', label: 'FIT', width: 13, align: 'center', getExcelVal: r => formatDateDisplay(r.fit), getTextVal: r => formatDateDisplay(r.fit) },
  { key: 'fechaComprometida', label: 'FECHA COMPROMETIDA', width: 16, align: 'center', getExcelVal: r => formatDateDisplay(r.fechaComprometida), getTextVal: r => formatDateDisplay(r.fechaComprometida) },
  { key: 'fechaTT', label: 'FECHA TT', width: 13, align: 'center', getExcelVal: r => formatDateDisplay(r.fechaTT), getTextVal: r => formatDateDisplay(r.fechaTT) },
  { key: 'controlEntrega', label: 'CONTROL ENTREGA', width: 16, getExcelVal: r => r.controlEntrega || '', getTextVal: r => r.controlEntrega || '—' },
  { key: 'solped', label: 'SOLPED', width: 16, getExcelVal: r => r.solped || '', getTextVal: r => r.solped || '—' },
  { key: 'remitoSalida', label: 'REMITO ENTREGA', width: 16, getExcelVal: r => r.remitoSalida || '', getTextVal: r => r.remitoSalida || '—' },
  { key: 'fechaRetiro', label: 'FECHA RETIRO', width: 14, align: 'center', getExcelVal: r => formatDateDisplay(r.fechaRetiro), getTextVal: r => formatDateDisplay(r.fechaRetiro) },
  { key: 'hess', label: 'HES', width: 14, getExcelVal: r => r.hess || '', getTextVal: r => r.hess || '—' },
  {
    key: 'precio',
    label: 'PRECIO',
    width: 16,
    align: 'right',
    getExcelVal: r => (r.precio ? r.precio : r.precioFormatted || 0),
    getTextVal: r => (r.precio > 0 ? formatCurrency(r.precio) : r.precioFormatted || '$ 0.00'),
  },
  { key: 'oc', label: 'O. C.', width: 16, getExcelVal: r => r.oc || '', getTextVal: r => r.oc || '—' },
  {
    key: 'linkOc',
    label: 'DESCARGAR OC',
    width: 18,
    align: 'center',
    isLink: true,
    linkLabel: 'Descargar OC',
    getLink: r => normalizeExternalUrl(r.linkOc),
    getExcelVal: r => {
      const link = normalizeExternalUrl(r.linkOc);
      return link ? 'Descargar OC' : r.linkOc?.trim() || '';
    },
    getTextVal: r => normalizeExternalUrl(r.linkOc) || r.linkOc?.trim() || '—',
  },
  { key: 'factura', label: 'FACTURA', width: 14, getExcelVal: r => r.factura || '', getTextVal: r => r.factura || '—' },
  { key: 'fechaFactura', label: 'FECHA FACTURA', width: 14, align: 'center', getExcelVal: r => formatDateDisplay(r.fechaFactura), getTextVal: r => formatDateDisplay(r.fechaFactura) },
  {
    key: 'linkFactura',
    label: 'DESCARGAR FACTURA',
    width: 19,
    align: 'center',
    isLink: true,
    linkLabel: 'Ver Factura',
    getLink: r => normalizeExternalUrl(r.linkFactura),
    getExcelVal: r => (normalizeExternalUrl(r.linkFactura) ? 'Ver Factura' : r.linkFactura?.trim() || ''),
    getTextVal: r => normalizeExternalUrl(r.linkFactura) || r.linkFactura?.trim() || '—',
  },
  {
    key: 'linkCotizacion',
    label: 'VER COTIZACIÓN',
    width: 18,
    align: 'center',
    isLink: true,
    linkLabel: 'Ver Cotización',
    getLink: r => normalizeExternalUrl(r.linkCotizacion),
    getExcelVal: r => (normalizeExternalUrl(r.linkCotizacion) ? 'Ver Cotización' : r.linkCotizacion?.trim() || ''),
    getTextVal: r => normalizeExternalUrl(r.linkCotizacion) || r.linkCotizacion?.trim() || '—',
  },
  {
    key: 'linkRemito',
    label: 'VER REMITO',
    width: 16,
    align: 'center',
    isLink: true,
    linkLabel: 'Ver Remito',
    getLink: r => normalizeExternalUrl(r.linkRemito),
    getExcelVal: r => (normalizeExternalUrl(r.linkRemito) ? 'Ver Remito' : r.linkRemito?.trim() || ''),
    getTextVal: r => normalizeExternalUrl(r.linkRemito) || r.linkRemito?.trim() || '—',
  },
  { key: 'estado', label: 'ESTADO', width: 14, align: 'center', getExcelVal: r => r.estado || '', getTextVal: r => r.estado || '—' },
  {
    key: 'condicion',
    label: 'CONDICIÓN',
    width: 22,
    align: 'center',
    getExcelVal: (r, baja) => (baja ? '⚠️ DADA DE BAJA' : r.estado || 'ACTIVO'),
    getTextVal: (r, baja) => (baja ? 'DADA DE BAJA' : r.estado || 'ACTIVO'),
  },
];

function resolveExportColumns(selectedKeys?: EnvioExportColumnKey[]): EnvioExportColumnDef[] {
  const keys = selectedKeys && selectedKeys.length > 0 ? selectedKeys : DEFAULT_ENVIO_EXPORT_KEYS;
  const colMap = new Map(ENVIO_EXPORT_COLUMNS.map(c => [c.key, c]));
  const resolved = keys.map(k => colMap.get(k)).filter((c): c is EnvioExportColumnDef => Boolean(c));
  return resolved.length > 0 ? resolved : DEFAULT_ENVIO_EXPORT_KEYS.map(k => colMap.get(k)!);
}

/**
 * Exporta un envío seleccionado a formato Excel (.xlsx)
 * Descarga TODAS las filas (incluyendo dadas de baja) remarcando explícitamente las unidades BAJA
 * con las columnas configuradas por el usuario e hipervínculos clickeables.
 */
export function exportEnvioToExcel(
  records: OtrRecord[],
  envioSelection: EnvioSelection,
  customFilename?: string,
  selectedColumnKeys?: EnvioExportColumnKey[]
): boolean {
  const decoded = decodeEnvioSelection(envioSelection);
  const filtered = filterEnvioRecords(records, envioSelection);
  const colsDef = resolveExportColumns(selectedColumnKeys);
  const headers = colsDef.map(c => c.label);

  const bajaRecords = filtered.filter(isRecordBaja);
  const activeRecords = filtered.filter(r => !isRecordBaja(r));
  const totalActiveAmount = activeRecords.reduce((acc, r) => acc + (r.precio || 0), 0);
  const totalBajaAmount = bajaRecords.reduce((acc, r) => acc + (r.precio || 0), 0);
  const totalGeneralAmount = totalActiveAmount + totalBajaAmount;

  const makeEmptyRow = (): Record<string, string | number> => {
    const obj: Record<string, string | number> = {};
    headers.forEach(h => {
      obj[h] = '';
    });
    return obj;
  };

  const makeSummaryRow = (labelText: string, countText: string, amount: number, condText: string): Record<string, string | number> => {
    const obj = makeEmptyRow();
    obj[headers[0]] = labelText;
    if (headers[1]) obj[headers[1]] = countText;
    if (colsDef.some(c => c.key === 'precio')) {
      obj['PRECIO'] = Number(amount.toFixed(2));
    } else if (headers[2]) {
      obj[headers[2]] = Number(amount.toFixed(2));
    }
    if (colsDef.some(c => c.key === 'condicion')) {
      obj['CONDICIÓN'] = condText;
    }
    return obj;
  };

  const exportRows: Record<string, string | number>[] = filtered.length > 0
    ? [
        ...filtered.map(r => {
          const baja = isRecordBaja(r);
          const rowObj: Record<string, string | number> = {};
          colsDef.forEach(col => {
            rowObj[col.label] = col.getExcelVal(r, baja);
          });
          return rowObj;
        }),
        makeEmptyRow(),
        makeSummaryRow('RESUMEN ACTIVOS', `${activeRecords.length} unid.`, totalActiveAmount, 'FACTURABLE / ACTIVO'),
        makeSummaryRow('RESUMEN DADAS DE BAJA', `${bajaRecords.length} unid.`, totalBajaAmount, '⚠️ REMARCADAS COMO BAJA'),
        makeSummaryRow('TOTAL GENERAL (TODAS)', `${filtered.length} unid.`, totalGeneralAmount, ''),
      ]
    : [makeEmptyRow()];

  const worksheet = XLSX.utils.json_to_sheet(exportRows, { header: headers });

  // Attach clickable Excel hyperlinks dynamically for any active link column
  if (filtered.length > 0) {
    colsDef.forEach((col, colIdx) => {
      if (!col.isLink || !col.getLink) return;
      filtered.forEach((r, rowIdx) => {
        const targetUrl = col.getLink!(r);
        if (targetUrl) {
          const cellAddress = XLSX.utils.encode_cell({ r: rowIdx + 1, c: colIdx });
          if (worksheet[cellAddress]) {
            worksheet[cellAddress].l = {
              Target: targetUrl,
              Tooltip: `${col.linkLabel || col.label} (${r.oc || r.serie || ''})`,
            };
          }
        }
      });
    });
  }

  worksheet['!cols'] = colsDef.map(c => ({ wch: c.width }));

  const workbook = XLSX.utils.book_new();
  let cleanSheetName = 'Envios';
  if (decoded.isAll) {
    cleanSheetName = 'Todos_Envios';
  } else {
    const envioTag = decoded.envio.replace(/[^A-Za-z0-9]/g, '_');
    const cliTag = decoded.cliente ? `${decoded.cliente.replace(/[^A-Za-z0-9]/g, '_').slice(0, 10)}_` : '';
    cleanSheetName = `${cliTag}${envioTag}`;
  }

  XLSX.utils.book_append_sheet(workbook, worksheet, cleanSheetName.substring(0, 31));

  const dateStr = new Date().toISOString().slice(0, 10);
  let safeFileName = customFilename;
  if (!safeFileName) {
    if (decoded.isAll) {
      safeFileName = `Bailac_Envios_Consolidado_${dateStr}.xlsx`;
    } else {
      const cleanCli = decoded.cliente ? `${decoded.cliente.replace(/[^A-Za-z0-9_-]/g, '_')}_` : '';
      const cleanTag = decoded.envio.replace(/[^A-Za-z0-9_-]/g, '_');
      safeFileName = `Bailac_${cleanCli}${cleanTag}_${dateStr}.xlsx`;
    }
  }

  try {
    const wbout = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([wbout], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=UTF-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', safeFileName);
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      try {
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      } catch {
        // ignore cleanup errors
      }
    }, 200);
    return true;
  } catch (blobErr) {
    console.warn('Fallback a XLSX.writeFile:', blobErr);
    try {
      XLSX.writeFile(workbook, safeFileName);
      return true;
    } catch (writeErr) {
      console.error('Error fatal al exportar Excel:', writeErr);
      throw writeErr;
    }
  }
}

export interface EnvioOutlookEmailPayload {
  subject: string;
  htmlClipboard: string;
  plainClipboard: string;
  mailtoUrl: string;
  count: number;
  bajaCount: number;
  totalFormatted: string;
}

/**
 * Genera el paquete listo para Outlook de escritorio con las columnas elegidas:
 * - Tabla HTML estilizada compatible al pegar en Outlook (con links y filas BAJA remarcadas)
 * - Texto plano tabular de respaldo
 * - Enlace mailto: con asunto y mensaje de solicitud de facturación
 */
export function buildEnvioOutlookEmail(
  records: OtrRecord[],
  envioSelection: EnvioSelection,
  selectedColumnKeys?: EnvioExportColumnKey[]
): EnvioOutlookEmailPayload {
  const decoded = decodeEnvioSelection(envioSelection);
  const filtered = filterEnvioRecords(records, envioSelection);
  const colsDef = resolveExportColumns(selectedColumnKeys);

  const loteLabel = decoded.isAll
    ? 'Envíos Consolidados'
    : `Envío ${decoded.envio}`;

  const clientesUnicos = Array.from(new Set(filtered.map(r => r.cliente).filter(Boolean)));
  const clienteTag = decoded.cliente
    ? ` - ${decoded.cliente}`
    : clientesUnicos.length === 1
    ? ` - ${clientesUnicos[0]}`
    : '';

  const bajaRecords = filtered.filter(isRecordBaja);
  const activeRecords = filtered.filter(r => !isRecordBaja(r));
  const totalActiveAmount = activeRecords.reduce((acc, r) => acc + (r.precio || 0), 0);
  const totalAmount = filtered.reduce((acc, r) => acc + (r.precio || 0), 0);
  const totalFormatted = formatCurrency(totalAmount);
  const totalActiveFormatted = formatCurrency(totalActiveAmount);

  const subject = `Información para Facturación - ${loteLabel}${clienteTag} (${filtered.length} unid.)`;

  const bajaSummaryNote = bajaRecords.length > 0 ? ` (${bajaRecords.length} dadas de BAJA remarcadas)` : '';
  const introText = `Estimados,\n\nCompartimos la información correspondiente al ${loteLabel}${clienteTag} (${filtered.length} neumáticos${bajaSummaryNote} · Total Activos: ${totalActiveFormatted}) para realizar la facturación:\n`;
  const outroText = `\nQuedamos a disposición ante cualquier consulta.\nSaludos cordiales,\nBailac Argentina SRL`;

  const headerCellsHtml = colsDef
    .map(
      col =>
        `<th style="border:1px solid #334155;padding:8px 10px;font-family:Calibri,Arial,sans-serif;font-size:11px;text-align:${col.align || 'left'};text-transform:uppercase;">${escapeHtml(col.label)}</th>`
    )
    .join('');

  const rowsHtml = filtered
    .map((r, idx) => {
      const baja = isRecordBaja(r);
      const bg = baja ? '#FEE2E2' : idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
      const textColor = baja ? '#991B1B' : '#0F172A';
      const borderColor = baja ? '#FCA5A5' : '#CBD5E1';

      const cells = colsDef
        .map(col => {
          if (col.isLink && col.getLink) {
            const url = col.getLink(r);
            const inner = url
              ? `<a href="${escapeHtml(url)}" style="color:#0284C7;font-weight:bold;text-decoration:underline;">${escapeHtml(col.linkLabel || col.label)}</a>`
              : '<span style="color:#94A3B8;">—</span>';
            return `<td style="border:1px solid ${borderColor};padding:6px 10px;font-family:Calibri,Arial,sans-serif;font-size:12px;text-align:center;">${inner}</td>`;
          }
          if (col.key === 'condicion') {
            const condCell = baja
              ? '<span style="background-color:#DC2626;color:#FFFFFF;font-weight:bold;padding:2px 6px;border-radius:4px;font-size:10px;">DADA DE BAJA</span>'
              : `<span style="color:#334155;">${escapeHtml(r.estado || 'ACTIVO')}</span>`;
            return `<td style="border:1px solid ${borderColor};padding:6px 10px;font-family:Calibri,Arial,sans-serif;font-size:11px;text-align:center;">${condCell}</td>`;
          }
          const font = col.key === 'serie' ? 'Consolas,Calibri,monospace' : 'Calibri,Arial,sans-serif';
          const weight = col.key === 'serie' || col.key === 'precio' || baja ? 'bold' : 'normal';
          const txt = col.getTextVal(r, baja);
          return `<td style="border:1px solid ${borderColor};padding:6px 10px;font-family:${font};font-size:12px;font-weight:${weight};text-align:${col.align || 'left'};color:${textColor};">${escapeHtml(txt)}</td>`;
        })
        .join('');

      return `<tr style="background-color:${bg};">${cells}</tr>`;
    })
    .join('');

  const htmlClipboard = `
    <div style="font-family:Calibri,Arial,sans-serif;font-size:14px;color:#1E293B;">
      <p style="margin:0 0 10px 0;">Estimados,</p>
      <p style="margin:0 0 14px 0;">
        Compartimos la información correspondiente al <strong>${escapeHtml(loteLabel)}${escapeHtml(clienteTag)}</strong>
        (<strong>${filtered.length}</strong> neumáticos${bajaRecords.length > 0 ? ` · <span style="color:#DC2626;font-weight:bold;">${bajaRecords.length} dada(s) de BAJA remarcadas</span>` : ''}) para realizar la facturación:
      </p>
      <table cellpadding="0" cellspacing="0" border="1" style="border-collapse:collapse;border:1px solid #94A3B8;width:100%;max-width:1100px;">
        <thead>
          <tr style="background-color:#0F172A;color:#FFFFFF;">
            ${headerCellsHtml}
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
        <tfoot>
          <tr style="background-color:#F1F5F9;font-weight:bold;">
            <td colspan="${colsDef.length}" style="border:1px solid #CBD5E1;padding:7px 10px;font-family:Calibri,Arial,sans-serif;font-size:12px;color:#0F172A;">
              TOTAL ACTIVOS (${activeRecords.length} unid.): <span style="color:#059669;">${escapeHtml(totalActiveFormatted)}</span>
              ${bajaRecords.length > 0 ? ` &nbsp;|&nbsp; <span style="color:#DC2626;">Dadas de Baja (${bajaRecords.length} unid.)</span> &nbsp;|&nbsp; Total General: ${escapeHtml(totalFormatted)}` : ''}
            </td>
          </tr>
        </tfoot>
      </table>
      <p style="margin:14px 0 0 0;">Quedamos a disposición ante cualquier consulta.<br/>Saludos cordiales,<br/><strong>Bailac Argentina SRL</strong></p>
    </div>
  `.trim();

  const tsvHeader = colsDef.map(c => c.label).join('\t');
  const tsvRows = filtered.map(r => {
    const baja = isRecordBaja(r);
    return colsDef.map(c => c.getTextVal(r, baja)).join('\t');
  });
  const plainClipboard = `${introText}\n${tsvHeader}\n${tsvRows.join('\n')}\n\nTOTAL ACTIVOS: ${totalActiveFormatted} | TOTAL GENERAL: ${totalFormatted}${outroText}`;

  const mailtoBody = `${introText}\n[Presione Ctrl + V aquí para pegar la tabla completa con formato, filas dadas de baja remarcadas y enlaces]${outroText}`;
  const mailtoUrl = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(mailtoBody)}`;

  return {
    subject,
    htmlClipboard,
    plainClipboard,
    mailtoUrl,
    count: filtered.length,
    bajaCount: bajaRecords.length,
    totalFormatted,
  };
}

/**
 * Copia una tabla HTML enriquecida (+ texto plano de respaldo) al portapapeles
 * para poder pegarla directamente en Outlook de escritorio manteniendo bordes, colores y links.
 */
export async function copyRichHtmlToClipboard(html: string, plainText: string): Promise<boolean> {
  // 1. Intentar API moderna ClipboardItem (si está habilitada)
  try {
    if (navigator.clipboard && typeof window.ClipboardItem !== 'undefined') {
      const item = new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([plainText], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      return true;
    }
  } catch {
    // Continuar al fallback DOM selection (muy confiable en iframes)
  }

  // 2. Fallback confiable mediante selección DOM temporal (soporta HTML enriquecido en Chrome/Edge/Outlook)
  try {
    const container = document.createElement('div');
    container.innerHTML = html;
    container.style.position = 'fixed';
    container.style.left = '-9999px';
    container.style.top = '0';
    container.style.opacity = '0';
    container.setAttribute('contenteditable', 'true');
    document.body.appendChild(container);

    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(container);
    selection?.removeAllRanges();
    selection?.addRange(range);

    const ok = document.execCommand('copy');
    selection?.removeAllRanges();
    document.body.removeChild(container);
    if (ok) return true;
  } catch {
    // Fallback a texto plano
  }

  // 3. Último recurso: copiar texto plano
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(plainText);
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

// Export data to CSV (legacy fallback)
export function exportToCsv(records: OtrRecord[], filename = 'bailac_otr_export.csv') {
  const headers = [
    'CLIENTE', 'ENVIO', 'FECHA INGRESO', 'REMITO INGRESO', 'MARCA', 'MEDIDA', 'SERIE',
    'SOLPED', 'NRO INTERNO', 'FIT', 'TRABAJO', 'ESTADO', 'FECHA COMPROMETIDA', 'FECHA TT',
    'FECHA RETIRO', 'PRECIO USD', 'OC', 'FACTURA', 'DIAS PROCESO', 'DIAS ATRASO',
    'LINK FACTURA', 'LINK OC', 'LINK COTIZACION', 'LINK REMITO'
  ];

  const rows = records.map(r => [
    `"${r.cliente}"`,
    `"${r.envio || ''}"`,
    `"${formatDateDisplay(r.fechaIngreso)}"`,
    `"${r.remitoIngreso}"`,
    `"${r.marca}"`,
    `"${r.medida}"`,
    `"${r.serie}"`,
    `"${r.solped}"`,
    `"${r.nroInterno}"`,
    `"${formatDateDisplay(r.fit)}"`,
    `"${r.trabajoRealizar}"`,
    `"${r.estado}"`,
    `"${formatDateDisplay(r.fechaComprometida)}"`,
    `"${formatDateDisplay(r.fechaTT)}"`,
    `"${formatDateDisplay(r.fechaRetiro)}"`,
    r.precio,
    `"${r.oc}"`,
    `"${r.factura}"`,
    r.diasProceso ?? '',
    r.diasAtraso ?? '',
    `"${r.linkFactura || ''}"`,
    `"${r.linkOc || ''}"`,
    `"${r.linkCotizacion || ''}"`,
    `"${r.linkRemito || ''}"`
  ]);

  const csvContent = [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
