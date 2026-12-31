import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { Calendar, Check, X } from 'lucide-react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { useCompany } from './CompanyContext';
import { isDemoMode } from '../services/dataService';

interface WorkingDateContextType {
  workingDate: string; // YYYY-MM-DD
  setWorkingDate: (date: string) => boolean;
  isDateModalOpen: boolean;
  openDateModal: () => void;
  closeDateModal: () => void;
  formattedWorkingDate: string;
}

const WorkingDateContext = createContext<WorkingDateContextType | undefined>(undefined);

function getDefaultDate(): string {
  const now = new Date();
  if (isDemoMode()) {
    // Demo mode permits 1st and 2nd of every month
    return format(new Date(now.getFullYear(), now.getMonth(), 1), 'yyyy-MM-dd');
  }
  return format(now, 'yyyy-MM-dd');
}

export function WorkingDateProvider({ children }: { children: React.ReactNode }) {
  const { activeCompany } = useCompany();
  const storageKey = `smartAccounting_workingDate_${activeCompany?.id || 'default'}`;

  const [workingDate, setWorkingDateState] = useState<string>(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved && /^\d{4}-\d{2}-\d{2}$/.test(saved)) {
        return saved;
      }
    } catch {
      // Ignore storage errors
    }
    return getDefaultDate();
  });

  const [isDateModalOpen, setIsDateModalOpen] = useState(false);
  const [draftDate, setDraftDate] = useState(workingDate);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved && /^\d{4}-\d{2}-\d{2}$/.test(saved)) {
        setWorkingDateState(saved);
      } else {
        setWorkingDateState(getDefaultDate());
      }
    } catch {
      setWorkingDateState(getDefaultDate());
    }
  }, [storageKey]);

  const setWorkingDate = (date: string): boolean => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      toast.error('Please enter a valid date.');
      return false;
    }
    if (isDemoMode()) {
      const day = Number(date.split('-')[2]);
      if (day !== 1 && day !== 2) {
        toast.error('Demo Mode allows only the 1st or 2nd day of any month.');
        return false;
      }
    }
    setWorkingDateState(date);
    try {
      sessionStorage.setItem(storageKey, date);
    } catch {
      // Ignore storage errors
    }
    window.dispatchEvent(new CustomEvent('tally-working-date-changed', { detail: { date } }));
    return true;
  };

  const openDateModal = () => {
    setDraftDate(workingDate);
    setIsDateModalOpen(true);
  };

  const closeDateModal = () => {
    setIsDateModalOpen(false);
  };

  useEffect(() => {
    if (isDateModalOpen) {
      setTimeout(() => {
        inputRef.current?.focus();
      }, 20);
    }
  }, [isDateModalOpen]);

  useEffect(() => {
    if (!isDateModalOpen) return;
    const handleCtrlA = (e: Event) => {
      e.preventDefault();
      if (setWorkingDate(draftDate)) {
        toast.success(`Current working date set to ${format(new Date(`${draftDate}T00:00:00`), 'dd-MMM-yyyy')}`);
        setIsDateModalOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setIsDateModalOpen(false);
      }
    };
    window.addEventListener('tally-ctrl-a', handleCtrlA);
    window.addEventListener('keydown', handleKey, true);
    return () => {
      window.removeEventListener('tally-ctrl-a', handleCtrlA);
      window.removeEventListener('keydown', handleKey, true);
    };
  }, [isDateModalOpen, draftDate]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (setWorkingDate(draftDate)) {
      toast.success(`Current working date set to ${format(new Date(`${draftDate}T00:00:00`), 'dd-MMM-yyyy')}`);
      setIsDateModalOpen(false);
    }
  };

  const formattedWorkingDate = React.useMemo(() => {
    try {
      return format(new Date(`${workingDate}T00:00:00`), 'dd-MMM-yyyy');
    } catch {
      return workingDate;
    }
  }, [workingDate]);

  return (
    <WorkingDateContext.Provider
      value={{
        workingDate,
        setWorkingDate,
        isDateModalOpen,
        openDateModal,
        closeDateModal,
        formattedWorkingDate,
      }}
    >
      {children}

      {isDateModalOpen && (
        <div
          className="fixed inset-0 z-[220] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs no-print"
          data-global-modal="true"
          onClick={closeDateModal}
        >
          <div
            className="w-full max-w-sm bg-white border border-slate-300 rounded-lg shadow-2xl overflow-hidden font-sans"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#0f2942] text-white px-4 py-2.5 flex items-center justify-between border-b border-amber-400/30">
              <div className="flex items-center gap-2">
                <Calendar size={15} className="text-amber-300" />
                <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
                  Change Current Working Date (F2)
                </span>
              </div>
              <button
                type="button"
                onClick={closeDateModal}
                className="p-1 rounded hover:bg-white/15 text-white cursor-pointer"
                title="Close (Esc)"
              >
                <X size={14} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-4 space-y-3 bg-slate-50">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                  Voucher / Working Date
                </label>
                <input
                  ref={inputRef}
                  type="date"
                  value={draftDate}
                  onChange={(e) => setDraftDate(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded text-sm font-mono font-bold text-[#0f2942] focus:border-[#0f2942] focus:ring-2 focus:ring-blue-500/20 outline-none"
                  required
                />
                {isDemoMode() && (
                  <p className="mt-1.5 text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                    Demo Mode active: select the 1st or 2nd of any month.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {!isDemoMode() && (
                  <button
                    type="button"
                    onClick={() => setDraftDate(format(new Date(), 'yyyy-MM-dd'))}
                    className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-300 rounded text-[11px] font-semibold text-slate-700 cursor-pointer"
                  >
                    Today
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date();
                    setDraftDate(format(new Date(now.getFullYear(), now.getMonth(), 1), 'yyyy-MM-dd'));
                  }}
                  className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-300 rounded text-[11px] font-semibold text-slate-700 cursor-pointer"
                >
                  1st of Month
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date();
                    setDraftDate(format(new Date(now.getFullYear(), now.getMonth(), 2), 'yyyy-MM-dd'));
                  }}
                  className="px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-300 rounded text-[11px] font-semibold text-slate-700 cursor-pointer"
                >
                  2nd of Month
                </button>
              </div>

              <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono text-slate-500">Enter / Ctrl+A Save · Esc Cancel</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={closeDateModal}
                    className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 rounded text-xs font-semibold text-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-3.5 py-1.5 bg-[#0f2942] hover:bg-[#163d66] text-amber-300 rounded text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Check size={13} />
                    <span>Apply Date</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </WorkingDateContext.Provider>
  );
}

export function useWorkingDate() {
  const ctx = useContext(WorkingDateContext);
  if (!ctx) {
    throw new Error('useWorkingDate must be used within a WorkingDateProvider');
  }
  return ctx;
}
