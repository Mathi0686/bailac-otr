import React, { useState, useMemo, useRef } from 'react';
import {
  X,
  Upload,
  FileSpreadsheet,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ArrowRight,
  Search,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Info,
  ShieldCheck,
  RefreshCw,
  AlertCircle,
  ExternalLink,
} from 'lucide-react';
import { OtrRecord } from '../types';
import {
  fetchFromAppsScript,
  sendImportBatchToAppsScript,
  ImportBatchProgress,
  ImportBatchResponse,
  formatCurrency,
} from '../services/dataService';
import {
  parseExcelWorkbook,
  computeExcelDiff,
  ParsedExcelWorkbook,
  ExcelDiffResult,
  EstadoMeta,
} from '../services/excelSyncService';
import { DateValueBadge } from './DateBadge';

interface ExcelSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  appsScriptUrl: string;
  cachedRecords: OtrRecord[];
  onSyncComplete: () => Promise<void>;
}

type WizardStep = 'upload' | 'analyzing' | 'review' | 'syncing' | 'result';
type ReviewTab = 'updates' | 'creates' | 'ambiguous' | 'warnings' | 'unchanged';

function formatIsoToAr(iso?: string): string {
  if (!iso) return '';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

const PAGE_SIZE = 50;

export const ExcelSyncModal: React.FC<ExcelSyncModalProps> = ({
  isOpen,
  onClose,
  appsScriptUrl,
  cachedRecords,
  onSyncComplete,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<WizardStep>('upload');
  const [isDragging, setIsDragging] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [analyzeStatusText, setAnalyzeStatusText] = useState<string>('Leyendo archivo Excel...');

  const [parsedWorkbook, setParsedWorkbook] = useState<ParsedExcelWorkbook | null>(null);
  const [baselineRecords, setBaselineRecords] = useState<OtrRecord[]>([]);
  const [usedLiveBaseline, setUsedLiveBaseline] = useState<boolean>(true);
  const [allowEmptyOverwrite, setAllowEmptyOverwrite] = useState<boolean>(false);

  const [activeTab, setActiveTab] = useState<ReviewTab>('updates');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [showIgnoredCols, setShowIgnoredCols] = useState<boolean>(false);
  const [showEnvioSummary, setShowEnvioSummary] = useState<boolean>(true);

  const [syncProgress, setSyncProgress] = useState<ImportBatchProgress | null>(null);
  const [syncResult, setSyncResult] = useState<ImportBatchResponse | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const resetWizard = () => {
    setStep('upload');
    setIsDragging(false);
    setAnalyzeError(null);
    setParsedWorkbook(null);
    setBaselineRecords([]);
    setAllowEmptyOverwrite(false);
    setActiveTab('updates');
    setSearchTerm('');
    setCurrentPage(1);
    setShowIgnoredCols(false);
    setShowEnvioSummary(true);
    setSyncProgress(null);
    setSyncResult(null);
    setSyncError(null);
  };

  const handleClose = () => {
    if (step === 'analyzing' || step === 'syncing') return;
    resetWizard();
    onClose();
  };

  const processSelectedFile = async (file: File) => {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!['xlsx', 'xlsm', 'xls'].includes(ext)) {
      setAnalyzeError('Formato no compatible. Seleccione un archivo Excel (.xlsx).');
      return;
    }

    setStep('analyzing');
    setAnalyzeError(null);
    setAnalyzeStatusText(`Analizando "${file.name}" en el navegador...`);

    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseExcelWorkbook(buffer, file.name);
      setParsedWorkbook(parsed);

      let liveRecords: OtrRecord[];
      if (appsScriptUrl && appsScriptUrl.trim() !== '') {
        setAnalyzeStatusText('Consultando estado actual de BD_PLANTA en Google Sheets...');
        liveRecords = await fetchFromAppsScript(appsScriptUrl.trim());
        setUsedLiveBaseline(true);
      } else {
        liveRecords = cachedRecords;
        setUsedLiveBaseline(false);
      }

      setBaselineRecords(liveRecords);

      const initialDiff = computeExcelDiff(parsed, liveRecords, false);
      if (initialDiff.updates.length > 0) {
        setActiveTab('updates');
      } else if (initialDiff.creates.length > 0) {
        setActiveTab('creates');
      } else if (initialDiff.ambiguous.length > 0) {
        setActiveTab('ambiguous');
      } else if (parsed.warnings.length > 0) {
        setActiveTab('warnings');
      } else {
        setActiveTab('unchanged');
      }

      setCurrentPage(1);
      setSearchTerm('');
      setStep('review');
    } catch (err: any) {
      setAnalyzeError(err?.message || 'Error al analizar el archivo Excel o conectar con Google Sheets.');
      setStep('upload');
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processSelectedFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      processSelectedFile(file);
    }
  };

  // Recalcular diff en memoria instantáneamente cuando cambia "Permitir vaciar campos"
  const diff: ExcelDiffResult | null = useMemo(() => {
    if (!parsedWorkbook) return null;
    return computeExcelDiff(parsedWorkbook, baselineRecords, allowEmptyOverwrite);
  }, [parsedWorkbook, baselineRecords, allowEmptyOverwrite]);

  const handleTabChange = (tab: ReviewTab) => {
    setActiveTab(tab);
    setCurrentPage(1);
  };

  // Filtrado por buscador interno
  const q = searchTerm.trim().toLowerCase();

  const filteredUpdates = useMemo(() => {
    if (!diff) return [];
    if (!q) return diff.updates;
    return diff.updates.filter(
      (u) =>
        u.excelRow.values.SERIE.toLowerCase().includes(q) ||
        u.excelRow.cliente.toLowerCase().includes(q) ||
        u.excelRow.values.REMITO_INGRESO.toLowerCase().includes(q) ||
        u.excelRow.values.ENVIO.toLowerCase().includes(q)
    );
  }, [diff, q]);

  const filteredCreates = useMemo(() => {
    if (!diff) return [];
    if (!q) return diff.creates;
    return diff.creates.filter(
      (c) =>
        c.excelRow.values.SERIE.toLowerCase().includes(q) ||
        c.excelRow.cliente.toLowerCase().includes(q) ||
        c.excelRow.values.REMITO_INGRESO.toLowerCase().includes(q) ||
        c.excelRow.values.ENVIO.toLowerCase().includes(q)
    );
  }, [diff, q]);

  const filteredAmbiguous = useMemo(() => {
    if (!diff) return [];
    if (!q) return diff.ambiguous;
    return diff.ambiguous.filter(
      (a) =>
        a.excelRow.values.SERIE.toLowerCase().includes(q) ||
        a.excelRow.cliente.toLowerCase().includes(q) ||
        a.excelRow.values.REMITO_INGRESO.toLowerCase().includes(q) ||
        a.reason.toLowerCase().includes(q)
    );
  }, [diff, q]);

  const filteredWarnings = useMemo(() => {
    if (!parsedWorkbook) return [];
    if (!q) return parsedWorkbook.warnings;
    return parsedWorkbook.warnings.filter(
      (w) =>
        w.serie.toLowerCase().includes(q) ||
        w.cliente.toLowerCase().includes(q) ||
        w.message.toLowerCase().includes(q)
    );
  }, [parsedWorkbook, q]);

  const filteredUnchanged = useMemo(() => {
    if (!diff) return [];
    if (!q) return diff.unchanged;
    return diff.unchanged.filter(
      (u) =>
        u.excelRow.values.SERIE.toLowerCase().includes(q) ||
        u.excelRow.cliente.toLowerCase().includes(q) ||
        u.excelRow.values.REMITO_INGRESO.toLowerCase().includes(q) ||
        u.excelRow.values.ENVIO.toLowerCase().includes(q)
    );
  }, [diff, q]);

  const activeListLength =
    activeTab === 'updates'
      ? filteredUpdates.length
      : activeTab === 'creates'
      ? filteredCreates.length
      : activeTab === 'ambiguous'
      ? filteredAmbiguous.length
      : activeTab === 'warnings'
      ? filteredWarnings.length
      : filteredUnchanged.length;

  const totalPages = Math.max(1, Math.ceil(activeListLength / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;

  const handleConfirmSync = async () => {
    if (!diff || diff.batchItems.length === 0) return;
    if (!appsScriptUrl || !appsScriptUrl.trim()) {
      setSyncError('Configure la URL de Google Apps Script antes de sincronizar.');
      setStep('result');
      return;
    }

    setStep('syncing');
    setSyncError(null);
    setSyncProgress({
      completedItems: 0,
      totalItems: diff.batchItems.length,
      batchIndex: 0,
      totalBatches: Math.ceil(diff.batchItems.length / 100),
      summary: { created: 0, updated: 0, errors: 0 },
    });

    try {
      const response = await sendImportBatchToAppsScript(
        appsScriptUrl.trim(),
        diff.batchItems,
        (prog) => setSyncProgress(prog),
        'Sincronizacion Excel Web'
      );
      setSyncResult(response);
      setStep('result');
      await onSyncComplete();
    } catch (err: any) {
      setSyncError(err?.message || 'Error al enviar lotes a Google Apps Script.');
      setStep('result');
    }
  };

  if (!isOpen) return null;

  const renderEstadoTag = (estado: string, meta: EstadoMeta) => {
    const badgeClass =
      estado === 'ENTREGADO'
        ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
        : estado === 'PLANTA'
        ? 'bg-amber-100 text-amber-800 border-amber-200'
        : estado.includes('BAJA')
        ? 'bg-red-100 text-red-800 border-red-200'
        : 'bg-slate-100 text-slate-700 border-slate-200';

    return (
      <div className="inline-flex flex-col items-start gap-0.5">
        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${badgeClass}`}>
          {estado}
        </span>
        {meta.source === 'inferred' && (
          <span
            className="text-[9px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1 rounded"
            title={meta.reason}
          >
            Valor inferido
          </span>
        )}
        {meta.source === 'default' && (
          <span
            className="text-[9px] font-semibold text-slate-600 bg-slate-100 border border-slate-200 px-1 rounded"
            title={meta.reason}
          >
            Valor por defecto
          </span>
        )}
      </div>
    );
  };

  const stepOrder: { key: WizardStep; label: string }[] = [
    { key: 'upload', label: '1. Archivo Excel' },
    { key: 'analyzing', label: '2. Análisis' },
    { key: 'review', label: '3. Revisión (Diff)' },
    { key: 'syncing', label: '4. Envío' },
    { key: 'result', label: '5. Resultado' },
  ];
  const currentStepIdx = stepOrder.findIndex((s) => s.key === step);

  const failedItems = syncResult?.results.filter((r) => r.status === 'error') || [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/80 backdrop-blur-sm">
      <div className="relative w-full max-w-6xl max-h-[92vh] bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white border-b border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-500/20 text-orange-400 border border-orange-500/30 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">
                Sincronizar desde Excel (SharePoint → BD_PLANTA)
              </h2>
              <p className="text-xs text-slate-400">
                Fuente única de verdad · Actualización unidireccional por clave Cliente + Serie + Remito Ingreso (respaldo F. Ingreso)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={step === 'analyzing' || step === 'syncing'}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            title="Cerrar asistente"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Stepper */}
        <div className="px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2 overflow-x-auto shrink-0">
          {stepOrder.map((s, idx) => {
            const isActive = idx === currentStepIdx;
            const isDone = idx < currentStepIdx;
            return (
              <React.Fragment key={s.key}>
                <div
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : isDone
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'text-slate-400'
                  }`}
                >
                  {s.label}
                </div>
                {idx < stepOrder.length - 1 && (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                )}
              </React.Fragment>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs text-slate-700">
          {/* PASO 1: UPLOAD */}
          {step === 'upload' && (
            <div className="max-w-2xl mx-auto py-4 space-y-5">
              {analyzeError && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2.5 text-red-800">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">No se pudo completar el análisis</p>
                    <p className="text-xs mt-0.5">{analyzeError}</p>
                  </div>
                </div>
              )}

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`cursor-pointer rounded-2xl border-2 border-dashed p-10 text-center transition-colors ${
                  isDragging
                    ? 'border-orange-500 bg-orange-50/70'
                    : 'border-slate-300 bg-slate-50/60 hover:border-orange-400 hover:bg-orange-50/30'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.xlsm,.xls"
                  onChange={handleFileInputChange}
                  className="hidden"
                />
                <div className="w-14 h-14 mx-auto rounded-2xl bg-orange-100 text-orange-600 flex items-center justify-center mb-4">
                  <Upload className="w-7 h-7" />
                </div>
                <p className="text-sm font-bold text-slate-900">
                  Arrastra el archivo "Matriz de Neumáticos.xlsx" aquí
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  o haz clic para seleccionarlo desde tu equipo
                </p>
                <button
                  type="button"
                  className="mt-4 px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
                >
                  Elegir archivo .xlsx
                </button>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center gap-2 font-bold text-slate-800">
                  <Info className="w-4 h-4 text-orange-500" />
                  <span>Reglas de lectura automática</span>
                </div>
                <ul className="space-y-1 text-slate-600 list-disc pl-5">
                  <li>
                    Pestañas procesadas: <span className="font-mono font-semibold text-slate-800">CERRO VANGUARDIA</span>,{' '}
                    <span className="font-mono font-semibold text-slate-800">VELADERO</span> y{' '}
                    <span className="font-mono font-semibold text-slate-800">NEUM. PIOLI</span> (el resto se ignora sin error).
                  </li>
                  <li>
                    Los campos internos de planta y links digitales (FIT, N° Interno, Diseños, Links de Drive) permanecen intactos en Google Sheets.
                  </li>
                  <li>
                    Los textos válidos en fechas (<span className="font-mono font-bold">BAJA</span>, <span className="font-mono font-bold">SINFECHA</span>, <span className="font-mono font-bold">ATEN.</span>) se conservan tal cual.
                  </li>
                </ul>
              </div>
            </div>
          )}

          {/* PASO 2: ANALYZING */}
          {step === 'analyzing' && (
            <div className="py-16 flex flex-col items-center justify-center gap-4 text-center">
              <Loader2 className="w-10 h-10 text-orange-500 animate-spin" />
              <div>
                <p className="text-sm font-bold text-slate-900">{analyzeStatusText}</p>
                <p className="text-xs text-slate-500 mt-1">
                  Detectando encabezados, normalizando fechas UTC y comparando registros...
                </p>
              </div>
            </div>
          )}

          {/* PASO 3: REVIEW (DIFF) */}
          {step === 'review' && parsedWorkbook && diff && (
            <div className="space-y-4">
              {/* Top Stats Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-xl bg-white border border-slate-200">
                  <span className="text-[11px] font-bold uppercase text-emerald-700">Nuevos a Crear</span>
                  <p className="text-2xl font-extrabold font-mono tabular-nums text-emerald-600 mt-0.5">
                    {diff.creates.length}
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-white border border-slate-200">
                  <span className="text-[11px] font-bold uppercase text-amber-700">Modificados</span>
                  <p className="text-2xl font-extrabold font-mono tabular-nums text-amber-600 mt-0.5">
                    {diff.updates.length}
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-white border border-slate-200">
                  <span className="text-[11px] font-bold uppercase text-slate-500">Sin Cambios</span>
                  <p className="text-2xl font-extrabold font-mono tabular-nums text-slate-700 mt-0.5">
                    {diff.unchanged.length}
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-white border border-slate-200">
                  <span className="text-[11px] font-bold uppercase text-red-700">Advertencias</span>
                  <p
                    className={`text-2xl font-extrabold font-mono tabular-nums mt-0.5 ${
                      parsedWorkbook.warnings.length > 0 ? 'text-red-600' : 'text-slate-400'
                    }`}
                  >
                    {parsedWorkbook.warnings.length}
                  </p>
                </div>
              </div>

              {/* Banners de estado del libro Excel */}
              <div className="space-y-2">
                {!usedLiveBaseline && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center gap-2 text-amber-800">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      No hay URL de Apps Script configurada. La comparación se realizó contra los datos locales en memoria.
                    </span>
                  </div>
                )}

                {parsedWorkbook.missingTabs.length > 0 && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2 text-red-800">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold">Pestañas esperadas no encontradas:</span>{' '}
                      <span className="font-mono">{parsedWorkbook.missingTabs.join(', ')}</span>
                    </div>
                  </div>
                )}

                {diff.ambiguous.length > 0 && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2 text-red-800">
                    <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold">
                        {diff.ambiguous.length} registro(s) marcados como AMBIGUOS (no seleccionables)
                      </span>{' '}
                      por coincidir con múltiples filas en BD_PLANTA o presentar colisión de clave. Revisa la pestaña{' '}
                      <button
                        type="button"
                        onClick={() => handleTabChange('ambiguous')}
                        className="font-bold underline hover:text-red-950"
                      >
                        Ambiguos
                      </button>
                      .
                    </div>
                  </div>
                )}

                {diff.skipped.length > 0 && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2 text-red-800">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-bold">{diff.skipped.length} fila(s) excluidas del envío</span>{' '}
                      (clave duplicada dentro del Excel o faltan REMITO INGRESO y FECHA INGRESO válida). Revisa la pestaña{' '}
                      <span className="font-bold">Advertencias</span>.
                    </div>
                  </div>
                )}

                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-slate-600">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span>
                      Archivo: <strong className="text-slate-900">{parsedWorkbook.fileName}</strong>
                    </span>
                    <span>
                      Pestañas procesadas:{' '}
                      <strong className="text-slate-900">
                        {parsedWorkbook.processedTabs.map((t) => `${t.tabName} (${t.rowCount})`).join(' · ')}
                      </strong>
                    </span>
                    {parsedWorkbook.ignoredTabs.length > 0 && (
                      <span>
                        Pestañas ignoradas:{' '}
                        <span className="font-mono text-slate-500">
                          {parsedWorkbook.ignoredTabs.join(', ')}
                        </span>
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowIgnoredCols((v) => !v)}
                    className="flex items-center gap-1 text-[11px] font-semibold text-slate-700 hover:text-slate-900"
                  >
                    <span>Columnas ignoradas</span>
                    {showIgnoredCols ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                </div>

                {showIgnoredCols && (
                  <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-1.5 text-[11px]">
                    <p className="font-bold text-slate-800">
                      Columnas presentes en el Excel sin equivalente directo en BD_PLANTA (ignoradas):
                    </p>
                    {parsedWorkbook.processedTabs.map((t) => (
                      <div key={t.tabName} className="text-slate-600">
                        <span className="font-bold text-slate-800">{t.tabName}:</span>{' '}
                        {t.ignoredColumns.length > 0
                          ? t.ignoredColumns.map((ic) => `${ic.columnLetter}: "${ic.headerName}"`).join(', ')
                          : 'Ninguna'}
                      </div>
                    ))}
                  </div>
                )}

                {/* Tabla visual "Resumen de envíos" por CLIENTE y ENVIO */}
                {parsedWorkbook.envioSummaries.length > 0 && (
                  <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                    <button
                      type="button"
                      onClick={() => setShowEnvioSummary((v) => !v)}
                      className="w-full px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-left hover:bg-slate-100/70 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-800">
                          Resumen de envíos
                        </span>
                        <span className="text-[11px] text-slate-500">
                          ({parsedWorkbook.envioSummaries.length}{' '}
                          {parsedWorkbook.envioSummaries.length === 1 ? 'lote detectado' : 'lotes detectados'} por Cliente y Envío)
                        </span>
                      </div>
                      {showEnvioSummary ? (
                        <ChevronUp className="w-4 h-4 text-slate-500" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-500" />
                      )}
                    </button>

                    {showEnvioSummary && (
                      <div className="overflow-x-auto max-h-44">
                        <table className="w-full text-left text-[11px] border-collapse">
                          <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-600">
                            <tr>
                              <th className="py-1.5 px-3">Cliente</th>
                              <th className="py-1.5 px-3">Envío</th>
                              <th className="py-1.5 px-3 text-right">Neumáticos</th>
                              <th className="py-1.5 px-3 text-right">Suma Precio</th>
                              <th className="py-1.5 px-3">Rango F. Ingreso</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {parsedWorkbook.envioSummaries.map((es) => {
                              const dateRange =
                                es.minFechaIngreso && es.maxFechaIngreso
                                  ? es.minFechaIngreso === es.maxFechaIngreso
                                    ? formatIsoToAr(es.minFechaIngreso)
                                    : `${formatIsoToAr(es.minFechaIngreso)} — ${formatIsoToAr(es.maxFechaIngreso)}`
                                  : '—';
                              return (
                                <tr
                                  key={`${es.cliente}-${es.envio}`}
                                  className={!es.hasEnvio ? 'bg-amber-50/40' : 'hover:bg-slate-50'}
                                >
                                  <td className="py-1.5 px-3 font-semibold text-slate-800 whitespace-nowrap">
                                    {es.cliente}
                                  </td>
                                  <td className="py-1.5 px-3 font-mono whitespace-nowrap">
                                    <span
                                      className={
                                        es.hasEnvio
                                          ? 'font-bold text-slate-900'
                                          : 'text-amber-700 italic font-medium'
                                      }
                                    >
                                      {es.envio}
                                    </span>
                                  </td>
                                  <td className="py-1.5 px-3 font-mono font-bold text-right text-slate-800 whitespace-nowrap">
                                    {es.count}
                                  </td>
                                  <td className="py-1.5 px-3 font-mono text-right text-slate-900 whitespace-nowrap">
                                    {formatCurrency(es.totalPrecio)}
                                  </td>
                                  <td className="py-1.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                                    {dateRange}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Toolbar: Tabs + Permitir vaciar campos + Search */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => handleTabChange('updates')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                      activeTab === 'updates'
                        ? 'bg-amber-500 text-slate-950 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Modificados ({diff.updates.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTabChange('creates')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                      activeTab === 'creates'
                        ? 'bg-emerald-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Nuevos ({diff.creates.length})
                  </button>
                  {diff.ambiguous.length > 0 && (
                    <button
                      type="button"
                      onClick={() => handleTabChange('ambiguous')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                        activeTab === 'ambiguous'
                          ? 'bg-rose-700 text-white shadow-xs'
                          : 'text-rose-700 hover:text-rose-900 bg-rose-50'
                      }`}
                    >
                      Ambiguos ({diff.ambiguous.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleTabChange('warnings')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                      activeTab === 'warnings'
                        ? 'bg-red-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Advertencias ({parsedWorkbook.warnings.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTabChange('unchanged')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                      activeTab === 'unchanged'
                        ? 'bg-slate-800 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Sin cambios ({diff.unchanged.length})
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {/* Toggle Permitir vaciar campos */}
                  <label
                    className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer select-none hover:border-slate-300"
                    title="Si está desactivado (recomendado), las celdas vacías del Excel NO borran datos ya cargados en Google Sheets."
                  >
                    <input
                      type="checkbox"
                      checked={allowEmptyOverwrite}
                      onChange={(e) => {
                        setAllowEmptyOverwrite(e.target.checked);
                        setCurrentPage(1);
                      }}
                      className="rounded border-slate-300 text-orange-600 focus:ring-orange-500"
                    />
                    <span className="text-xs font-semibold text-slate-800">
                      Permitir vaciar campos
                    </span>
                  </label>

                  {/* Buscador en revisión */}
                  <div className="relative w-56">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => {
                        setSearchTerm(e.target.value);
                        setCurrentPage(1);
                      }}
                      placeholder="Buscar serie o cliente..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>
                </div>
              </div>

              {/* Tabla según pestaña activa */}
              <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                <div className="overflow-x-auto max-h-[38vh]">
                  {activeTab === 'updates' && (
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-700">
                        <tr>
                          <th className="py-2.5 px-3">Cliente</th>
                          <th className="py-2.5 px-3">Envío</th>
                          <th className="py-2.5 px-3">Serie</th>
                          <th className="py-2.5 px-3">Remito Ing.</th>
                          <th className="py-2.5 px-3">F. Ingreso</th>
                          <th className="py-2.5 px-3">Cambios detectados (BD_PLANTA → Excel)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredUpdates.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-10 text-center text-slate-400">
                              No hay registros modificados para mostrar.
                            </td>
                          </tr>
                        ) : (
                          filteredUpdates.slice(pageStart, pageStart + PAGE_SIZE).map((u) => (
                            <tr key={u.excelRow.rowId} className="hover:bg-amber-50/30 align-top">
                              <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                                {u.excelRow.cliente}
                              </td>
                              <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                                {u.excelRow.values.ENVIO || '—'}
                              </td>
                              <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                                <div>{u.excelRow.values.SERIE}</div>
                                <div className="text-[10px] font-normal text-slate-400">
                                  Excel fila {u.excelRow.excelRow}
                                </div>
                              </td>
                              <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                                {u.excelRow.values.REMITO_INGRESO || '—'}
                              </td>
                              <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                                <DateValueBadge value={u.excelRow.values.FECHA_INGRESO} />
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="flex flex-wrap gap-1.5">
                                  {u.fieldDiffs.map((fd) => (
                                    <div
                                      key={fd.field}
                                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-slate-50 border border-slate-200 text-[11px]"
                                    >
                                      <span className="font-bold text-slate-700">{fd.label}:</span>
                                      <span className="text-slate-500 line-through">
                                        {fd.isDateOrToken ? (
                                          <DateValueBadge value={fd.before === '(vacío)' ? '' : fd.before} emptyText="(vacío)" />
                                        ) : fd.isLink && fd.before !== '(vacío)' ? (
                                          <a
                                            href={fd.before}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-0.5 text-slate-500 underline"
                                            title={fd.before}
                                          >
                                            <span>Link anterior</span>
                                          </a>
                                        ) : (
                                          fd.before
                                        )}
                                      </span>
                                      <ArrowRight className="w-3 h-3 text-amber-600 shrink-0" />
                                      <span className="font-semibold text-slate-900">
                                        {fd.isDateOrToken ? (
                                          <DateValueBadge value={fd.after === '(vacío)' ? '' : fd.after} emptyText="(vacío)" />
                                        ) : fd.isLink && fd.after !== '(vacío)' ? (
                                          <a
                                            href={fd.after}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1 text-sky-700 hover:text-sky-900 underline"
                                            title={fd.after}
                                          >
                                            <span>Ver link</span>
                                            <ExternalLink className="w-2.5 h-2.5" />
                                          </a>
                                        ) : (
                                          fd.after
                                        )}
                                      </span>
                                      {fd.field === 'ESTADO' && u.excelRow.estadoMeta.source !== 'excel' && (
                                        <span className="text-[9px] text-amber-700 font-semibold">
                                          ({u.excelRow.estadoMeta.source === 'inferred' ? 'inferido' : 'por defecto'})
                                        </span>
                                      )}
                                    </div>
                                  ))}
                                </div>
                                {u.excelRow.warnings.length > 0 && (
                                  <div className="mt-1 text-[10px] text-red-600 font-medium">
                                    ⚠ {u.excelRow.warnings.map((w) => w.message).join(' · ')}
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  )}

                  {activeTab === 'creates' && (
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-700">
                        <tr>
                          <th className="py-2.5 px-3">Cliente</th>
                          <th className="py-2.5 px-3">Envío</th>
                          <th className="py-2.5 px-3">Serie</th>
                          <th className="py-2.5 px-3">Remito Ing.</th>
                          <th className="py-2.5 px-3">Medida</th>
                          <th className="py-2.5 px-3">F. Ingreso</th>
                          <th className="py-2.5 px-3">F. Comp.</th>
                          <th className="py-2.5 px-3">F. TT</th>
                          <th className="py-2.5 px-3">Control</th>
                          <th className="py-2.5 px-3">F. Retiro</th>
                          <th className="py-2.5 px-3 text-right">Precio</th>
                          <th className="py-2.5 px-3">Factura</th>
                          <th className="py-2.5 px-3">F. Factura</th>
                          <th className="py-2.5 px-3">Estado</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredCreates.length === 0 ? (
                          <tr>
                            <td colSpan={14} className="py-10 text-center text-slate-400">
                              No hay registros nuevos para crear.
                            </td>
                          </tr>
                        ) : (
                          filteredCreates.slice(pageStart, pageStart + PAGE_SIZE).map((c) => {
                            const v = c.excelRow.values;
                            return (
                              <tr key={c.excelRow.rowId} className="hover:bg-emerald-50/30">
                                <td className="py-2 px-3 font-semibold text-slate-900 whitespace-nowrap">{v.CLIENTE}</td>
                                <td className="py-2 px-3 font-mono whitespace-nowrap">{v.ENVIO || '—'}</td>
                                <td className="py-2 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">{v.SERIE}</td>
                                <td className="py-2 px-3 font-mono whitespace-nowrap">{v.REMITO_INGRESO || '—'}</td>
                                <td className="py-2 px-3 font-mono whitespace-nowrap">{v.MEDIDA || '—'}</td>
                                <td className="py-2 px-3 font-mono whitespace-nowrap">
                                  <DateValueBadge value={v.FECHA_INGRESO} />
                                </td>
                                <td className="py-2 px-3 font-mono whitespace-nowrap">
                                  <DateValueBadge value={v.FECHA_COMPROMETIDA} />
                                </td>
                                <td className="py-2 px-3 font-mono whitespace-nowrap">
                                  <DateValueBadge value={v.FECHA_TT} />
                                </td>
                                <td className="py-2 px-3 font-semibold whitespace-nowrap">{v.CONTROL_ENTREGA || '—'}</td>
                                <td className="py-2 px-3 font-mono whitespace-nowrap">
                                  <DateValueBadge value={v.FECHA_RETIRO} />
                                </td>
                                <td className="py-2 px-3 font-mono text-right whitespace-nowrap">
                                  {c.excelRow.precioHasValue ? formatCurrency(v.PRECIO) : '—'}
                                </td>
                                <td className="py-2 px-3 font-mono whitespace-nowrap">
                                  {v.LINK_FACTURA ? (
                                    <a
                                      href={v.LINK_FACTURA}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-sky-700 hover:text-sky-900 font-semibold underline inline-flex items-center gap-1"
                                      title={v.LINK_FACTURA}
                                    >
                                      <span>{v.FACTURA || 'Ver FAC'}</span>
                                      <ExternalLink className="w-2.5 h-2.5" />
                                    </a>
                                  ) : (
                                    v.FACTURA || '—'
                                  )}
                                </td>
                                <td className="py-2 px-3 font-mono whitespace-nowrap">
                                  <DateValueBadge value={v.FECHA_FACTURA} />
                                </td>
                                <td className="py-2 px-3 whitespace-nowrap">
                                  {renderEstadoTag(v.ESTADO, c.excelRow.estadoMeta)}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  )}

                  {activeTab === 'ambiguous' && (
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="sticky top-0 bg-rose-50 border-b border-rose-200 text-[11px] font-bold uppercase text-rose-900">
                        <tr>
                          <th className="py-2.5 px-3">Pestaña / Fila</th>
                          <th className="py-2.5 px-3">Cliente</th>
                          <th className="py-2.5 px-3">Serie</th>
                          <th className="py-2.5 px-3">Remito Ing.</th>
                          <th className="py-2.5 px-3">F. Ingreso</th>
                          <th className="py-2.5 px-3">Estado en Sync</th>
                          <th className="py-2.5 px-3">Motivo (BD_PLANTA)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredAmbiguous.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-10 text-center text-slate-400">
                              No se detectaron coincidencias ambiguas.
                            </td>
                          </tr>
                        ) : (
                          filteredAmbiguous.slice(pageStart, pageStart + PAGE_SIZE).map((a) => (
                            <tr key={a.excelRow.rowId} className="hover:bg-rose-50/40 align-top">
                              <td className="py-2.5 px-3 font-mono whitespace-nowrap text-slate-700">
                                {a.excelRow.sheetName} · fila {a.excelRow.excelRow}
                              </td>
                              <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                                {a.excelRow.cliente}
                              </td>
                              <td className="py-2.5 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                                {a.excelRow.values.SERIE}
                              </td>
                              <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                                {a.excelRow.values.REMITO_INGRESO || '—'}
                              </td>
                              <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                                <DateValueBadge value={a.excelRow.values.FECHA_INGRESO} />
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
                                  AMBIGUO · No seleccionable
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-rose-900">
                                <div>{a.reason}</div>
                                {a.candidateRecords.length > 0 && (
                                  <div className="mt-1 text-[10px] font-mono text-slate-500">
                                    Filas candidatas:{' '}
                                    {a.candidateRecords
                                      .map(
                                        (cr) =>
                                          `${cr.id} (Remito: ${cr.remitoIngreso || 'vacío'}, F.Ing: ${cr.fechaIngreso || 'vacío'})`
                                      )
                                      .join(' · ')}
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  )}

                  {activeTab === 'warnings' && (
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-700">
                        <tr>
                          <th className="py-2.5 px-3">Pestaña</th>
                          <th className="py-2.5 px-3">Fila</th>
                          <th className="py-2.5 px-3">Serie</th>
                          <th className="py-2.5 px-3">Campo</th>
                          <th className="py-2.5 px-3">Valor original</th>
                          <th className="py-2.5 px-3">Tipo</th>
                          <th className="py-2.5 px-3">Detalle</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredWarnings.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-10 text-center text-slate-400">
                              Sin advertencias detectadas en el archivo Excel.
                            </td>
                          </tr>
                        ) : (
                          filteredWarnings.slice(pageStart, pageStart + PAGE_SIZE).map((w) => (
                            <tr key={w.id} className="hover:bg-red-50/30">
                              <td className="py-2 px-3 font-semibold text-slate-900 whitespace-nowrap">{w.sheetName}</td>
                              <td className="py-2 px-3 font-mono whitespace-nowrap">{w.excelRow}</td>
                              <td className="py-2 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">{w.serie}</td>
                              <td className="py-2 px-3 font-mono whitespace-nowrap">{w.field || '—'}</td>
                              <td className="py-2 px-3 font-mono text-red-700 whitespace-nowrap">
                                {w.originalValue || '—'}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                    w.severity === 'blocking'
                                      ? 'bg-red-100 text-red-800'
                                      : 'bg-amber-100 text-amber-800'
                                  }`}
                                >
                                  {w.severity === 'blocking' ? 'Fila excluida' : 'Advertencia'}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-slate-700">{w.message}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  )}

                  {activeTab === 'unchanged' && (
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="sticky top-0 bg-slate-100 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-700">
                        <tr>
                          <th className="py-2.5 px-3">Cliente</th>
                          <th className="py-2.5 px-3">Envío</th>
                          <th className="py-2.5 px-3">Serie</th>
                          <th className="py-2.5 px-3">Remito Ing.</th>
                          <th className="py-2.5 px-3">F. Ingreso</th>
                          <th className="py-2.5 px-3">Estado</th>
                          <th className="py-2.5 px-3">Factura</th>
                          <th className="py-2.5 px-3 text-right">Precio</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredUnchanged.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="py-10 text-center text-slate-400">
                              No hay filas sin cambios.
                            </td>
                          </tr>
                        ) : (
                          filteredUnchanged.slice(pageStart, pageStart + PAGE_SIZE).map((u) => (
                            <tr key={u.excelRow.rowId} className="hover:bg-slate-50">
                              <td className="py-2 px-3 font-semibold text-slate-800">{u.excelRow.cliente}</td>
                              <td className="py-2 px-3 font-mono">{u.excelRow.values.ENVIO || '—'}</td>
                              <td className="py-2 px-3 font-mono font-bold text-slate-900">{u.excelRow.values.SERIE}</td>
                              <td className="py-2 px-3 font-mono">{u.excelRow.values.REMITO_INGRESO || '—'}</td>
                              <td className="py-2 px-3 font-mono">
                                <DateValueBadge value={u.excelRow.values.FECHA_INGRESO} />
                              </td>
                              <td className="py-2 px-3">{u.excelRow.values.ESTADO}</td>
                              <td className="py-2 px-3 font-mono">{u.excelRow.values.FACTURA || '—'}</td>
                              <td className="py-2 px-3 font-mono text-right">
                                {u.excelRow.precioHasValue ? formatCurrency(u.excelRow.values.PRECIO) : '—'}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  )}
                </div>

                {/* Pagination Bar */}
                {activeListLength > PAGE_SIZE && (
                  <div className="px-4 py-2 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                    <span>
                      Mostrando {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, activeListLength)} de{' '}
                      <strong className="font-mono">{activeListLength}</strong>
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={safePage <= 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        className="p-1 rounded border border-slate-300 bg-white disabled:opacity-40"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                      <span className="px-2 font-mono font-bold">
                        {safePage}/{totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={safePage >= totalPages}
                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                        className="p-1 rounded border border-slate-300 bg-white disabled:opacity-40"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* PASO 4: SYNCING */}
          {step === 'syncing' && syncProgress && (
            <div className="max-w-lg mx-auto py-12 space-y-5 text-center">
              <Loader2 className="w-10 h-10 text-orange-500 animate-spin mx-auto" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Sincronizando con Google Sheets (BD_PLANTA)...
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Lote {Math.max(1, syncProgress.batchIndex)} de {syncProgress.totalBatches} ·{' '}
                  <span className="font-mono font-bold">
                    {syncProgress.completedItems}/{syncProgress.totalItems}
                  </span>{' '}
                  registros procesados
                </p>
              </div>

              <div className="w-full h-3 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-orange-500 transition-all duration-300"
                  style={{
                    width: `${Math.round(
                      (syncProgress.completedItems / Math.max(1, syncProgress.totalItems)) * 100
                    )}%`,
                  }}
                />
              </div>

              <div className="grid grid-cols-3 gap-3 text-xs pt-2">
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200">
                  <div className="text-emerald-700 font-semibold">Creados</div>
                  <div className="font-mono font-bold text-lg text-emerald-700">
                    {syncProgress.summary.created}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200">
                  <div className="text-amber-700 font-semibold">Actualizados</div>
                  <div className="font-mono font-bold text-lg text-amber-700">
                    {syncProgress.summary.updated}
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-600 font-semibold">Errores</div>
                  <div className="font-mono font-bold text-lg text-slate-800">
                    {syncProgress.summary.errors}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* PASO 5: RESULT */}
          {step === 'result' && (
            <div className="max-w-2xl mx-auto py-6 space-y-5">
              {syncError ? (
                <div className="p-5 rounded-2xl bg-red-50 border border-red-200 flex items-start gap-3 text-red-800">
                  <AlertCircle className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sm font-bold">Error durante la sincronización</h3>
                    <p className="text-xs mt-1">{syncError}</p>
                  </div>
                </div>
              ) : (
                syncResult && (
                  <>
                    {syncResult.summary.errors > 0 ? (
                      <div className="p-5 rounded-2xl bg-amber-50 border border-amber-200 flex items-start gap-3.5 text-amber-950">
                        <AlertTriangle className="w-8 h-8 text-amber-600 shrink-0 mt-0.5" />
                        <div>
                          <h3 className="text-sm font-bold">
                            Sincronización finalizada con {syncResult.summary.errors}{' '}
                            {syncResult.summary.errors === 1 ? 'error' : 'errores'}
                          </h3>
                          <p className="text-xs text-amber-800 mt-0.5">
                            Algunos registros no pudieron guardarse en BD_PLANTA. Revisa el detalle inferior (si actualizaste Code.gs recientemente, recuerda implementar una nueva versión en Google Apps Script).
                          </p>
                        </div>
                      </div>
                    ) : (
                      <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center gap-3.5 text-emerald-900">
                        <CheckCircle2 className="w-8 h-8 text-emerald-600 shrink-0" />
                        <div>
                          <h3 className="text-sm font-bold">
                            Sincronización completada y tablero actualizado
                          </h3>
                          <p className="text-xs text-emerald-800 mt-0.5">
                            Los cambios se escribieron en BD_PLANTA y se registró la auditoría en IMPORT_LOG.
                          </p>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-3 text-center">
                      <div className="p-4 rounded-xl bg-white border border-slate-200">
                        <div className="text-[11px] font-bold uppercase text-emerald-700">Creados</div>
                        <div className="text-3xl font-extrabold font-mono tabular-nums text-emerald-600 mt-1">
                          {syncResult.summary.created}
                        </div>
                      </div>
                      <div className="p-4 rounded-xl bg-white border border-slate-200">
                        <div className="text-[11px] font-bold uppercase text-amber-700">Actualizados</div>
                        <div className="text-3xl font-extrabold font-mono tabular-nums text-amber-600 mt-1">
                          {syncResult.summary.updated}
                        </div>
                      </div>
                      <div className="p-4 rounded-xl bg-white border border-slate-200">
                        <div className="text-[11px] font-bold uppercase text-red-700">Errores</div>
                        <div
                          className={`text-3xl font-extrabold font-mono tabular-nums mt-1 ${
                            syncResult.summary.errors > 0 ? 'text-red-600' : 'text-slate-400'
                          }`}
                        >
                          {syncResult.summary.errors}
                        </div>
                      </div>
                    </div>

                    {syncResult.backupSheetName && (
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center gap-2 text-slate-700">
                        <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>
                          Copia de respaldo automática creada:{' '}
                          <strong className="font-mono text-slate-900">
                            {syncResult.backupSheetName}
                          </strong>
                        </span>
                      </div>
                    )}

                    {failedItems.length > 0 && (
                      <div className="border border-red-200 rounded-xl overflow-hidden">
                        <div className="px-4 py-2 bg-red-50 text-red-800 font-bold text-xs">
                          Detalle de errores ({failedItems.length})
                        </div>
                        <div className="max-h-48 overflow-y-auto divide-y divide-red-100">
                          {failedItems.map((fi) => (
                            <div key={fi.index} className="px-4 py-2 text-xs text-red-700">
                              <span className="font-mono font-bold">#{fi.index + 1} [{fi.code}]</span>:{' '}
                              {fi.message}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          {step === 'upload' && (
            <>
              <span className="text-[11px] text-slate-500">
                El análisis se ejecuta localmente antes de modificar Google Sheets.
              </span>
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors"
              >
                Cancelar
              </button>
            </>
          )}

          {step === 'analyzing' && (
            <span className="text-[11px] text-slate-500">Procesando archivo...</span>
          )}

          {step === 'review' && diff && (
            <>
              <span className="text-[11px] text-slate-500">
                Columnas protegidas de planta (FIT, N° Interno, Diseños, Links) no se sobreescriben.
              </span>
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={resetWizard}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  Cambiar archivo
                </button>
                <button
                  type="button"
                  disabled={diff.batchItems.length === 0 || !appsScriptUrl.trim()}
                  onClick={handleConfirmSync}
                  className="flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-orange-600 hover:bg-orange-500 disabled:opacity-45 disabled:cursor-not-allowed rounded-lg shadow-sm transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>
                    Confirmar y Sincronizar ({diff.batchItems.length}{' '}
                    {diff.batchItems.length === 1 ? 'registro' : 'registros'})
                  </span>
                </button>
              </div>
            </>
          )}

          {step === 'syncing' && (
            <span className="text-[11px] text-slate-500">
              No cierre esta ventana hasta finalizar el envío de lotes...
            </span>
          )}

          {step === 'result' && (
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={resetWizard}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors"
              >
                Importar otro archivo
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
              >
                Cerrar
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
