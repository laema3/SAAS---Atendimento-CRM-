import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Search,
  Tag,
  X,
} from 'lucide-react';
import { SaasSegmentItem } from '../types/crm';

interface SegmentPickerProps {
  segments: SaasSegmentItem[];
  value: string;
  onChange: (segmentId: string) => void;
  placeholder?: string;
  fallbackLabel?: string;
  variant?: 'light' | 'dark';
  required?: boolean;
  disabled?: boolean;
}

export const SegmentPicker: React.FC<SegmentPickerProps> = ({
  segments,
  value,
  onChange,
  placeholder = 'Selecione a categoria / segmento...',
  fallbackLabel,
  variant = 'light',
  disabled = false,
}) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const options = useMemo(() => {
    const list: SaasSegmentItem[] = [...segments];
    if (value && !list.some((s) => s.id === value)) {
      list.unshift({
        id: value,
        label: fallbackLabel || value,
        hasScheduling: false,
      });
    }
    return list;
  }, [segments, value, fallbackLabel]);

  const selectedSegment = useMemo(
    () => options.find((s) => s.id === value) || null,
    [options, value]
  );

  const filteredOptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (s) =>
        s.label.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        (s.hasScheduling && 'agendamento'.includes(q)) ||
        (s.hasWhatsappOrders && 'pedidos whatsapp delivery'.includes(q))
    );
  }, [options, search]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  // Focus search & scroll active item into view when opened
  useEffect(() => {
    if (!open) {
      setSearch('');
      return;
    }
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
      const activeEl = listRef.current?.querySelector<HTMLElement>('[data-selected="true"]');
      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest' });
      }
    }, 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  const scrollListBy = (delta: number) => {
    if (!listRef.current) return;
    listRef.current.scrollBy({ top: delta, behavior: 'smooth' });
  };

  const isDark = variant === 'dark';

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`w-full min-h-[42px] px-3.5 py-2 rounded-xl border text-left text-sm flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-60 ${
          isDark
            ? 'bg-slate-950 border-slate-800 text-white hover:border-slate-700 focus:outline-none focus:ring-2 focus:ring-purple-500'
            : 'bg-white border-slate-300 text-slate-900 hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-[#6D28D9]/25 focus:border-[#6D28D9]'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Tag
            className={`w-4 h-4 shrink-0 ${
              isDark ? 'text-purple-400' : 'text-[#6D28D9]'
            }`}
          />
          {selectedSegment ? (
            <div className="min-w-0 flex items-center gap-1.5 flex-wrap">
              <span className="font-medium truncate">{selectedSegment.label}</span>
              {selectedSegment.hasScheduling && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                    isDark
                      ? 'bg-sky-500/20 text-sky-300'
                      : 'bg-sky-50 text-sky-700 border border-sky-200'
                  }`}
                >
                  Agendamento
                </span>
              )}
              {selectedSegment.hasWhatsappOrders && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                    isDark
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'bg-amber-50 text-amber-700 border border-amber-200'
                  }`}
                >
                  Pedidos
                </span>
              )}
            </div>
          ) : (
            <span className={isDark ? 'text-slate-500' : 'text-slate-400'}>
              {placeholder}
            </span>
          )}
        </div>
        <ChevronDown
          className={`w-4 h-4 shrink-0 transition-transform ${
            open ? 'rotate-180' : ''
          } ${isDark ? 'text-slate-400' : 'text-slate-500'}`}
        />
      </button>

      {open && (
        <div
          className={`mt-1.5 w-full rounded-xl border shadow-xl z-50 overflow-hidden ${
            isDark
              ? 'bg-slate-900 border-slate-700 text-slate-100'
              : 'bg-white border-slate-200 text-slate-900'
          }`}
        >
          {/* Search + Up/Down Scroll Controls */}
          <div
            className={`p-2 border-b flex items-center gap-1.5 ${
              isDark
                ? 'border-slate-800 bg-slate-950/60'
                : 'border-slate-100 bg-slate-50/80'
            }`}
          >
            <div className="relative flex-1 min-w-0">
              <Search
                className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none ${
                  isDark ? 'text-slate-500' : 'text-slate-400'
                }`}
              />
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar categoria ou segmento..."
                className={`w-full pl-8 pr-7 py-1.5 rounded-lg border text-xs focus:outline-none ${
                  isDark
                    ? 'bg-slate-950 border-slate-800 text-white placeholder:text-slate-500 focus:border-purple-500'
                    : 'bg-white border-slate-200 text-slate-800 placeholder:text-slate-400 focus:border-[#6D28D9]'
                }`}
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className={`absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded ${
                    isDark
                      ? 'text-slate-400 hover:text-white'
                      : 'text-slate-400 hover:text-slate-700'
                  }`}
                  aria-label="Limpar busca"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => scrollListBy(-140)}
                className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                  isDark
                    ? 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                }`}
                title="Rolar lista para cima"
                aria-label="Rolar opções para cima"
              >
                <ChevronUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => scrollListBy(140)}
                className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                  isDark
                    ? 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
                }`}
                title="Rolar lista para baixo"
                aria-label="Rolar opções para baixo"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Scrollable List with Always-Visible Vertical Scrollbar */}
          <div
            ref={listRef}
            role="listbox"
            className={`max-h-[220px] overflow-y-scroll overscroll-contain segment-scrollbar divide-y ${
              isDark ? 'divide-slate-800/70' : 'divide-slate-100'
            }`}
          >
            {filteredOptions.length === 0 ? (
              <div
                className={`px-3.5 py-6 text-center text-xs ${
                  isDark ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                Nenhuma categoria encontrada para "{search}".
              </div>
            ) : (
              filteredOptions.map((seg) => {
                const isSelected = seg.id === value;
                return (
                  <button
                    key={seg.id}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-selected={isSelected ? 'true' : 'false'}
                    onClick={() => {
                      onChange(seg.id);
                      setOpen(false);
                    }}
                    className={`w-full min-h-[40px] px-3.5 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isSelected
                        ? isDark
                          ? 'bg-purple-600/25 text-purple-200 font-semibold'
                          : 'bg-purple-50 text-[#6D28D9] font-semibold'
                        : isDark
                        ? 'text-slate-200 hover:bg-slate-800/80'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0 flex-1 flex items-center gap-1.5 flex-wrap">
                      <span className="truncate">{seg.label}</span>
                      {seg.hasScheduling && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                            isDark
                              ? 'bg-sky-500/20 text-sky-300'
                              : 'bg-sky-50 text-sky-700'
                          }`}
                        >
                          Agendamento
                        </span>
                      )}
                      {seg.hasWhatsappOrders && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${
                            isDark
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          Pedidos WhatsApp
                        </span>
                      )}
                    </div>
                    {isSelected && (
                      <Check
                        className={`w-4 h-4 shrink-0 ${
                          isDark ? 'text-purple-300' : 'text-[#6D28D9]'
                        }`}
                      />
                    )}
                  </button>
                );
              })
            )}
          </div>

          <div
            className={`px-3 py-1.5 border-t flex items-center justify-between text-[10px] ${
              isDark
                ? 'border-slate-800 bg-slate-950/60 text-slate-400'
                : 'border-slate-100 bg-slate-50/80 text-slate-500'
            }`}
          >
            <span>
              {filteredOptions.length} de {options.length} categoria(s)
            </span>
            <span>Use a barra lateral ou as setas para rolar</span>
          </div>
        </div>
      )}
    </div>
  );
};
