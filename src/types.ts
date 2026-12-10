export interface OtrRecord {
  id: string;
  cliente: string;
  envio?: string; // Lote de envío (e.g. E1, E2, E3...)
  fechaIngreso: string;
  remitoIngreso: string;
  marca: string;
  medida: string;
  serie: string;
  solped: string;
  disenioRecauchaje: string;
  disenioNeumatico: string;
  tipo: string;
  cantLote: string;
  nroInterno: string;
  nCotizacion: string;
  fit?: string; // Fecha Inicio de Trabajo (FIT)
  trabajoRealizar: string;
  estado: string; // 'ENTREGADO' | 'PLANTA' | 'BAJA'
  estadoRaw?: string; // Exact raw ESTADO value from Google Sheets for lossless Excel diffing
  fechaComprometida: string;
  fechaTT: string;
  controlEntrega: string;
  remitoSalida: string;
  fechaRetiro: string;
  precio: number;
  precioFormatted: string;
  oc: string;
  factura: string;
  fechaFactura: string;
  hess: string;
  // Digital document links
  linkFactura?: string;
  linkOc?: string;
  linkCotizacion?: string;
  linkRemito?: string;
  // Calculated metric fields
  diasProceso: number | null;
  diasRetiro: number | null;
  diasAtraso: number | null;
  periodoYear: number | null;
  periodoMonth: string | null;
}

export interface OperationsKPIs {
  diasPromedioProceso: number;
  diasPromedioRetiro: number;
  diasPromedioAtraso: number;
  enProceso: number;
  totalOperaciones: number;
}

export interface ManagementKPIs {
  facturacionTotal: number;
  totalNeumaticos: number;
  totalTrabajos: number;
  entregados: number;
  pendientes: number;
  bajas: number;
}

export interface FilterState {
  cliente: string;
  marca: string;
  estado: string;
  trabajo: string;
  periodo: string; // backwards compatibility
  periodos?: string[]; // multi-select year filter, e.g. ['2025', '2026']
  selectedYears?: string[]; // alias for multi-select year filter
  search: string;
}
