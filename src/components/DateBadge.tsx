import React from 'react';
import { formatDateDisplay, parseFechaSegura } from '../services/dataService';

interface DateValueBadgeProps {
  value: string | Date | undefined | null;
  emptyText?: string;
  className?: string;
}

/**
 * Renderiza una fecha en formato DD/MM/AAAA o un badge/chip distintivo
 * cuando la celda contiene un token válido de texto (BAJA, SINFECHA, ATEN.).
 */
export const DateValueBadge: React.FC<DateValueBadgeProps> = ({
  value,
  emptyText = '—',
  className = '',
}) => {
  const parsed = parseFechaSegura(value);

  if (parsed.tipo === 'vacio') {
    return <span className={className}>{emptyText}</span>;
  }

  if (parsed.tipo === 'token') {
    const token = parsed.texto;
    const badgeClass =
      token === 'BAJA'
        ? 'bg-red-100 text-red-700 border-red-200'
        : token === 'ATEN.'
        ? 'bg-amber-100 text-amber-800 border-amber-200'
        : 'bg-slate-100 text-slate-600 border-slate-300';

    return (
      <span
        className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-mono font-bold tracking-wide uppercase ${badgeClass} ${className}`}
        title={`Texto especial en columna de fecha: ${token}`}
      >
        {token}
      </span>
    );
  }

  return <span className={className}>{formatDateDisplay(parsed.date)}</span>;
};
