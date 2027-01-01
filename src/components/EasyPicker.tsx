import React, { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Search, ChevronDown, Plus, Check, X } from 'lucide-react';

export interface EasyPickerOption {
  value: string;
  label: string;
  subLabel?: string;
  meta?: string;
  group?: string;
  keywords?: string;
}

interface EasyPickerProps {
  value: string;
  onChange: (value: string) => void;
  options: EasyPickerOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  tallyField?: string;
  onCreateNew?: () => void;
  createNewLabel?: string;
  onSecondaryAction?: () => void;
  secondaryActionLabel?: string;
  onAfterSelect?: () => void;
  onEmptyEnter?: () => void;
  onEditSelected?: (targetValue: string) => void;
  allowTypeToOpen?: boolean;
  disabled?: boolean;
  className?: string;
}

export default function EasyPicker({
  value,
  onChange,
  options,
  placeholder = 'Select an option...',
  searchPlaceholder = 'Type to search...',
  tallyField,
  onCreateNew,
  createNewLabel = 'Create New',
  onSecondaryAction,
  secondaryActionLabel,
  onAfterSelect,
  onEmptyEnter,
  onEditSelected,
  allowTypeToOpen = true,
  disabled = false,
  className = ''
}: EasyPickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const [search, setSearch] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const [coords, setCoords] = useState<{ top: number; left: number; width: number; openUp: boolean }>({
    top: 0,
    left: 0,
    width: 280,
    openUp: false
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const pendingSearchRef = useRef<string | null>(null);

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value),
    [options, value]
  );

  const filteredOptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.subLabel && o.subLabel.toLowerCase().includes(q)) ||
        (o.group && o.group.toLowerCase().includes(q)) ||
        (o.meta && o.meta.toLowerCase().includes(q)) ||
        (o.keywords && o.keywords.toLowerCase().includes(q))
    );
  }, [options, search]);

  const updatePosition = () => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const dropdownHeight = 320;
    const openUp = spaceBelow < dropdownHeight && rect.top > spaceBelow;

    setCoords({
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      left: Math.min(rect.left, window.innerWidth - Math.max(rect.width, 300) - 12),
      width: Math.max(rect.width, 300),
      openUp
    });
  };

  useEffect(() => {
    if (isOpen) {
      updatePosition();
      if (pendingSearchRef.current !== null) {
        setSearch(pendingSearchRef.current);
        pendingSearchRef.current = null;
        setHighlightedIndex(0);
      } else {
        const selectedIdx = value ? options.findIndex((o) => o.value === value) : -1;
        setHighlightedIndex(selectedIdx >= 0 ? selectedIdx : 0);
      }
      setTimeout(() => {
        const input = searchInputRef.current;
        if (input) {
          input.focus();
          const len = input.value.length;
          input.setSelectionRange(len, len);
        }
      }, 15);
      window.addEventListener('resize', updatePosition);
      window.addEventListener('scroll', updatePosition, true);
    } else {
      setSearch('');
      pendingSearchRef.current = null;
    }
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const el = optionRefs.current[highlightedIndex];
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightedIndex, isOpen]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        dropdownRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isOpen]);

  const handleSelect = (val: string, advance = false) => {
    onChange(val);
    setIsOpen(false);
    setSearch('');
    if (advance && onAfterSelect) {
      setTimeout(() => {
        onAfterSelect();
      }, 25);
    }
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;

    // Alt+C directly opens Create New modal
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'c') {
      if (onCreateNew) {
        e.preventDefault();
        e.stopPropagation();
        onCreateNew();
      }
      return;
    }

    // Ctrl+Enter opens Edit Master modal (Tally style)
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key === 'Enter') {
      if (onEditSelected) {
        e.preventDefault();
        e.stopPropagation();
        onEditSelected(value);
      }
      return;
    }

    // Enter: empty item jumps to narration if configured; empty otherwise opens list; filled advances
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      if (!value) {
        if (onEmptyEnter) {
          onEmptyEnter();
        } else {
          setIsOpen(true);
        }
      } else if (onAfterSelect) {
        onAfterSelect();
      } else {
        setIsOpen(true);
      }
      return;
    }

    // Space opens dropdown without submitting/advancing
    if (e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      setIsOpen(true);
      return;
    }

    // Type-to-open like Tally Prime
    if (
      allowTypeToOpen &&
      e.key.length === 1 &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey
    ) {
      e.preventDefault();
      e.stopPropagation();
      pendingSearchRef.current = e.key;
      setIsOpen(true);
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'c') {
      if (onCreateNew) {
        e.preventDefault();
        e.stopPropagation();
        setIsOpen(false);
        setSearch('');
        onCreateNew();
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      e.stopPropagation();
      setIsOpen(false);
      setSearch('');
      window.dispatchEvent(new CustomEvent('tally-ctrl-a', { cancelable: true }));
      return;
    }

    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key === 'Enter') {
      if (onEditSelected) {
        e.preventDefault();
        e.stopPropagation();
        const chosen = filteredOptions[highlightedIndex];
        const targetVal = chosen?.value || value;
        setIsOpen(false);
        setSearch('');
        onEditSelected(targetVal);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      setHighlightedIndex((prev) => Math.min(prev + 1, Math.max(filteredOptions.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      setHighlightedIndex((prev) => Math.max(prev - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (!search.trim() && !value && onEmptyEnter && filteredOptions.length === 0) {
        setIsOpen(false);
        setSearch('');
        onEmptyEnter();
        return;
      }
      const chosen = filteredOptions[highlightedIndex];
      if (chosen) {
        handleSelect(chosen.value, true);
      } else if (!search.trim() && onEmptyEnter) {
        setIsOpen(false);
        setSearch('');
        onEmptyEnter();
      }
    } else if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      const chosen = filteredOptions[highlightedIndex];
      if (chosen && search.trim()) {
        handleSelect(chosen.value, true);
      } else {
        setIsOpen(false);
        setSearch('');
        if (onAfterSelect) {
          setTimeout(() => onAfterSelect(), 20);
        }
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setIsOpen(false);
      setSearch('');
      triggerRef.current?.focus();
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        data-tally-field={tallyField}
        onClick={() => !disabled && setIsOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
        className={`w-full flex items-center justify-between gap-2 bg-white border border-slate-300 hover:border-blue-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 rounded-lg px-3 py-2 text-left text-xs transition-all outline-none cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${className}`}
      >
        <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
          {selectedOption ? (
            <>
              <span className="inline-flex items-center gap-0.5 min-w-0 truncate">
                <span className="font-semibold text-slate-900 truncate">{selectedOption.label}</span>
                {isFocused && !isOpen && <span className="tally-caret-blink" aria-hidden="true" />}
              </span>
              {selectedOption.meta && (
                <span className="text-[11px] font-mono text-slate-500 shrink-0 hidden sm:inline">
                  {selectedOption.meta}
                </span>
              )}
            </>
          ) : (
            <span className="inline-flex items-center gap-0.5 min-w-0 truncate">
              {isFocused && !isOpen && <span className="tally-caret-blink" aria-hidden="true" />}
              <span className="text-slate-400 font-normal truncate">{placeholder}</span>
            </span>
          )}
        </div>
        <ChevronDown
          size={14}
          className={`text-slate-400 shrink-0 transition-transform duration-150 ${isOpen ? 'rotate-180 text-blue-600' : ''}`}
        />
      </button>

      {isOpen &&
        createPortal(
          <div
            ref={dropdownRef}
            data-easy-picker-dropdown="true"
            style={{
              position: 'fixed',
              top: coords.openUp ? undefined : coords.top,
              bottom: coords.openUp ? window.innerHeight - coords.top : undefined,
              left: coords.left,
              width: coords.width,
              zIndex: 9999
            }}
            className="bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-80 font-sans"
          >
            {/* Live Search Box */}
            <div className="p-2 border-b border-slate-100 bg-slate-50 flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setHighlightedIndex(0);
                  }}
                  onKeyDown={handleSearchKeyDown}
                  placeholder={searchPlaceholder}
                  className="search-input w-full bg-white border border-slate-200 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 rounded-lg pl-8 pr-7 py-1.5 text-xs text-slate-800 outline-none"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              {value && (
                <button
                  type="button"
                  onClick={() => handleSelect('')}
                  className="px-2 py-1.5 text-[11px] font-semibold text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors shrink-0"
                  title="Clear selection"
                >
                  Clear
                </button>
              )}
            </div>

            {/* Options List */}
            <div className="overflow-y-auto flex-1 p-1.5 space-y-0.5">
              {filteredOptions.length > 0 ? (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isHighlighted = idx === highlightedIndex;
                  return (
                    <button
                      key={opt.value}
                      ref={(el) => { optionRefs.current[idx] = el; }}
                      type="button"
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onClick={() => handleSelect(opt.value, true)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-blue-50 text-blue-800 font-semibold'
                          : isHighlighted
                          ? 'bg-slate-100 text-slate-900'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate flex items-center gap-1.5">
                          {isSelected && <Check size={12} className="text-blue-600 shrink-0" />}
                          <span>{opt.label}</span>
                        </div>
                        {opt.subLabel && (
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {opt.subLabel}
                          </div>
                        )}
                      </div>
                      {opt.meta && (
                        <span className="text-[11px] font-mono tabular-nums text-slate-600 shrink-0">
                          {opt.meta}
                        </span>
                      )}
                    </button>
                  );
                })
              ) : (
                <div className="py-6 px-4 text-center text-xs text-slate-400">
                  No matches found{search ? ` for "${search}"` : ''}.
                </div>
              )}
            </div>

            {/* Quick Add Footer */}
            {(onCreateNew || onSecondaryAction) && (
              <div className="p-1.5 border-t border-slate-100 bg-slate-50 flex flex-wrap gap-1.5">
                {onCreateNew && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsOpen(false);
                      onCreateNew();
                    }}
                    className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Plus size={13} />
                    <span>{createNewLabel}</span>
                  </button>
                )}
                {onSecondaryAction && secondaryActionLabel && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsOpen(false);
                      onSecondaryAction();
                    }}
                    className="flex-1 flex items-center justify-center gap-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>{secondaryActionLabel}</span>
                  </button>
                )}
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  );
}
