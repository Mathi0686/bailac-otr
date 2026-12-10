import React, { useEffect, useRef, useState, useMemo } from 'react';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  LineController,
  Title,
  Tooltip,
  Legend,
  ArcElement,
  BarController,
  DoughnutController,
  Filler,
} from 'chart.js';
import {
  Clock,
  Truck,
  AlertTriangle,
  Layers,
  Filter,
  Search,
  Eye,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  TrendingUp,
  PlusCircle,
  Calendar,
  X,
  FileSpreadsheet,
} from 'lucide-react';
import { OtrRecord, FilterState } from '../types';
import {
  calculateOperationsKPIs,
  filterRecords,
  compareDateValues,
  parseFechaSegura,
  formatCurrency,
  MANUAL_EDIT_ENABLED,
} from '../services/dataService';
import { DateValueBadge } from './DateBadge';
import { ExportEnvioModal } from './ExportEnvioModal';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  PointElement,
  LineElement,
  LineController,
  ArcElement,
  BarController,
  DoughnutController,
  Title,
  Tooltip,
  Legend,
  Filler
);

interface OperationsViewProps {
  records: OtrRecord[];
  onSelectRecord: (record: OtrRecord) => void;
  onOpenCreateRecord: () => void;
  tvMode: boolean;
  manualEditEnabled?: boolean;
}

export const OperationsView: React.FC<OperationsViewProps> = ({
  records,
  onSelectRecord,
  onOpenCreateRecord,
  tvMode,
  manualEditEnabled = MANUAL_EDIT_ENABLED,
}) => {
  // Current calendar year (e.g. 2026)
  const currentCalendarYear = useMemo(() => new Date().getFullYear().toString(), []);

  // Available year periods extracted from records
  const periodosList = useMemo(() => {
    const years = new Set<string>();
    records.forEach((r) => {
      if (r.periodoYear) years.add(r.periodoYear.toString());
    });
    return Array.from(years).sort().reverse();
  }, [records]);

  // Default year: current calendar year if present in records, otherwise latest available year
  const defaultYear = useMemo(() => {
    if (periodosList.includes(currentCalendarYear)) return currentCalendarYear;
    return periodosList[0] || currentCalendarYear;
  }, [periodosList, currentCalendarYear]);

  // Filters: default selected year is the current calendar year (no "Todos")
  const [selectedYears, setSelectedYears] = useState<string[]>([currentCalendarYear]);

  // Synchronize if periodosList updates and selectedYears is empty or needs fallback
  useEffect(() => {
    if (periodosList.length > 0 && selectedYears.length === 0) {
      setSelectedYears([defaultYear]);
    }
  }, [periodosList, defaultYear, selectedYears.length]);

  const [clienteFilter, setClienteFilter] = useState('ALL');
  const [tableClientTab, setTableClientTab] = useState<string>('ALL');
  const [marcaFilter, setMarcaFilter] = useState('ALL');
  const [estadoFilter, setEstadoFilter] = useState('ALL');
  const [trabajoFilter, setTrabajoFilter] = useState('ALL');
  const [tableSearchTerm, setTableSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = tvMode ? 12 : 30;
  const [isExportEnvioOpen, setIsExportEnvioOpen] = useState(false);
  const [showEnProcesoTooltip, setShowEnProcesoTooltip] = useState(false);
  const enProcesoTooltipTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const [showFiltersPanel, setShowFiltersPanel] = useState(false);
  const [showYearPopover, setShowYearPopover] = useState(false);
  const yearPopoverRef = useRef<HTMLDivElement | null>(null);

  type TableSortField =
    | 'envio'
    | 'cliente'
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
    | 'precio'
    | 'oc'
    | 'factura'
    | 'fechaFactura'
    | 'hess'
    | 'estado';

  const [sortField, setSortField] = useState<TableSortField>('fechaIngreso');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');

  // Refs y estado para scroll horizontal mejorado (barra superior sincronizada + drag-to-pan + botones)
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const topScrollRef = useRef<HTMLDivElement | null>(null);
  const isSyncingScrollRef = useRef(false);
  const dragScrollStateRef = useRef<{
    active: boolean;
    startX: number;
    startScrollLeft: number;
    didDrag: boolean;
  }>({ active: false, startX: 0, startScrollLeft: 0, didDrag: false });
  const suppressNextRowClickRef = useRef(false);
  const [tableScrollWidth, setTableScrollWidth] = useState(0);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  // Sincronizar pestaña de tabla si se cambia el filtro global de cliente
  useEffect(() => {
    setTableClientTab(clienteFilter);
  }, [clienteFilter]);

  // Cerrar popover de años al hacer clic fuera o presionar Escape
  useEffect(() => {
    if (!showYearPopover) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (yearPopoverRef.current && !yearPopoverRef.current.contains(e.target as Node)) {
        setShowYearPopover(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowYearPopover(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showYearPopover]);

  const handleEnProcesoMouseEnter = () => {
    if (enProcesoTooltipTimeoutRef.current) {
      clearTimeout(enProcesoTooltipTimeoutRef.current);
    }
    setShowEnProcesoTooltip(true);
  };

  const handleEnProcesoMouseLeave = () => {
    enProcesoTooltipTimeoutRef.current = setTimeout(() => {
      setShowEnProcesoTooltip(false);
    }, 200);
  };

  // Available filter options extracted from dataset
  const clientesList = useMemo(() => {
    const set = new Set<string>();
    records.forEach((r) => r.cliente && set.add(r.cliente));
    return Array.from(set).sort();
  }, [records]);

  const marcasList = useMemo(() => {
    const set = new Set<string>();
    records.forEach((r) => r.marca && set.add(r.marca));
    return Array.from(set).sort();
  }, [records]);

  const trabajosList = useMemo(() => {
    const set = new Set<string>();
    records.forEach((r) => {
      if (r.trabajoRealizar) {
        if (r.trabajoRealizar.toUpperCase().includes('REPAR')) set.add('REPARACION');
        else if (r.trabajoRealizar.toUpperCase().includes('RECUPERADO')) set.add('RECUPERADO');
        else if (r.trabajoRealizar.toUpperCase().includes('RECAUCH')) set.add('RECAUCHAJE');
        else if (r.trabajoRealizar.toUpperCase().includes('RECAP')) set.add('RECAPADO');
        else if (r.trabajoRealizar.toUpperCase().includes('BAJA')) set.add('BAJA');
        else set.add(r.trabajoRealizar);
      }
    });
    return Array.from(set).sort();
  }, [records]);

  // Filtered records
  const filters: FilterState = useMemo(
    () => ({
      cliente: clienteFilter,
      marca: marcaFilter,
      estado: estadoFilter,
      trabajo: trabajoFilter,
      periodo: selectedYears.length === 1 ? selectedYears[0] : 'ALL',
      periodos: selectedYears.length > 0 ? selectedYears : undefined,
      selectedYears: selectedYears.length > 0 ? selectedYears : undefined,
      search: tableSearchTerm,
    }),
    [clienteFilter, marcaFilter, estadoFilter, trabajoFilter, selectedYears, tableSearchTerm]
  );

  const filteredRecords = useMemo(() => filterRecords(records, filters), [records, filters]);
  const kpis = useMemo(() => calculateOperationsKPIs(filteredRecords), [filteredRecords]);
  const enProcesoRecords = useMemo(() => {
    return filteredRecords.filter((r) => r.estado === 'PLANTA');
  }, [filteredRecords]);

  // Reset page when filter or client tab changes
  useEffect(() => {
    setCurrentPage(1);
  }, [clienteFilter, tableClientTab, marcaFilter, estadoFilter, trabajoFilter, selectedYears, tableSearchTerm]);

  // Chart Canvas Refs (Rediseño TV de Planta)
  const chartEvolucionMensualRef = useRef<HTMLCanvasElement | null>(null);
  const chartTiemposTrabajoRef = useRef<HTMLCanvasElement | null>(null);
  const chartEstadoActivoRef = useRef<HTMLCanvasElement | null>(null);
  const chartUnidadesPlantaClienteRef = useRef<HTMLCanvasElement | null>(null);

  const chartEvolucionMensualInstance = useRef<ChartJS | null>(null);
  const chartTiemposTrabajoInstance = useRef<ChartJS | null>(null);
  const chartEstadoActivoInstance = useRef<ChartJS | null>(null);
  const chartUnidadesPlantaClienteInstance = useRef<ChartJS | null>(null);

  // Month labels for 12 months
  const MONTH_LABELS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const MONTH_FULL = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
  ];

  // Helper to get month index (0 to 11) from record safely ignoring date text tokens
  const getRecordMonthIndex = (r: OtrRecord): number | null => {
    if (r.periodoMonth) {
      const parts = r.periodoMonth.split('-');
      if (parts.length === 2) {
        const m = parseInt(parts[1], 10) - 1;
        if (!isNaN(m) && m >= 0 && m <= 11) return m;
      }
    }
    for (const candidate of [r.fechaIngreso, r.fit, r.fechaTT, r.fechaFactura]) {
      const parsed = parseFechaSegura(candidate);
      if (parsed.tipo === 'fecha') {
        return parsed.date.getMonth();
      }
    }
    return null;
  };

  // 1. Data for Gráfico Principal Superior: "Evolución Mensual de Trabajos (Ene - Dic)"
  const evolucionMensualData = useMemo(() => {
    const allYears = Array.from(
      new Set(records.map((r) => r.periodoYear).filter(Boolean) as number[])
    ).sort((a, b) => b - a);

    const activeYear = allYears[0] || 2026;
    const targetYears = selectedYears.length > 0
      ? allYears.filter((y) => selectedYears.includes(y.toString()))
      : allYears;

    const currentYear = targetYears.includes(activeYear) ? activeYear : (targetYears[0] || activeYear);

    const yearMaps: Record<number, number[]> = {};
    targetYears.forEach((y) => {
      yearMaps[y] = new Array(12).fill(0);
    });

    records.forEach((r) => {
      if (clienteFilter !== 'ALL' && r.cliente !== clienteFilter) return;
      if (marcaFilter !== 'ALL' && r.marca !== marcaFilter) return;
      if (estadoFilter !== 'ALL' && r.estado !== estadoFilter) return;
      if (trabajoFilter !== 'ALL' && !r.trabajoRealizar.toUpperCase().includes(trabajoFilter.toUpperCase())) return;
      if (tableSearchTerm) {
        const q = tableSearchTerm.toLowerCase();
        const match =
          r.serie.toLowerCase().includes(q) ||
          r.nroInterno.toLowerCase().includes(q) ||
          r.cliente.toLowerCase().includes(q) ||
          r.remitoIngreso.toLowerCase().includes(q);
        if (!match) return;
      }

      const y = r.periodoYear;
      if (y && yearMaps[y]) {
        const m = getRecordMonthIndex(r);
        if (m !== null) {
          yearMaps[y][m]++;
        }
      }
    });

    const datasets = targetYears.map((y, idx) => {
      const isCurrent = y === currentYear;
      if (isCurrent) {
        return {
          label: `${y} (Año Actual)`,
          data: yearMaps[y],
          borderColor: '#F97316',
          backgroundColor: 'rgba(249, 115, 22, 0.08)',
          borderWidth: 3.5,
          pointRadius: 5,
          pointHoverRadius: 8,
          pointBackgroundColor: '#F97316',
          pointBorderColor: '#FFFFFF',
          pointBorderWidth: 2,
          fill: true,
          tension: 0.35,
          order: 1,
        };
      } else {
        const grayPalette = ['#64748B', '#94A3B8', '#CBD5E1'];
        const grayColor = grayPalette[idx % grayPalette.length];
        return {
          label: `${y}`,
          data: yearMaps[y],
          borderColor: grayColor,
          backgroundColor: 'transparent',
          borderWidth: 2,
          borderDash: [5, 5],
          pointRadius: 3.5,
          pointHoverRadius: 6,
          pointBackgroundColor: grayColor,
          pointBorderColor: '#FFFFFF',
          pointBorderWidth: 1.5,
          fill: false,
          tension: 0.35,
          order: 2 + idx,
        };
      }
    });

    return { labels: MONTH_LABELS, datasets, currentYear };
  }, [records, selectedYears, clienteFilter, marcaFilter, estadoFilter, trabajoFilter, tableSearchTerm]);

  // 2. Data for Gráfico Inferior 1: "Tiempos Promedio por Tipo de Trabajo" (Barras horizontales: Reparación, Recauchaje, L4/L5)
  const tiemposTrabajoChartData = useMemo(() => {
    const map: Record<string, { totalDays: number; count: number }> = {
      'Reparación': { totalDays: 0, count: 0 },
      'Recauchaje': { totalDays: 0, count: 0 },
      'Recuperado L4': { totalDays: 0, count: 0 },
      'Recuperado L5': { totalDays: 0, count: 0 },
    };

    filteredRecords.forEach((r) => {
      if (r.diasProceso !== null && r.diasProceso >= 0) {
        const t = (r.trabajoRealizar || '').toUpperCase();
        if (t.includes('L5')) {
          map['Recuperado L5'].totalDays += r.diasProceso;
          map['Recuperado L5'].count++;
        } else if (t.includes('L4')) {
          map['Recuperado L4'].totalDays += r.diasProceso;
          map['Recuperado L4'].count++;
        } else if (t.includes('RECAUCH') || t.includes('RECAP')) {
          map['Recauchaje'].totalDays += r.diasProceso;
          map['Recauchaje'].count++;
        } else if (t.includes('REPAR')) {
          map['Reparación'].totalDays += r.diasProceso;
          map['Reparación'].count++;
        }
      }
    });

    const labels = Object.keys(map).filter((k) => map[k].count > 0);
    const data = labels.map((k) => Math.round(map[k].totalDays / Math.max(1, map[k].count)));
    return { labels, data };
  }, [filteredRecords]);

  // 3. Data for Gráfico Inferior 2: "Estado de Trabajos Activos" (Distribución En Planta, Entregados, Bajas)
  const estadoTrabajosActivosData = useMemo(() => {
    const counts = { PLANTA: 0, ENTREGADO: 0, BAJA: 0 };
    filteredRecords.forEach((r) => {
      const e = (r.estado || '').toUpperCase();
      if (e === 'PLANTA') counts.PLANTA++;
      else if (e === 'BAJA') counts.BAJA++;
      else counts.ENTREGADO++;
    });
    return {
      labels: ['En Planta', 'Entregados', 'Bajas'],
      data: [counts.PLANTA, counts.ENTREGADO, counts.BAJA],
      colors: ['#F97316', '#0F766E', '#EF4444'],
      counts,
    };
  }, [filteredRecords]);

  // 4. Data for Gráfico Inferior 3: "Unidades en Planta por Cliente / Faena" (Barras horizontales ordenadas por volumen)
  const unidadesPlantaPorClienteData = useMemo(() => {
    const map: Record<string, number> = {};
    filteredRecords.forEach((r) => {
      const e = (r.estado || '').toUpperCase();
      if (e === 'PLANTA' && r.cliente) {
        map[r.cliente] = (map[r.cliente] || 0) + 1;
      }
    });

    const sorted = Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 7);
    const labels = sorted.map(([k]) => k);
    const data = sorted.map(([, v]) => v);
    return {
      labels,
      data,
      totalEnPlanta: Object.values(map).reduce((a, b) => a + b, 0),
    };
  }, [filteredRecords]);

  // Initialize and update Chart.js instances
  useEffect(() => {
    // 1. Gráfico Superior: Evolución Mensual de Trabajos (Line Chart)
    if (chartEvolucionMensualRef.current) {
      chartEvolucionMensualInstance.current?.destroy();
      chartEvolucionMensualInstance.current = new ChartJS(chartEvolucionMensualRef.current, {
        type: 'line',
        data: {
          labels: evolucionMensualData.labels,
          datasets: evolucionMensualData.datasets,
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: {
            mode: 'index',
            intersect: false,
          },
          plugins: {
            legend: {
              position: 'top',
              align: 'end',
              labels: {
                boxWidth: 12,
                boxHeight: 3,
                usePointStyle: false,
                font: { family: 'Plus Jakarta Sans', size: 11, weight: 'bold' },
                padding: 14,
              },
            },
            tooltip: {
              callbacks: {
                title: (items) => {
                  const idx = items[0]?.dataIndex ?? 0;
                  return `${MONTH_FULL[idx] || ''} - Trabajos Procesados`;
                },
                label: (ctx) => {
                  const idx = ctx.dataIndex;
                  const dataArr = (ctx.dataset.data as number[]) || [];
                  const individualVal = ctx.parsed.y;
                  const ytdVal = dataArr.slice(0, idx + 1).reduce((acc, v) => acc + (v || 0), 0);
                  return ` ${ctx.dataset.label}: ${individualVal} uds | Acumulado YTD: ${ytdVal} uds`;
                },
              },
            },
          },
          scales: {
            x: {
              grid: { color: '#f1f5f9' },
              ticks: { font: { family: 'Plus Jakarta Sans', size: 11, weight: 'bold' } },
            },
            y: {
              beginAtZero: true,
              grid: { color: '#f1f5f9' },
              ticks: {
                precision: 0,
                font: { family: 'Plus Jakarta Sans', size: 10 },
              },
              title: {
                display: true,
                text: 'Cantidad de Trabajos',
                font: { family: 'Plus Jakarta Sans', size: 11, weight: 'bold' },
                color: '#64748B',
              },
            },
          },
        },
      });
    }

    // 2. Gráfico Secundario 1: Tiempos Promedio por Tipo de Trabajo (Ultra-Compact Horizontal Bar)
    if (chartTiemposTrabajoRef.current) {
      chartTiemposTrabajoInstance.current?.destroy();
      chartTiemposTrabajoInstance.current = new ChartJS(chartTiemposTrabajoRef.current, {
        type: 'bar',
        data: {
          labels: tiemposTrabajoChartData.labels,
          datasets: [
            {
              label: 'Días Promedio',
              data: tiemposTrabajoChartData.data,
              backgroundColor: '#F97316',
              borderRadius: 3,
              barThickness: 9,
            },
          ],
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: (ctx) => ` ${ctx.parsed.x} días promedio de proceso`,
              },
            },
          },
          scales: {
            x: {
              grid: { color: '#f1f5f9' },
              ticks: { maxTicksLimit: 4, font: { family: 'Plus Jakarta Sans', size: 9 } },
            },
            y: {
              grid: { display: false },
              ticks: { font: { family: 'Plus Jakarta Sans', size: 9, weight: 'bold' } },
            },
          },
        },
      });
    }

    // 3. Gráfico Secundario 2: Estado de Trabajos Activos (Ultra-Compact Doughnut)
    if (chartEstadoActivoRef.current) {
      chartEstadoActivoInstance.current?.destroy();
      chartEstadoActivoInstance.current = new ChartJS(chartEstadoActivoRef.current, {
        type: 'doughnut',
        data: {
          labels: estadoTrabajosActivosData.labels,
          datasets: [
            {
              data: estadoTrabajosActivosData.data,
              backgroundColor: estadoTrabajosActivosData.colors,
              borderWidth: 1.5,
              borderColor: '#ffffff',
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '64%',
          plugins: {
            legend: {
              position: 'right',
              labels: {
                boxWidth: 7,
                padding: 5,
                font: { family: 'Plus Jakarta Sans', size: 9.5, weight: 'bold' },
              },
            },
            tooltip: {
              callbacks: {
                label: (ctx) => ` ${ctx.label}: ${ctx.parsed} neumáticos`,
              },
            },
          },
        },
      });
    }

    // 4. Gráfico Secundario 3: Unidades en Planta por Cliente / Faena (Ultra-Compact Horizontal Bar)
    if (chartUnidadesPlantaClienteRef.current) {
      chartUnidadesPlantaClienteInstance.current?.destroy();
      chartUnidadesPlantaClienteInstance.current = new ChartJS(chartUnidadesPlantaClienteRef.current, {
        type: 'bar',
        data: {
          labels: unidadesPlantaPorClienteData.labels,
          datasets: [
            {
              label: 'Unidades en Planta',
              data: unidadesPlantaPorClienteData.data,
              backgroundColor: '#0F172A',
              borderRadius: 3,
              barThickness: 9,
            },
          ],
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: (ctx) => ` ${ctx.parsed.x} neumáticos en planta`,
              },
            },
          },
          scales: {
            x: {
              beginAtZero: true,
              grid: { color: '#f1f5f9' },
              ticks: { precision: 0, maxTicksLimit: 4, font: { family: 'Plus Jakarta Sans', size: 9 } },
            },
            y: {
              grid: { display: false },
              ticks: { font: { family: 'Plus Jakarta Sans', size: 9, weight: 'bold' } },
            },
          },
        },
      });
    }

    return () => {
      chartEvolucionMensualInstance.current?.destroy();
      chartTiemposTrabajoInstance.current?.destroy();
      chartEstadoActivoInstance.current?.destroy();
      chartUnidadesPlantaClienteInstance.current?.destroy();
    };
  }, [evolucionMensualData, tiemposTrabajoChartData, estadoTrabajosActivosData, unidadesPlantaPorClienteData]);

  // Pestañas por cliente estilo Excel (SOLO clientes con al menos 1 neumático activo en los filtros)
  const tableClientTabs = useMemo(() => {
    const priorityOrder = ['CERRO VANGUARDIA', 'VELADERO', 'NEUMATICOS PIOLI'];
    const countMap = new Map<string, number>();

    filteredRecords.forEach((r) => {
      const cli = (r.cliente || '').trim();
      if (!cli) return;
      countMap.set(cli, (countMap.get(cli) || 0) + 1);
    });

    const activeClients = Array.from(countMap.entries())
      .filter(([, count]) => count > 0)
      .map(([cliente]) => cliente)
      .sort((a, b) => {
        const ia = priorityOrder.indexOf(a.toUpperCase());
        const ib = priorityOrder.indexOf(b.toUpperCase());
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return a.localeCompare(b);
      });

    return activeClients.map((cliente) => ({
      cliente,
      count: countMap.get(cliente) || 0,
    }));
  }, [filteredRecords]);

  // Si la pestaña seleccionada se queda sin registros tras cambiar filtros/año, volver a "Todos"
  useEffect(() => {
    if (
      tableClientTab !== 'ALL' &&
      !tableClientTabs.some((t) => t.cliente === tableClientTab)
    ) {
      setTableClientTab('ALL');
    }
  }, [tableClientTab, tableClientTabs]);

  const activeTableClient = clienteFilter !== 'ALL' ? clienteFilter : tableClientTab;

  const handleSelectTableClientTab = (tabValue: string) => {
    if (clienteFilter !== 'ALL' && tabValue !== clienteFilter) {
      setClienteFilter('ALL');
    }
    setTableClientTab(tabValue);
    setCurrentPage(1);
  };

  const DATE_SORT_FIELDS = new Set<TableSortField>([
    'fechaIngreso',
    'fit',
    'fechaComprometida',
    'fechaTT',
    'fechaRetiro',
    'fechaFactura',
  ]);

  const SORT_FIELD_LABELS: Record<TableSortField, string> = {
    envio: 'Envío',
    cliente: 'Cliente',
    fechaIngreso: 'Fecha Ingreso',
    remitoIngreso: 'Remito Ingreso',
    marca: 'Marca',
    medida: 'Medida',
    serie: 'Serie',
    trabajoRealizar: 'Trabajo a Realizar',
    nCotizacion: 'N° Cotización',
    fit: 'FIT',
    fechaComprometida: 'F. Comprometida',
    fechaTT: 'Fecha TT',
    controlEntrega: 'Control Entrega',
    solped: 'SOLPED',
    remitoSalida: 'Remito Entrega',
    fechaRetiro: 'Fecha Retiro',
    precio: 'Precio',
    oc: 'O. C.',
    factura: 'Factura',
    fechaFactura: 'Fecha Factura',
    hess: 'HES',
    estado: 'Estado',
  };

  const handleSortColumn = (field: TableSortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDirection(DATE_SORT_FIELDS.has(field) || field === 'precio' ? 'desc' : 'asc');
    }
    setCurrentPage(1);
  };

  // Filtrar por pestaña de cliente activa y ordenar según la columna elegida (por defecto: Fecha Ingreso descendente)
  const sortedMonitoringRecords = useMemo(() => {
    const base =
      activeTableClient === 'ALL'
        ? filteredRecords
        : filteredRecords.filter((r) => r.cliente === activeTableClient);

    return [...base].sort((a, b) => {
      if (DATE_SORT_FIELDS.has(sortField)) {
        const cmp = compareDateValues((a as any)[sortField], (b as any)[sortField], sortDirection);
        if (cmp !== 0) return cmp;
      } else if (sortField === 'precio') {
        const va = Number(a.precio) || 0;
        const vb = Number(b.precio) || 0;
        if (va !== vb) return sortDirection === 'desc' ? vb - va : va - vb;
      } else {
        const sa = String((a as any)[sortField] || '').trim();
        const sb = String((b as any)[sortField] || '').trim();
        if (!sa && sb) return 1;
        if (sa && !sb) return -1;
        if (sa || sb) {
          const cmp = sa.localeCompare(sb, undefined, { numeric: true, sensitivity: 'base' });
          if (cmp !== 0) return sortDirection === 'desc' ? -cmp : cmp;
        }
      }
      // Desempate estable: más recientes primero por Fecha de Ingreso
      const fallbackDate = compareDateValues(a.fechaIngreso, b.fechaIngreso, 'desc');
      if (fallbackDate !== 0) return fallbackDate;
      return (b.serie || b.id).localeCompare(a.serie || a.id);
    });
  }, [filteredRecords, activeTableClient, sortField, sortDirection]);

  // Pagination for high density Excel-style table
  const totalPages = Math.max(1, Math.ceil(sortedMonitoringRecords.length / pageSize));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const paginatedRecords = useMemo(() => {
    const start = (safeCurrentPage - 1) * pageSize;
    return sortedMonitoringRecords.slice(start, start + pageSize);
  }, [sortedMonitoringRecords, safeCurrentPage, pageSize]);

  const showClienteColumn = activeTableClient === 'ALL';
  const showEnvioColumn = activeTableClient !== 'NEUMATICOS PIOLI';

  // Actualizar estado y ancho del scroll horizontal sincronizado
  const updateHorizontalScrollMetrics = () => {
    const el = tableScrollRef.current;
    if (!el) return;
    setTableScrollWidth(el.scrollWidth);
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  };

  useEffect(() => {
    const raf = requestAnimationFrame(updateHorizontalScrollMetrics);
    window.addEventListener('resize', updateHorizontalScrollMetrics);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', updateHorizontalScrollMetrics);
    };
  }, [paginatedRecords, showClienteColumn, showEnvioColumn, tvMode]);

  const handleTableScroll = () => {
    const tableEl = tableScrollRef.current;
    const topEl = topScrollRef.current;
    if (!tableEl) return;
    updateHorizontalScrollMetrics();
    if (topEl && !isSyncingScrollRef.current) {
      isSyncingScrollRef.current = true;
      topEl.scrollLeft = tableEl.scrollLeft;
      requestAnimationFrame(() => {
        isSyncingScrollRef.current = false;
      });
    }
  };

  const handleTopScrollbarScroll = () => {
    const tableEl = tableScrollRef.current;
    const topEl = topScrollRef.current;
    if (!tableEl || !topEl || isSyncingScrollRef.current) return;
    isSyncingScrollRef.current = true;
    tableEl.scrollLeft = topEl.scrollLeft;
    updateHorizontalScrollMetrics();
    requestAnimationFrame(() => {
      isSyncingScrollRef.current = false;
    });
  };

  const scrollTableHorizontally = (deltaX: number) => {
    const el = tableScrollRef.current;
    if (!el) return;
    el.scrollBy({ left: deltaX, behavior: 'smooth' });
  };

  const handleTableMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('a, button, input, select, th')) return;
    const el = tableScrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    dragScrollStateRef.current = {
      active: true,
      startX: e.clientX,
      startScrollLeft: el.scrollLeft,
      didDrag: false,
    };
  };

  const handleTableMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const st = dragScrollStateRef.current;
    const el = tableScrollRef.current;
    if (!st.active || !el) return;
    const dx = e.clientX - st.startX;
    if (Math.abs(dx) > 6) {
      st.didDrag = true;
    }
    if (st.didDrag) {
      el.scrollLeft = st.startScrollLeft - dx;
    }
  };

  const handleTableMouseUpOrLeave = () => {
    if (dragScrollStateRef.current.didDrag) {
      suppressNextRowClickRef.current = true;
      setTimeout(() => {
        suppressNextRowClickRef.current = false;
      }, 60);
    }
    dragScrollStateRef.current.active = false;
    dragScrollStateRef.current.didDrag = false;
  };

  const activeSecondaryFilterCount =
    (clienteFilter !== 'ALL' ? 1 : 0) +
    (marcaFilter !== 'ALL' ? 1 : 0) +
    (estadoFilter !== 'ALL' ? 1 : 0) +
    (trabajoFilter !== 'ALL' ? 1 : 0);

  const hasNonDefaultFilters =
    selectedYears.length !== 1 ||
    selectedYears[0] !== defaultYear ||
    activeSecondaryFilterCount > 0 ||
    Boolean(tableSearchTerm);

  const selectedYearsSummary = useMemo(() => {
    const sorted = [...selectedYears].sort().reverse();
    if (sorted.length === 0) return defaultYear;
    if (sorted.length === 1) {
      return sorted[0] === currentCalendarYear ? `${sorted[0]} (Actual)` : sorted[0];
    }
    if (periodosList.length > 0 && sorted.length === periodosList.length) {
      return `Todos (${sorted.length})`;
    }
    if (sorted.length <= 2) {
      return sorted.join(', ');
    }
    return `${sorted.length} años (${sorted[0]}…)`;
  }, [selectedYears, defaultYear, currentCalendarYear, periodosList.length]);

  const resetAllOperationalFilters = () => {
    setSelectedYears([defaultYear]);
    setClienteFilter('ALL');
    setMarcaFilter('ALL');
    setEstadoFilter('ALL');
    setTrabajoFilter('ALL');
    setTableSearchTerm('');
  };

  return (
    <div className={`space-y-4 ${tvMode ? 'tv-active' : ''}`}>
      {/* Barra Compacta de Filtros con Selector de Años Popover y Panel Colapsable */}
      {!tvMode && (
        <div className="px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {/* Selector Compacto de Años (Popover) */}
              <div ref={yearPopoverRef} className="relative">
                <button
                  type="button"
                  onClick={() => setShowYearPopover((prev) => !prev)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                    showYearPopover
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200'
                  }`}
                  title="Seleccionar uno o varios años"
                >
                  <Calendar className={`w-3.5 h-3.5 ${showYearPopover ? 'text-orange-400' : 'text-orange-500'}`} />
                  <span className={showYearPopover ? 'text-slate-300' : 'text-slate-500'}>Año:</span>
                  <span className="font-mono font-bold">{selectedYearsSummary}</span>
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showYearPopover ? 'rotate-180' : ''}`} />
                </button>

                {showYearPopover && (
                  <div className="absolute left-0 top-full mt-1.5 w-72 p-3 bg-white rounded-xl border border-slate-200 shadow-xl z-40">
                    <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-100">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        Períodos ({periodosList.length})
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setSelectedYears([defaultYear])}
                          className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-orange-50 text-orange-700 hover:bg-orange-100"
                        >
                          Actual
                        </button>
                        {periodosList.length >= 3 && (
                          <button
                            type="button"
                            onClick={() => setSelectedYears(periodosList.slice(0, 3))}
                            className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 hover:bg-slate-200"
                          >
                            Últ. 3
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedYears([...periodosList])}
                          className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 hover:bg-slate-200"
                        >
                          Todos
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-1.5 max-h-52 overflow-y-auto">
                      {periodosList.map((p) => {
                        const isSelected = selectedYears.includes(p);
                        const isCurrent = p === currentCalendarYear;
                        return (
                          <button
                            key={p}
                            type="button"
                            onClick={() => {
                              setSelectedYears((prev) => {
                                if (prev.includes(p)) {
                                  const next = prev.filter((y) => y !== p);
                                  return next.length > 0 ? next : [p];
                                }
                                return [...prev, p];
                              });
                            }}
                            className={`px-2 py-1.5 text-xs font-mono font-bold rounded-lg border transition-all text-center ${
                              isSelected
                                ? 'bg-slate-900 text-white border-orange-500 shadow-2xs'
                                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                            title={isCurrent ? `${p} (Año Actual)` : p}
                          >
                            {p}
                            {isCurrent ? '*' : ''}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Botón Colapsable para Filtros Secundarios */}
              <button
                type="button"
                onClick={() => setShowFiltersPanel((prev) => !prev)}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                  showFiltersPanel || activeSecondaryFilterCount > 0
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                <Filter className={`w-3.5 h-3.5 ${showFiltersPanel || activeSecondaryFilterCount > 0 ? 'text-orange-400' : 'text-slate-500'}`} />
                <span>Filtros</span>
                {activeSecondaryFilterCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded bg-orange-500 text-white font-mono text-[10px] font-bold">
                    {activeSecondaryFilterCount}
                  </span>
                )}
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showFiltersPanel ? 'rotate-180' : ''}`} />
              </button>

              {/* Resumen discreto de filtros activos cuando el panel está colapsado */}
              {!showFiltersPanel && activeSecondaryFilterCount > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {clienteFilter !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => setClienteFilter('ALL')}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-orange-50 text-orange-800 border border-orange-200 text-[11px] font-semibold hover:bg-orange-100"
                      title="Quitar filtro de cliente"
                    >
                      <span>{clienteFilter}</span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  {marcaFilter !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => setMarcaFilter('ALL')}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-semibold hover:bg-slate-200"
                      title="Quitar filtro de marca"
                    >
                      <span>{marcaFilter}</span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  {estadoFilter !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => setEstadoFilter('ALL')}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-semibold hover:bg-slate-200"
                      title="Quitar filtro de estado"
                    >
                      <span>{estadoFilter}</span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                  {trabajoFilter !== 'ALL' && (
                    <button
                      type="button"
                      onClick={() => setTrabajoFilter('ALL')}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-semibold hover:bg-slate-200"
                      title="Quitar filtro de trabajo"
                    >
                      <span>{trabajoFilter}</span>
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Acciones derechas */}
            <div className="flex items-center gap-2 shrink-0">
              {hasNonDefaultFilters && (
                <button
                  type="button"
                  onClick={resetAllOperationalFilters}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-900 px-2 py-1"
                >
                  Restablecer
                </button>
              )}

              {manualEditEnabled && (
                <button
                  type="button"
                  onClick={onOpenCreateRecord}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-orange-600 hover:bg-orange-500 rounded-lg shadow-sm transition-all whitespace-nowrap"
                  title="Registrar un nuevo neumático en la base"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  <span>+ Nuevo Registro</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsExportEnvioOpen(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-800 rounded-lg transition-colors whitespace-nowrap shadow-xs"
                title="Exportar lote de envío a Excel (.xlsx)"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                <span className="hidden sm:inline font-bold">Exportar Envío</span>
              </button>
            </div>
          </div>

          {/* Panel Colapsable de Filtros Secundarios */}
          {showFiltersPanel && (
            <div className="mt-2.5 pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Cliente
                </label>
                <select
                  value={clienteFilter}
                  onChange={(e) => setClienteFilter(e.target.value)}
                  className="w-full text-xs font-semibold px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  <option value="ALL">Todos los Clientes ({clientesList.length})</option>
                  {clientesList.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Marca
                </label>
                <select
                  value={marcaFilter}
                  onChange={(e) => setMarcaFilter(e.target.value)}
                  className="w-full text-xs font-semibold px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  <option value="ALL">Todas las Marcas ({marcasList.length})</option>
                  {marcasList.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Estado
                </label>
                <select
                  value={estadoFilter}
                  onChange={(e) => setEstadoFilter(e.target.value)}
                  className="w-full text-xs font-semibold px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  <option value="ALL">Todos los Estados</option>
                  <option value="PLANTA">EN PLANTA (Proceso)</option>
                  <option value="ENTREGADO">ENTREGADO</option>
                  <option value="BAJA">BAJA</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Tipo de Trabajo
                </label>
                <select
                  value={trabajoFilter}
                  onChange={(e) => setTrabajoFilter(e.target.value)}
                  className="w-full text-xs font-semibold px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  <option value="ALL">Todos los Trabajos</option>
                  {trabajosList.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4 KPIs Superiores Compactos con Fórmulas Explicativas */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {/* KPI 1: Días Promedio Proceso */}
        <div className={`${tvMode ? 'p-5' : 'p-3.5'} bg-white rounded-xl border border-slate-200 shadow-sm flex items-center justify-between gap-2`}>
          <div className="min-w-0">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              Días Promedio Proceso
            </span>
            <div className="flex items-baseline gap-1.5 mt-0.5">
              <span className={`font-mono font-extrabold text-slate-900 ${tvMode ? 'text-4xl' : 'text-2xl'}`}>
                {kpis.diasPromedioProceso}
              </span>
              <span className="text-[11px] font-semibold text-slate-500">días</span>
            </div>
            <p className="text-[9.5px] text-slate-400 font-medium mt-0.5 truncate" title="Calculado: FECHA_TT vs FIT (Filtro estricto: requiere FIT)">
              FECHA_TT vs FIT (requiere FIT)
            </p>
          </div>
          <div className={`${tvMode ? 'w-12 h-12' : 'w-10 h-10'} rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center shrink-0`}>
            <Clock className={tvMode ? 'w-6 h-6' : 'w-5 h-5'} />
          </div>
        </div>

        {/* KPI 2: Días Promedio Retiro */}
        <div className={`${tvMode ? 'p-5' : 'p-3.5'} bg-white rounded-xl border border-slate-200 shadow-sm flex items-center justify-between gap-2`}>
          <div className="min-w-0">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              Días Promedio Retiro
            </span>
            <div className="flex items-baseline gap-1.5 mt-0.5">
              <span className={`font-mono font-extrabold text-slate-900 ${tvMode ? 'text-4xl' : 'text-2xl'}`}>
                {kpis.diasPromedioRetiro}
              </span>
              <span className="text-[11px] font-semibold text-slate-500">días</span>
            </div>
            <p className="text-[9.5px] text-slate-400 font-medium mt-0.5 truncate" title="Calculado: FECHA_RETIRO vs FIT (Filtro estricto: requiere ambos)">
              FECHA_RETIRO vs FIT (requiere ambos)
            </p>
          </div>
          <div className={`${tvMode ? 'w-12 h-12' : 'w-10 h-10'} rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0`}>
            <Truck className={tvMode ? 'w-6 h-6' : 'w-5 h-5'} />
          </div>
        </div>

        {/* KPI 3: Días Promedio Atraso */}
        <div className={`${tvMode ? 'p-5' : 'p-3.5'} bg-white rounded-xl border border-slate-200 shadow-sm flex items-center justify-between gap-2`}>
          <div className="min-w-0">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              Días Promedio Atraso
            </span>
            <div className="flex items-baseline gap-1.5 mt-0.5">
              <span
                className={`font-mono font-extrabold ${tvMode ? 'text-4xl' : 'text-2xl'} ${
                  kpis.diasPromedioAtraso > 0 ? 'text-red-600' : 'text-emerald-600'
                }`}
              >
                {kpis.diasPromedioAtraso}
              </span>
              <span className="text-[11px] font-semibold text-slate-500">días</span>
            </div>
            <p className="text-[9.5px] text-slate-400 font-medium mt-0.5 truncate" title="Calculado: Fecha Comprometida vs FTT / Término">
              F. Comprometida vs FTT / Término
            </p>
          </div>
          <div
            className={`${tvMode ? 'w-12 h-12' : 'w-10 h-10'} rounded-xl flex items-center justify-center shrink-0 ${
              kpis.diasPromedioAtraso > 0 ? 'bg-red-50 text-red-600' : 'bg-emerald-50 text-emerald-600'
            }`}
          >
            <AlertTriangle className={tvMode ? 'w-6 h-6' : 'w-5 h-5'} />
          </div>
        </div>

        {/* KPI 4: En Proceso (con Tooltip Interactivo al pasar el cursor) */}
        <div
          className={`relative ${tvMode ? 'p-5' : 'p-3.5'} bg-white rounded-xl border border-slate-200 shadow-sm flex items-center justify-between gap-2 cursor-pointer hover:border-amber-400 hover:shadow-md transition-all group`}
          onMouseEnter={handleEnProcesoMouseEnter}
          onMouseLeave={handleEnProcesoMouseLeave}
          onClick={() => setShowEnProcesoTooltip((prev) => !prev)}
          title="Pasa el mouse o haz clic para ver la lista de neumáticos en proceso"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider truncate">
                En Proceso (Planta)
              </span>
              <span className="text-[9px] text-amber-700 bg-amber-50 px-1.5 py-0.2 rounded font-bold border border-amber-200 flex items-center gap-0.5 shadow-2xs shrink-0">
                <Eye className="w-2.5 h-2.5 text-amber-600" /> Hover
              </span>
            </div>
            <div className="flex items-baseline gap-1.5 mt-0.5">
              <span className={`font-mono font-extrabold text-orange-600 ${tvMode ? 'text-4xl' : 'text-2xl'}`}>
                {kpis.enProceso}
              </span>
              <span className="text-[11px] font-semibold text-slate-500">
                / {kpis.totalOperaciones} total
              </span>
            </div>
            <p className="text-[9.5px] text-slate-400 font-medium mt-0.5 truncate" title="Calculado: Total unidades activas con estado PLANTA">
              Unidades activas en PLANTA
            </p>
          </div>
          <div className={`${tvMode ? 'w-12 h-12' : 'w-10 h-10'} rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform shadow-2xs`}>
            <Layers className={tvMode ? 'w-6 h-6' : 'w-5 h-5'} />
          </div>

          {/* Tooltip Emergente al pasar el mouse */}
          {showEnProcesoTooltip && (
            <div
              className="absolute right-0 top-full mt-2 w-80 sm:w-96 bg-slate-900 text-white rounded-2xl shadow-2xl border border-slate-700 p-4 z-50 animate-fadeIn cursor-default text-left"
              onClick={(e) => e.stopPropagation()}
              onMouseEnter={handleEnProcesoMouseEnter}
              onMouseLeave={handleEnProcesoMouseLeave}
            >
              {/* Top Accent line */}
              <div className="absolute top-0 left-4 right-4 h-1 bg-gradient-to-r from-amber-500 via-orange-500 to-amber-400 rounded-t-full" />

              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-800">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-amber-500/20 text-amber-400 flex items-center justify-center">
                    <Layers className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-white tracking-wide">
                      Neumáticos en Proceso (Planta)
                    </h4>
                    <p className="text-[10px] text-slate-400">
                      Unidades activas pendientes de finalización
                    </p>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 shrink-0">
                  {enProcesoRecords.length} unid.
                </span>
              </div>

              {/* List of items */}
              <div className="mt-2.5 max-h-72 overflow-y-auto space-y-2 pr-1 text-xs">
                {enProcesoRecords.length === 0 ? (
                  <div className="py-6 text-center text-slate-400 text-xs">
                    No hay neumáticos con estado PLANTA actualmente.
                  </div>
                ) : (
                  enProcesoRecords.map((r) => (
                    <div
                      key={r.id}
                      onClick={() => {
                        setShowEnProcesoTooltip(false);
                        onSelectRecord(r);
                      }}
                      className="p-2.5 rounded-xl bg-slate-800/90 hover:bg-slate-750 border border-slate-700/70 hover:border-orange-500/70 cursor-pointer transition-all group/item shadow-2xs"
                      title="Haz clic para ver la ficha completa"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[10px] text-slate-400 font-semibold uppercase">Serie:</span>
                          <span className="font-mono font-bold text-amber-300 text-xs truncate group-hover/item:text-orange-400">
                            {r.serie || 'S/N'}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 text-[10px] text-slate-300 font-mono shrink-0 bg-slate-900/90 px-1.5 py-0.5 rounded border border-slate-700/60">
                          <Calendar className="w-2.5 h-2.5 text-orange-400" />
                          <DateValueBadge value={r.fechaIngreso} />
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 mt-1 text-[11px]">
                        <div className="truncate">
                          <span className="text-slate-400 text-[10px]">Cliente: </span>
                          <span className="font-bold text-white">{r.cliente}</span>
                        </div>
                        {r.medida && (
                          <span className="text-slate-400 font-mono text-[10px] shrink-0">
                            {r.medida}
                          </span>
                        )}
                      </div>

                      {r.trabajoRealizar && (
                        <div className="text-[10px] text-slate-400 mt-1 truncate">
                          <span>Trabajo: </span>
                          <span className="text-slate-300 font-medium">{r.trabajoRealizar}</span>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              {/* Tooltip Footer */}
              <div className="mt-2.5 pt-2 border-t border-slate-800 flex items-center justify-between text-[10px] text-slate-400">
                <span>Haz clic en una fila para ver el detalle</span>
                <span className="font-mono text-amber-400 font-semibold">{enProcesoRecords.length} en planta</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* SECCIÓN DE GRÁFICOS OPERATIVOS: Lineal protagonista 3/4 (9/12) + 3 secundarios discretos 1/4 (3/12) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Gráfico Principal Izquierdo (3/4 = 9/12): Evolución Mensual de Trabajos (Ene - Dic) */}
        <div className="lg:col-span-9 p-4 bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900 flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-orange-500" />
                <span>Evolución Mensual de Trabajos (Ene - Dic)</span>
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Comparativa año a año por mes (Línea naranja {evolucionMensualData.currentYear} vs. años anteriores)
              </p>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold">
              <span className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-orange-50 text-orange-700 border border-orange-200">
                <span className="w-2.5 h-1 bg-orange-500 rounded-full inline-block"></span>
                <span>{evolucionMensualData.currentYear}</span>
              </span>
              <span className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-50 text-slate-600 border border-slate-200">
                <span className="w-2.5 h-0.5 border-t border-dashed border-slate-400 inline-block"></span>
                <span>Anteriores</span>
              </span>
            </div>
          </div>
          <div className="relative flex-1 min-h-[290px] lg:min-h-[340px] w-full">
            <canvas ref={chartEvolucionMensualRef} />
          </div>
        </div>

        {/* Gráficos Secundarios Discretos a la Derecha (1/4 = 3/12) */}
        <div className="lg:col-span-3 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-2.5">
          {/* 1. Tiempos Promedio por Tipo de Trabajo */}
          <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 shadow-2xs flex flex-col justify-between">
            <div className="flex items-center justify-between gap-1 mb-1">
              <h3 className="text-[10.5px] font-bold uppercase tracking-wide text-slate-700 flex items-center gap-1 truncate">
                <Clock className="w-3 h-3 text-orange-500 shrink-0" />
                <span className="truncate">Tiempos Promedio</span>
              </h3>
              <span className="text-[9.5px] text-slate-400 font-mono shrink-0">Días</span>
            </div>
            <div className="relative h-[74px] w-full">
              <canvas ref={chartTiemposTrabajoRef} />
            </div>
          </div>

          {/* 2. Estado de Trabajos Activos */}
          <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 shadow-2xs flex flex-col justify-between">
            <div className="flex items-center justify-between gap-1 mb-1">
              <h3 className="text-[10.5px] font-bold uppercase tracking-wide text-slate-700 flex items-center gap-1 truncate">
                <Layers className="w-3 h-3 text-orange-500 shrink-0" />
                <span className="truncate">Estados</span>
              </h3>
              <span className="text-[9.5px] text-slate-400 font-mono shrink-0">{filteredRecords.length} uds</span>
            </div>
            <div className="relative h-[74px] w-full">
              <canvas ref={chartEstadoActivoRef} />
            </div>
          </div>

          {/* 3. Unidades en Planta por Cliente / Faena */}
          <div className="p-2.5 bg-white rounded-xl border border-slate-200/90 shadow-2xs flex flex-col justify-between">
            <div className="flex items-center justify-between gap-1 mb-1">
              <h3 className="text-[10.5px] font-bold uppercase tracking-wide text-slate-700 flex items-center gap-1 truncate">
                <Truck className="w-3 h-3 text-slate-600 shrink-0" />
                <span className="truncate">En Planta</span>
              </h3>
              <span className="text-[9.5px] font-bold text-orange-600 bg-orange-50 px-1.5 py-0.2 rounded border border-orange-200 shrink-0">
                {unidadesPlantaPorClienteData.totalEnPlanta} taller
              </span>
            </div>
            <div className="relative h-[74px] w-full">
              <canvas ref={chartUnidadesPlantaClienteRef} />
            </div>
          </div>
        </div>
      </div>

      {/* Tabla Operativa de Monitoreo (Formato Excel por Cliente + Ordenamiento Discreto + Scroll Mejorado) */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
        {/* Header Bar de la Tabla con Buscador Dedicado */}
        <div className="p-4 bg-slate-900 text-white flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-white">Tabla Operativa de Monitoreo</h3>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-orange-600/30 text-orange-400 border border-orange-500/30 flex items-center gap-1">
                <span>{sortedMonitoringRecords.length} neumáticos</span>
                <span className="text-slate-400">·</span>
                <span className="text-amber-300 font-semibold">
                  {sortField === 'fechaIngreso' && sortDirection === 'desc'
                    ? 'Más recientes primero'
                    : `${SORT_FIELD_LABELS[sortField]} ${sortDirection === 'desc' ? '↓' : '↑'}`}
                </span>
              </span>
              {(sortField !== 'fechaIngreso' || sortDirection !== 'desc') && (
                <button
                  type="button"
                  onClick={() => {
                    setSortField('fechaIngreso');
                    setSortDirection('desc');
                    setCurrentPage(1);
                  }}
                  className="text-[10px] text-slate-300 hover:text-white underline underline-offset-2"
                  title="Volver al orden por defecto (Fecha de Ingreso más recientes primero)"
                >
                  Restablecer orden
                </button>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              {manualEditEnabled
                ? 'Vista tipo planilla por cliente · Haz clic en cualquier encabezado para ordenar o arrastra horizontalmente para recorrer columnas'
                : 'Vista tipo planilla por cliente · Haz clic en cualquier encabezado para ordenar o en los enlaces azules para abrir documentos'}
            </p>
          </div>

          {/* Buscador Dedicado y Paginación */}
          <div className="flex items-center gap-2 w-full sm:w-auto">
            {!tvMode && (
              <div className="relative flex-1 sm:w-72">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={tableSearchTerm}
                  onChange={(e) => setTableSearchTerm(e.target.value)}
                  placeholder="Buscar por Serie, Remito, OC, Factura..."
                  className="w-full text-xs pl-9 pr-8 py-2 bg-slate-800 text-white placeholder-slate-400 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
                {tableSearchTerm && (
                  <button
                    onClick={() => setTableSearchTerm('')}
                    className="absolute right-2.5 top-2 text-slate-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={safeCurrentPage === 1}
                className="p-1.5 rounded bg-slate-800 text-slate-300 hover:text-white disabled:opacity-30 transition-colors"
                title="Página anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono text-slate-300 px-1.5">
                {safeCurrentPage}/{totalPages}
              </span>
              <button
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={safeCurrentPage === totalPages}
                className="p-1.5 rounded bg-slate-800 text-slate-300 hover:text-white disabled:opacity-30 transition-colors"
                title="Página siguiente"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Barra de Pestañas por Cliente + Controles Discretos de Desplazamiento Horizontal */}
        <div className="bg-slate-100 border-b border-slate-300 px-3 pt-2 flex items-end justify-between gap-2">
          <div className="flex items-end gap-1 overflow-x-auto min-w-0">
            <button
              type="button"
              onClick={() => handleSelectTableClientTab('ALL')}
              className={`px-3.5 py-2 text-xs rounded-t-lg border-x border-t transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                activeTableClient === 'ALL'
                  ? 'bg-white text-slate-900 font-extrabold border-slate-300 border-t-2 border-t-orange-500 -mb-px relative z-10'
                  : 'bg-slate-200/70 text-slate-600 hover:bg-slate-200 hover:text-slate-900 border-transparent font-semibold'
              }`}
            >
              <span>Todos</span>
              <span
                className={`font-mono text-[10px] px-1.5 py-0.2 rounded ${
                  activeTableClient === 'ALL'
                    ? 'bg-orange-100 text-orange-800'
                    : 'bg-slate-300/70 text-slate-700'
                }`}
              >
                {filteredRecords.length}
              </span>
            </button>

            {tableClientTabs.map(({ cliente, count }) => {
              const isActive = activeTableClient === cliente;
              return (
                <button
                  key={cliente}
                  type="button"
                  onClick={() => handleSelectTableClientTab(cliente)}
                  className={`px-3.5 py-2 text-xs rounded-t-lg border-x border-t transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                    isActive
                      ? 'bg-white text-slate-900 font-extrabold border-slate-300 border-t-2 border-t-orange-500 -mb-px relative z-10'
                      : 'bg-slate-200/70 text-slate-600 hover:bg-slate-200 hover:text-slate-900 border-transparent font-semibold'
                  }`}
                >
                  <span>{cliente}</span>
                  <span
                    className={`font-mono text-[10px] px-1.5 py-0.2 rounded ${
                      isActive
                        ? 'bg-orange-100 text-orange-800'
                        : 'bg-slate-300/70 text-slate-700'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {(canScrollLeft || canScrollRight) && (
            <div className="flex items-center gap-1 pb-1.5 shrink-0">
              <button
                type="button"
                onClick={() => scrollTableHorizontally(-360)}
                disabled={!canScrollLeft}
                className="p-1.5 rounded-md border border-orange-300 bg-orange-50 text-orange-700 hover:bg-orange-100 hover:text-orange-900 disabled:opacity-35 disabled:border-slate-300 disabled:bg-white disabled:text-slate-400 transition-colors shadow-2xs"
                title="Desplazar tabla a la izquierda"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => scrollTableHorizontally(360)}
                disabled={!canScrollRight}
                className="p-1.5 rounded-md border border-orange-300 bg-orange-50 text-orange-700 hover:bg-orange-100 hover:text-orange-900 disabled:opacity-35 disabled:border-slate-300 disabled:bg-white disabled:text-slate-400 transition-colors shadow-2xs"
                title="Desplazar tabla a la derecha"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Barra de Scroll Horizontal Superior Sincronizada (más ancha y visible en color naranja) */}
        {(canScrollLeft || canScrollRight) && (
          <div
            ref={topScrollRef}
            onScroll={handleTopScrollbarScroll}
            className="bailac-hscroll overflow-x-auto bg-slate-100 border-b border-slate-300 py-0.5"
            title="Desliza la barra naranja horizontalmente para navegar las columnas"
          >
            <div style={{ width: `${tableScrollWidth}px`, height: '2px' }} />
          </div>
        )}

        {/* Grilla tipo Excel con drag-to-pan y ordenamiento discreto en encabezados */}
        <div
          ref={tableScrollRef}
          onScroll={handleTableScroll}
          onMouseDown={handleTableMouseDown}
          onMouseMove={handleTableMouseMove}
          onMouseUp={handleTableMouseUpOrLeave}
          onMouseLeave={handleTableMouseUpOrLeave}
          className={`bailac-hscroll overflow-auto max-h-[68vh] ${
            canScrollLeft || canScrollRight ? 'cursor-grab active:cursor-grabbing' : ''
          }`}
        >
          <table className="w-full text-left text-xs border-collapse">
            <thead className="sticky top-0 z-20 shadow-2xs">
              <tr className="bg-slate-100 border-b border-slate-300 text-slate-700 font-bold uppercase tracking-wider text-[10.5px]">
                {showEnvioColumn && (
                  <th
                    onClick={() => handleSortColumn('envio')}
                    className={`py-2.5 px-3 whitespace-nowrap border-r border-slate-200 cursor-pointer select-none group/th transition-colors ${
                      sortField === 'envio'
                        ? 'bg-orange-50 text-orange-950 font-extrabold border-orange-200'
                        : 'bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100/70'
                    }`}
                    title="Ordenar por Envío"
                  >
                    <div className="flex items-center gap-1">
                      <span>Envío</span>
                      <span className={`text-[10px] ${sortField === 'envio' ? 'text-orange-600 font-extrabold' : 'opacity-0 group-hover/th:opacity-45'}`}>
                        {sortField === 'envio' ? (sortDirection === 'desc' ? '↓' : '↑') : '↕'}
                      </span>
                    </div>
                  </th>
                )}
                {showClienteColumn && (
                  <th
                    onClick={() => handleSortColumn('cliente')}
                    className={`py-2.5 px-3 whitespace-nowrap border-r border-slate-200 cursor-pointer select-none group/th transition-colors ${
                      sortField === 'cliente'
                        ? 'bg-orange-50 text-orange-950 font-extrabold'
                        : 'hover:bg-slate-200/70'
                    }`}
                    title="Ordenar por Cliente"
                  >
                    <div className="flex items-center gap-1">
                      <span>Cliente</span>
                      <span className={`text-[10px] ${sortField === 'cliente' ? 'text-orange-600 font-extrabold' : 'opacity-0 group-hover/th:opacity-45'}`}>
                        {sortField === 'cliente' ? (sortDirection === 'desc' ? '↓' : '↑') : '↕'}
                      </span>
                    </div>
                  </th>
                )}
                {(
                  [
                    { field: 'fechaIngreso', label: 'Fecha Ingreso', align: 'center' },
                    { field: 'remitoIngreso', label: 'Remito Ingreso', align: 'left' },
                    { field: 'marca', label: 'Marca', align: 'left' },
                    { field: 'medida', label: 'Medida', align: 'left' },
                    { field: 'serie', label: 'Serie', align: 'left' },
                    { field: 'trabajoRealizar', label: 'Trabajo a Realizar', align: 'left' },
                    { field: 'nCotizacion', label: 'N° Cotización', align: 'left' },
                    { field: 'fit', label: 'FIT', align: 'center' },
                    { field: 'fechaComprometida', label: 'F. Comprometida', align: 'center' },
                    { field: 'fechaTT', label: 'Fecha TT', align: 'center' },
                    { field: 'controlEntrega', label: 'Control Entrega', align: 'center' },
                    { field: 'solped', label: 'SOLPED', align: 'left' },
                    { field: 'remitoSalida', label: 'Remito Entrega', align: 'left' },
                    { field: 'fechaRetiro', label: 'Fecha Retiro', align: 'center' },
                    { field: 'precio', label: 'Precio', align: 'right' },
                    { field: 'oc', label: 'O. C.', align: 'left' },
                    { field: 'factura', label: 'Factura', align: 'left' },
                    { field: 'fechaFactura', label: 'Fecha Factura', align: 'center' },
                    { field: 'hess', label: 'HES', align: 'left' },
                    { field: 'estado', label: 'Estado', align: 'center' },
                  ] as const
                ).map((col) => {
                  const isSorted = sortField === col.field;
                  const justifyClass =
                    col.align === 'center'
                      ? 'justify-center'
                      : col.align === 'right'
                      ? 'justify-end'
                      : 'justify-start';
                  return (
                    <th
                      key={col.field}
                      onClick={() => handleSortColumn(col.field)}
                      className={`py-2.5 px-3 whitespace-nowrap border-r border-slate-200 cursor-pointer select-none group/th transition-colors ${
                        col.align === 'center'
                          ? 'text-center'
                          : col.align === 'right'
                          ? 'text-right'
                          : 'text-left'
                      } ${
                        isSorted
                          ? 'bg-orange-50 text-orange-950 font-extrabold border-r-orange-200'
                          : 'hover:bg-slate-200/70'
                      }`}
                      title={`Ordenar por ${col.label}`}
                    >
                      <div className={`flex items-center gap-1 ${justifyClass}`}>
                        <span>{col.label}</span>
                        <span
                          className={`text-[10px] ${
                            isSorted
                              ? 'text-orange-600 font-extrabold'
                              : 'opacity-0 group-hover/th:opacity-45'
                          }`}
                        >
                          {isSorted ? (sortDirection === 'desc' ? '↓' : '↑') : '↕'}
                        </span>
                      </div>
                    </th>
                  );
                })}
                <th className="py-2.5 px-2.5 text-center whitespace-nowrap">Detalle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80">
              {paginatedRecords.length === 0 ? (
                <tr>
                  <td
                    colSpan={21 + (showEnvioColumn ? 1 : 0) + (showClienteColumn ? 1 : 0)}
                    className="py-12 text-center text-slate-400"
                  >
                    No se encontraron neumáticos con los criterios de búsqueda actuales.
                  </td>
                </tr>
              ) : (
                paginatedRecords.map((r, idx) => {
                  const ctrlNorm = (r.controlEntrega || '').trim().toUpperCase();
                  const ctrlClass =
                    ctrlNorm === 'CUMPLIDO'
                      ? 'bg-sky-900 text-white'
                      : ctrlNorm.includes('NO CUMPLIDO')
                      ? 'bg-red-100 text-red-800 border border-red-200'
                      : 'text-slate-400';

                  return (
                    <tr
                      key={r.id}
                      onClick={() => {
                        if (suppressNextRowClickRef.current) return;
                        onSelectRecord(r);
                      }}
                      className={`${
                        idx % 2 === 0 ? 'bg-white' : 'bg-slate-50/50'
                      } hover:bg-orange-50/50 cursor-pointer transition-colors group`}
                    >
                      {showEnvioColumn && (
                        <td className="py-2 px-3 font-mono whitespace-nowrap border-r border-slate-200/70 bg-emerald-50/25">
                          {r.envio ? (
                            <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-900 border border-emerald-200">
                              {r.envio}
                            </span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                      )}
                      {showClienteColumn && (
                        <td className="py-2 px-3 font-semibold text-slate-900 whitespace-nowrap border-r border-slate-200/70">
                          {r.cliente}
                        </td>
                      )}
                      <td className="py-2 px-3 font-mono text-center text-slate-700 whitespace-nowrap border-r border-slate-200/70 bg-orange-50/20">
                        <DateValueBadge value={r.fechaIngreso} />
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-800 whitespace-nowrap border-r border-slate-200/70">
                        {r.remitoIngreso || '—'}
                      </td>
                      <td className="py-2 px-3 text-slate-700 font-semibold whitespace-nowrap border-r border-slate-200/70">
                        {r.marca || '—'}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap border-r border-slate-200/70">
                        {r.medida || '—'}
                      </td>
                      <td className="py-2 px-3 font-mono font-bold text-slate-900 whitespace-nowrap border-r border-slate-200/70 group-hover:text-orange-600 transition-colors">
                        {r.serie || '—'}
                      </td>
                      <td className="py-2 px-3 text-slate-800 whitespace-nowrap font-medium border-r border-slate-200/70">
                        {r.trabajoRealizar || '—'}
                      </td>
                      <td
                        className="py-2 px-3 font-mono whitespace-nowrap border-r border-slate-200/70"
                        onClick={r.linkCotizacion ? (e) => e.stopPropagation() : undefined}
                      >
                        {r.linkCotizacion ? (
                          <a
                            href={r.linkCotizacion}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-sky-700 hover:text-sky-900 font-semibold underline"
                            title="Abrir Cotización Digital"
                          >
                            {r.nCotizacion || 'Ver COT'}
                          </a>
                        ) : (
                          <span className="text-slate-700">{r.nCotizacion || '—'}</span>
                        )}
                      </td>
                      <td className="py-2 px-3 font-mono text-center text-slate-700 whitespace-nowrap border-r border-slate-200/70">
                        <DateValueBadge value={r.fit} />
                      </td>
                      <td className="py-2 px-3 font-mono text-center text-slate-700 whitespace-nowrap border-r border-slate-200/70">
                        <DateValueBadge value={r.fechaComprometida} />
                      </td>
                      <td className="py-2 px-3 font-mono text-center text-slate-800 font-semibold whitespace-nowrap border-r border-slate-200/70">
                        <DateValueBadge value={r.fechaTT} />
                      </td>
                      <td className="py-2 px-3 text-center whitespace-nowrap border-r border-slate-200/70">
                        {ctrlNorm ? (
                          <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold tracking-wide ${ctrlClass}`}>
                            {ctrlNorm}
                          </span>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap border-r border-slate-200/70">
                        {r.solped || '—'}
                      </td>
                      <td
                        className="py-2 px-3 font-mono whitespace-nowrap border-r border-slate-200/70"
                        onClick={r.linkRemito ? (e) => e.stopPropagation() : undefined}
                      >
                        {r.linkRemito ? (
                          <a
                            href={r.linkRemito}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-sky-700 hover:text-sky-900 font-semibold underline"
                            title="Abrir Remito de Entrega"
                          >
                            {r.remitoSalida || 'Ver REM'}
                          </a>
                        ) : (
                          <span className="text-slate-700">{r.remitoSalida || '—'}</span>
                        )}
                      </td>
                      <td className="py-2 px-3 font-mono text-center text-slate-700 whitespace-nowrap border-r border-slate-200/70">
                        <DateValueBadge value={r.fechaRetiro} />
                      </td>
                      <td className="py-2 px-3 font-mono text-right text-slate-900 font-semibold whitespace-nowrap border-r border-slate-200/70">
                        {r.precio > 0 ? formatCurrency(r.precio) : r.precioFormatted || '—'}
                      </td>
                      <td
                        className="py-2 px-3 font-mono whitespace-nowrap border-r border-slate-200/70"
                        onClick={r.linkOc ? (e) => e.stopPropagation() : undefined}
                      >
                        {r.linkOc ? (
                          <a
                            href={r.linkOc}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-sky-700 hover:text-sky-900 font-semibold underline"
                            title="Abrir Orden de Compra (OC)"
                          >
                            {r.oc || 'Ver OC'}
                          </a>
                        ) : (
                          <span className="text-slate-700">{r.oc || '—'}</span>
                        )}
                      </td>
                      <td
                        className="py-2 px-3 font-mono whitespace-nowrap border-r border-slate-200/70"
                        onClick={r.linkFactura ? (e) => e.stopPropagation() : undefined}
                      >
                        {r.linkFactura ? (
                          <a
                            href={r.linkFactura}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-sky-700 hover:text-sky-900 font-semibold underline"
                            title="Abrir Factura Digital"
                          >
                            {r.factura || 'Ver FAC'}
                          </a>
                        ) : (
                          <span className="text-slate-700">{r.factura || '—'}</span>
                        )}
                      </td>
                      <td className="py-2 px-3 font-mono text-center text-slate-700 whitespace-nowrap border-r border-slate-200/70">
                        <DateValueBadge value={r.fechaFactura} />
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap border-r border-slate-200/70">
                        {r.hess || '—'}
                      </td>
                      <td className="py-2 px-3 text-center whitespace-nowrap border-r border-slate-200/70">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold ${
                            r.estado === 'ENTREGADO'
                              ? 'bg-emerald-100 text-emerald-800'
                              : r.estado === 'PLANTA'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-red-100 text-red-800'
                          }`}
                        >
                          {r.estado}
                        </span>
                      </td>
                      <td className="py-2 px-2.5 text-center whitespace-nowrap">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectRecord(r);
                          }}
                          className="p-1 rounded hover:bg-orange-100 text-slate-500 hover:text-orange-600 transition-colors"
                          title={manualEditEnabled ? 'Ver y Modificar Registro' : 'Ver Detalle del Registro'}
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Footer de paginación */}
        {sortedMonitoringRecords.length > 0 && (
          <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>
              Mostrando{' '}
              <strong className="font-mono text-slate-900">
                {(safeCurrentPage - 1) * pageSize + 1}–
                {Math.min(safeCurrentPage * pageSize, sortedMonitoringRecords.length)}
              </strong>{' '}
              de <strong className="font-mono text-slate-900">{sortedMonitoringRecords.length}</strong> registros
              {activeTableClient !== 'ALL' ? ` · ${activeTableClient}` : ''}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={safeCurrentPage === 1}
                className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 text-xs font-semibold"
              >
                Anterior
              </button>
              <span className="px-2 font-mono font-bold text-slate-800">
                {safeCurrentPage}/{totalPages}
              </span>
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={safeCurrentPage === totalPages}
                className="px-2 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40 text-xs font-semibold"
              >
                Siguiente
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Modal de Exportación por Lote de Envío a Excel (.xlsx) */}
      <ExportEnvioModal
        isOpen={isExportEnvioOpen}
        onClose={() => setIsExportEnvioOpen(false)}
        records={filteredRecords}
      />
    </div>
  );
};
