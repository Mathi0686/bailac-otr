import React, { useState, useRef, useEffect } from 'react';
import {
  RefreshCw,
  Tv,
  LogOut,
  HardHat,
  Clock,
  Minimize2,
  Settings,
  Lock,
  FileSpreadsheet,
  Menu,
  ChevronDown,
} from 'lucide-react';

interface HeaderProps {
  activeTab: 'operaciones' | 'gestion';
  onTabChange: (tab: 'operaciones' | 'gestion') => void;
  onRefresh: () => void;
  isRefreshing: boolean;
  secondsUntilAutoRefresh: number;
  tvMode: boolean;
  onToggleTvMode: () => void;
  onOpenSettings: () => void;
  onOpenExcelSync?: () => void;
  onLogout: () => void;
  totalRecordsCount: number;
  lastUpdated: Date;
  isGestionUnlocked?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onTabChange,
  onRefresh,
  isRefreshing,
  secondsUntilAutoRefresh,
  tvMode,
  onToggleTvMode,
  onOpenSettings,
  onOpenExcelSync,
  onLogout,
  isGestionUnlocked = false,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const formatTimer = (totalSecs: number) => {
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  // Dedicated Ultra-Clean TV Mode Header
  if (tvMode) {
    return (
      <header className="sticky top-0 z-40 bg-slate-950 border-b border-slate-800 text-white shadow-xl">
        <div className="max-w-[1920px] mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-orange-600 flex items-center justify-center text-white shadow-lg shadow-orange-600/30 shrink-0">
              <HardHat className="w-6 h-6 text-white" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xl font-black tracking-tight text-white">
                  BAILAC <span className="text-orange-500 font-extrabold">OTR</span>
                </span>
                <span className="text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-orange-500/20 text-orange-400 border border-orange-500/30">
                  Minería
                </span>
                <span className="text-xs font-semibold px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                  Modo TV de Planta
                </span>
              </div>
              <p className="text-xs text-slate-400 font-medium">
                Monitoreo Continuo en Tiempo Real · Auto-actualización cada 15 min
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-400">
              <Clock className="w-3.5 h-3.5 text-amber-400 animate-pulse" />
              <span>Sincronización:</span>
              <span className="font-mono font-bold text-amber-300">{formatTimer(secondsUntilAutoRefresh)}</span>
            </div>

            <button
              onClick={onToggleTvMode}
              className="flex items-center gap-2 px-4 py-2 text-xs font-bold rounded-xl bg-orange-500 hover:bg-orange-600 text-slate-950 shadow-md transition-all hover:scale-[1.02] active:scale-[0.98] whitespace-nowrap"
              title="Volver al modo normal con todos los filtros y controles"
            >
              <Minimize2 className="w-4 h-4" />
              <span>Salir de Modo TV</span>
            </button>
          </div>
        </div>
      </header>
    );
  }

  // Standard Header Mode (compacto, sin desborde horizontal, opciones agrupadas en menú desplegable)
  return (
    <header className="sticky top-0 z-40 bg-slate-900 border-b border-slate-800 text-white shadow-md">
      <div className="max-w-[1720px] mx-auto px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
        {/* Zone 1: Brand Wordmark */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-9 h-9 rounded-xl bg-orange-600 flex items-center justify-center text-white shadow-sm font-extrabold shrink-0">
            <HardHat className="w-5 h-5 text-white" />
          </div>
          <div className="flex flex-col">
            <div className="flex items-center gap-2">
              <span className="text-base sm:text-lg font-extrabold tracking-tight text-white whitespace-nowrap">
                BAILAC <span className="text-orange-500 font-bold">OTR</span>
              </span>
              <span className="hidden xl:inline-block text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                Minería
              </span>
            </div>
            <span className="hidden sm:block text-[11px] text-slate-400 font-medium whitespace-nowrap">
              Monitoreo Planta & Gestión
            </span>
          </div>
        </div>

        {/* Zone 2: Navigation Tabs */}
        <nav className="order-3 md:order-2 w-full md:w-auto flex items-center justify-center gap-1 p-1 bg-slate-950/70 border border-slate-800 rounded-xl shrink-0">
          <button
            onClick={() => onTabChange('operaciones')}
            className={`flex-1 md:flex-none px-3 sm:px-4 py-1.5 sm:py-2 text-xs font-bold rounded-lg transition-all whitespace-nowrap ${
              activeTab === 'operaciones'
                ? 'bg-orange-500 text-slate-950 shadow-md font-extrabold'
                : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
            }`}
          >
            Vista 1: Operaciones
          </button>
          <button
            onClick={() => onTabChange('gestion')}
            className={`flex-1 md:flex-none flex items-center justify-center gap-1.5 px-3 sm:px-4 py-1.5 sm:py-2 text-xs font-bold rounded-lg transition-all whitespace-nowrap ${
              activeTab === 'gestion'
                ? 'bg-orange-500 text-slate-950 shadow-md font-extrabold'
                : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
            }`}
          >
            {!isGestionUnlocked && <Lock className="w-3 h-3 text-amber-400 shrink-0" />}
            <span>Vista 2: Gestión</span>
          </button>
        </nav>

        {/* Zone 3: Acciones principales + Menú desplegable */}
        <div className="order-2 md:order-3 flex items-center gap-2 shrink-0">
          {/* Acción principal: Sincronizar desde Excel */}
          {onOpenExcelSync && (
            <button
              onClick={onOpenExcelSync}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-slate-950 bg-orange-500 hover:bg-orange-400 active:scale-95 rounded-lg transition-all shadow-sm whitespace-nowrap"
              title="Importar y sincronizar datos desde Excel Matriz de Neumáticos (.xlsx)"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Sincronizar desde Excel</span>
              <span className="sm:hidden">Sync Excel</span>
            </button>
          )}

          {/* Actualizar rápido */}
          <button
            onClick={onRefresh}
            disabled={isRefreshing}
            className="flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-700 active:scale-95 border border-slate-700 rounded-lg transition-all disabled:opacity-50 whitespace-nowrap"
            title={`Sincronizar datos ahora (próxima auto-actualización en ${formatTimer(secondsUntilAutoRefresh)})`}
          >
            <RefreshCw className={`w-3.5 h-3.5 text-orange-400 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span className="hidden xl:inline">Actualizar</span>
          </button>

          {/* Menú desplegable que agrupa las demás opciones */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              className={`flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-all whitespace-nowrap ${
                menuOpen
                  ? 'bg-slate-700 text-white border-orange-500/60'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
              }`}
              title="Abrir menú de opciones"
            >
              <Menu className="w-4 h-4 text-orange-400 shrink-0" />
              <span className="hidden sm:inline">Opciones</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 transition-transform ${menuOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-64 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl py-1.5 z-50 text-xs text-slate-200"
              >
                {/* Indicador de auto-actualización */}
                <div className="px-3.5 py-2 border-b border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
                  <span className="flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-amber-400" />
                    <span>Auto-refresco</span>
                  </span>
                  <span className="font-mono font-bold text-amber-300">
                    {formatTimer(secondsUntilAutoRefresh)}
                  </span>
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onToggleTvMode();
                  }}
                  className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left hover:bg-slate-800 transition-colors"
                >
                  <Tv className="w-4 h-4 text-orange-400 shrink-0" />
                  <div>
                    <div className="font-semibold text-white">Modo TV de Planta</div>
                    <div className="text-[10px] text-slate-400">Pantalla limpia para monitoreo</div>
                  </div>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenSettings();
                  }}
                  className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left hover:bg-slate-800 transition-colors"
                >
                  <Settings className="w-4 h-4 text-orange-400 shrink-0" />
                  <div>
                    <div className="font-semibold text-white">Configuración</div>
                    <div className="text-[10px] text-slate-400">Conexión Google Sheets, URL y Code.gs</div>
                  </div>
                </button>

                <div className="my-1 border-t border-slate-800" />

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onLogout();
                  }}
                  className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left text-red-400 hover:bg-red-950/40 hover:text-red-300 transition-colors"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span className="font-semibold">Cerrar Sesión</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
