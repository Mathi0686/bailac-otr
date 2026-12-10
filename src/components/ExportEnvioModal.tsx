import React, { useState, useMemo, useEffect } from 'react';
import {
  FileSpreadsheet,
  Download,
  X,
  Check,
  Layers,
  AlertCircle,
  Mail,
  Copy,
  CheckCircle2,
  Ban,
  Info,
} from 'lucide-react';
import { OtrRecord } from '../types';
import {
  exportEnvioToExcel,
  buildEnvioOutlookEmail,
  copyRichHtmlToClipboard,
  filterEnvioRecords,
  isRecordBaja,
  normalizeEnvioLabel,
  encodeEnvioGroupKey,
} from '../services/dataService';

interface ExportEnvioModalProps {
  isOpen: boolean;
  onClose: () => void;
  records: OtrRecord[];
}

interface EnvioClientGroup {
  key: string; // encodeEnvioGroupKey(cliente, envio)
  cliente: string;
  envio: string;
  shortTag: string;
  count: number;
  bajaCount: number;
}

function parseEnvioSortOrder(envio: string): { kind: 'new' | 'legacy' | 'other'; year: number; num: number } {
  const newMatch = envio.match(/^(\d+)\s*°?\s*ENVIO(?:\s+(\d{4}))?/i);
  if (newMatch) {
    return {
      kind: 'new',
      num: parseInt(newMatch[1], 10) || 0,
      year: newMatch[2] ? parseInt(newMatch[2], 10) : 0,
    };
  }
  const legacyMatch = envio.match(/^E\s*(\d+)$/i);
  if (legacyMatch) {
    return {
      kind: 'legacy',
      year: 0,
      num: parseInt(legacyMatch[1], 10) || 0,
    };
  }
  return { kind: 'other', year: 0, num: 0 };
}

function compareEnvioGroups(a: EnvioClientGroup, b: EnvioClientGroup): number {
  const cliCmp = a.cliente.localeCompare(b.cliente);
  if (cliCmp !== 0) return cliCmp;

  const pa = parseEnvioSortOrder(a.envio);
  const pb = parseEnvioSortOrder(b.envio);

  if (pa.kind !== pb.kind) {
    // Mostrar primero formato actual ("N° ENVIO AAAA"), luego históricos ("E3", "E7")
    const rank = { new: 0, legacy: 1, other: 2 };
    return rank[pa.kind] - rank[pb.kind];
  }
  if (pa.year !== pb.year) {
    return pb.year - pa.year; // Años más recientes arriba
  }
  if (pa.num !== pb.num) {
    return pa.num - pb.num;
  }
  return a.envio.localeCompare(b.envio, undefined, { numeric: true });
}

function getShortEnvioBadge(envio: string): string {
  const mNew = envio.match(/^(\d+)\s*°?\s*ENVIO(?:\s+(\d{4}))?/i);
  if (mNew) {
    return mNew[2] ? `${mNew[1]}°·${mNew[2].slice(-2)}` : `${mNew[1]}°`;
  }
  if (envio.length <= 6) return envio;
  return envio.slice(0, 6);
}

export const ExportEnvioModal: React.FC<ExportEnvioModalProps> = ({
  isOpen,
  onClose,
  records = [],
}) => {
  const safeRecords = useMemo(() => (Array.isArray(records) ? records : []), [records]);

  // Agrupar siempre por CLIENTE + ENVIO, excluyendo registros con ENVIO vacío
  const { assignedGroups, totalAssignedCount, excludedEmptyCount } = useMemo(() => {
    const map = new Map<string, EnvioClientGroup>();
    let emptyCount = 0;
    let assignedCount = 0;

    safeRecords.forEach((r) => {
      if (!r) return;
      const normEnvio = normalizeEnvioLabel(r.envio);
      if (!normEnvio) {
        emptyCount++;
        return;
      }

      assignedCount++;
      const cliente = (r.cliente || 'SIN CLIENTE').trim().toUpperCase().replace(/\s+/g, ' ');
      const groupKey = encodeEnvioGroupKey(cliente, normEnvio);
      const baja = isRecordBaja(r);

      let group = map.get(groupKey);
      if (!group) {
        group = {
          key: groupKey,
          cliente,
          envio: normEnvio,
          shortTag: getShortEnvioBadge(normEnvio),
          count: 0,
          bajaCount: 0,
        };
        map.set(groupKey, group);
      }

      group.count++;
      if (baja) group.bajaCount++;
    });

    const groups = Array.from(map.values());
    groups.sort(compareEnvioGroups);

    return {
      assignedGroups: groups,
      totalAssignedCount: assignedCount,
      excludedEmptyCount: emptyCount,
    };
  }, [safeRecords]);

  // Selección actual: 'ALL' o clave compuesta CLIENTE:::ENVIO
  const [selectedEnvio, setSelectedEnvio] = useState<string>('ALL');
  const [exportError, setExportError] = useState<string | null>(null);
  const [outlookNotice, setOutlookNotice] = useState<string | null>(null);
  const [isPreparingMail, setIsPreparingMail] = useState<boolean>(false);

  // Mantener selección sincronizada cuando cambian los registros o se abre el modal
  useEffect(() => {
    if (isOpen) {
      setExportError(null);
      setOutlookNotice(null);
      setIsPreparingMail(false);
      if (selectedEnvio !== 'ALL') {
        const exists = assignedGroups.some((g) => g.key === selectedEnvio);
        if (!exists) {
          setSelectedEnvio(assignedGroups.length > 0 ? assignedGroups[0].key : 'ALL');
        }
      }
    }
  }, [isOpen, assignedGroups]);

  const currentSelectionMeta = useMemo(() => {
    const selectedRecords = filterEnvioRecords(safeRecords, selectedEnvio);
    const bajaCount = selectedRecords.filter(isRecordBaja).length;

    if (selectedEnvio === 'ALL') {
      return {
        total: selectedRecords.length,
        bajaCount,
        label: 'Todos los Envíos con Lote Asignado',
      };
    }

    const foundGroup = assignedGroups.find((g) => g.key === selectedEnvio);
    return {
      total: selectedRecords.length,
      bajaCount,
      label: foundGroup ? `${foundGroup.cliente} · ${foundGroup.envio}` : selectedEnvio,
    };
  }, [selectedEnvio, assignedGroups, safeRecords]);

  if (!isOpen) return null;

  const handleExport = () => {
    try {
      setExportError(null);
      setOutlookNotice(null);
      const success = exportEnvioToExcel(safeRecords, selectedEnvio);
      if (success) {
        onClose();
      }
    } catch (err: any) {
      console.error('Error al exportar lote de envío:', err);
      setExportError(err?.message || 'Error inesperado al generar el archivo Excel.');
    }
  };

  const handleCopyTableOnly = async () => {
    try {
      setExportError(null);
      const payload = buildEnvioOutlookEmail(safeRecords, selectedEnvio);
      const copied = await copyRichHtmlToClipboard(payload.htmlClipboard, payload.plainClipboard);
      if (copied) {
        setOutlookNotice(
          `Tabla copiada (${payload.count} neumáticos · ${payload.totalFormatted}). Péguela en Outlook con Ctrl + V.`
        );
      } else {
        setExportError('No se pudo acceder al portapapeles en este navegador.');
      }
    } catch (err: any) {
      setExportError(err?.message || 'Error al copiar la tabla.');
    }
  };

  const handleSendOutlook = async () => {
    if (isPreparingMail) return;
    setIsPreparingMail(true);
    setExportError(null);
    setOutlookNotice(null);
    try {
      const payload = buildEnvioOutlookEmail(safeRecords, selectedEnvio);
      const copied = await copyRichHtmlToClipboard(payload.htmlClipboard, payload.plainClipboard);

      const link = document.createElement('a');
      link.href = payload.mailtoUrl;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      setTimeout(() => {
        try {
          document.body.removeChild(link);
        } catch {
          // ignore
        }
      }, 200);

      setOutlookNotice(
        copied
          ? `¡Correo preparado y tabla copiada (${payload.count} unid.)! En Outlook, presione Ctrl + V en el cuerpo del mensaje para pegar la tabla con sus enlaces de "Descargar OC".`
          : `Se abrió Outlook con el asunto y mensaje de facturación. Use "Copiar Tabla" para pegarla en el correo.`
      );
    } catch (err: any) {
      console.error('Error al abrir Outlook:', err);
      setExportError(err?.message || 'No se pudo preparar el correo para Outlook.');
    } finally {
      setIsPreparingMail(false);
    }
  };

  const isAllEnvioEmpty = assignedGroups.length === 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-fadeIn">
      <div className="relative w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden">
        {/* Top Accent Bar */}
        <div className="h-2 w-full bg-gradient-to-r from-emerald-600 via-teal-500 to-slate-900" />

        <div className="p-6">
          {/* Close button */}
          <button
            onClick={onClose}
            className="absolute top-4 right-4 p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
            title="Cerrar ventana"
          >
            <X className="w-5 h-5" />
          </button>

          {/* Header */}
          <div className="flex items-center gap-3.5 mb-4">
            <div className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shadow-sm shrink-0">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Exportar Lote de Envío para Pagos</h3>
              <p className="text-xs text-slate-500">
                Agrupado por Cliente + Envío (compatible con formato nuevo e histórico E3/E7)
              </p>
            </div>
          </div>

          {/* Column Notice */}
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl mb-3 text-xs text-slate-600">
            <div className="flex items-center gap-1.5 font-bold text-slate-800 mb-1">
              <Check className="w-3.5 h-3.5 text-emerald-600" />
              <span>Se descargan TODAS las filas del lote (remarcando BAJAS) con las columnas:</span>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[11px] font-mono text-slate-700 font-semibold mt-1">
              {['MARCA', 'MEDIDA', 'SERIE', 'SOLPED', 'HES', 'PRECIO', 'O. C.', 'DESCARGAR OC', 'CONDICIÓN'].map((col) => (
                <span
                  key={col}
                  className={`px-2 py-0.5 border rounded shadow-2xs ${
                    col === 'DESCARGAR OC'
                      ? 'bg-sky-50 border-sky-300 text-sky-800'
                      : col === 'CONDICIÓN'
                      ? 'bg-red-50 border-red-300 text-red-800'
                      : 'bg-white border-slate-300 text-slate-700'
                  }`}
                >
                  {col}
                </span>
              ))}
            </div>
          </div>

          {currentSelectionMeta.bajaCount > 0 && (
            <div className="p-2.5 mb-3 bg-red-50 border border-red-200 rounded-xl flex items-center justify-between gap-2 text-red-800 text-xs">
              <div className="flex items-center gap-2">
                <Ban className="w-4 h-4 text-red-600 shrink-0" />
                <span>
                  Este envío incluye <strong>{currentSelectionMeta.bajaCount} unidad(es) DADA(S) DE BAJA</strong>: se exportan igualmente y se remarcan con <strong className="font-mono">[BAJA]</strong> y resumen separado.
                </span>
              </div>
            </div>
          )}

          {/* Informative notice when records without ENVIO are excluded */}
          {excludedEmptyCount > 0 && !isAllEnvioEmpty && (
            <div className="p-2.5 mb-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center gap-2 text-slate-600 text-[11px]">
              <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>
                <strong className="text-slate-800">{excludedEmptyCount}</strong> registro(s) con campo <span className="font-mono">ENVIO</span> vacío quedan excluidos de la exportación.
              </span>
            </div>
          )}

          {/* Informative notice if ALL ENVIO values are empty */}
          {isAllEnvioEmpty && (
            <div className="p-3 mb-4 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-2.5 text-amber-800 text-xs">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">No hay registros con envío asignado</p>
                <p className="text-amber-700 text-[11px] mt-0.5">
                  Todos los registros filtrados ({safeRecords.length}) tienen la columna ENVIO vacía y quedan fuera de la exportación de pagos.
                </p>
              </div>
            </div>
          )}

          {/* Error message banner if export failed */}
          {exportError && (
            <div className="p-3 mb-4 bg-red-50 border border-red-200 rounded-xl flex items-center gap-2 text-red-700 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-500" />
              <span>{exportError}</span>
            </div>
          )}

          {/* Outlook / Clipboard confirmation banner */}
          {outlookNotice && (
            <div className="p-3 mb-4 bg-sky-50 border border-sky-200 rounded-xl flex items-start gap-2.5 text-sky-900 text-xs">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-sky-600 mt-0.5" />
              <span className="leading-relaxed font-medium">{outlookNotice}</span>
            </div>
          )}

          {/* Envio Selection List */}
          <div className="mb-4">
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
              Cliente y Lote de Envío a Exportar:
            </label>
            <div className="max-h-60 overflow-y-auto space-y-2 pr-1 border border-slate-200 rounded-xl p-2 bg-slate-50/50">
              {/* Option 1: All records WITH valid ENVIO */}
              <button
                type="button"
                disabled={totalAssignedCount === 0}
                onClick={() => setSelectedEnvio('ALL')}
                className={`w-full flex items-center justify-between p-3 rounded-lg border text-left transition-all ${
                  totalAssignedCount === 0
                    ? 'bg-slate-100 border-slate-200 opacity-50 cursor-not-allowed'
                    : selectedEnvio === 'ALL'
                    ? 'bg-emerald-50 border-emerald-500 ring-2 ring-emerald-500/20 shadow-xs'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`w-8 h-8 rounded-md flex items-center justify-center font-bold text-xs shrink-0 ${
                      selectedEnvio === 'ALL' && totalAssignedCount > 0
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    <Layers className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900">Todos los Envíos con Lote Asignado</div>
                    <div className="text-[11px] text-slate-500">
                      Consolidado de registros con ENVIO informado
                    </div>
                  </div>
                </div>
                <span className="text-xs font-mono font-bold text-emerald-700 bg-emerald-100/70 px-2 py-0.5 rounded shrink-0">
                  {totalAssignedCount} unid.
                </span>
              </button>

              {/* Individual CLIENTE + ENVIO groups ("1° ENVIO 2026", "E3", "E7", etc.) */}
              {assignedGroups.map((opt) => {
                const isSelected = selectedEnvio === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setSelectedEnvio(opt.key)}
                    className={`w-full flex items-center justify-between gap-2 p-3 rounded-lg border text-left transition-all ${
                      isSelected
                        ? 'bg-emerald-50 border-emerald-500 ring-2 ring-emerald-500/20 shadow-xs'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`min-w-[3.25rem] px-1.5 h-8 rounded-md flex items-center justify-center font-mono font-bold text-[11px] shrink-0 ${
                          isSelected ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {opt.shortTag}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">{opt.envio}</div>
                        <div className="text-[11px] font-medium text-slate-500 truncate">
                          {opt.cliente}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {opt.bajaCount > 0 && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-red-100 text-red-700 border border-red-200">
                          {opt.bajaCount} BAJA
                        </span>
                      )}
                      <span
                        className={`text-xs font-mono font-bold px-2 py-0.5 rounded ${
                          isSelected
                            ? 'text-emerald-700 bg-emerald-100/70'
                            : 'text-slate-600 bg-slate-100'
                        }`}
                      >
                        {opt.count} unid.
                      </span>
                    </div>
                  </button>
                );
              })}

              {/* Empty state if no assigned groups exist */}
              {assignedGroups.length === 0 && (
                <div className="py-5 text-center text-xs text-slate-400">
                  No hay lotes con envío asignado en los registros actuales.
                </div>
              )}
            </div>
          </div>

          {/* Action Buttons */}
          <div className="space-y-2.5 pt-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleExport}
                disabled={currentSelectionMeta.total === 0}
                className={`flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-bold text-white shadow-md transition-all ${
                  currentSelectionMeta.total === 0
                    ? 'bg-slate-300 cursor-not-allowed opacity-70'
                    : 'bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99]'
                }`}
              >
                <Download className="w-4 h-4" />
                <span>Descargar Excel ({currentSelectionMeta.total})</span>
              </button>

              <button
                type="button"
                onClick={handleSendOutlook}
                disabled={currentSelectionMeta.total === 0 || isPreparingMail}
                title="Copia la tabla con formato y abre Outlook de escritorio con el mensaje para facturación"
                className={`flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-bold text-white shadow-md transition-all ${
                  currentSelectionMeta.total === 0 || isPreparingMail
                    ? 'bg-slate-300 cursor-not-allowed opacity-70'
                    : 'bg-sky-700 hover:bg-sky-600 active:scale-[0.99]'
                }`}
              >
                <Mail className="w-4 h-4" />
                <span>{isPreparingMail ? 'Abriendo Outlook...' : 'Enviar por Outlook'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyTableOnly}
                disabled={currentSelectionMeta.total === 0}
                className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-colors"
                title="Copia la tabla HTML con los enlaces Descargar OC para pegarla manualmente en un correo"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copiar Tabla</span>
              </button>

              <button
                type="button"
                onClick={onClose}
                className="py-2 px-4 text-xs font-bold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="bg-slate-50 px-6 py-2.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
          <span>Formato oficial XLSX compatible con Excel y Google Sheets</span>
          <span className="font-semibold text-slate-600">BAILAC ARGENTINA SRL</span>
        </div>
      </div>
    </div>
  );
};
