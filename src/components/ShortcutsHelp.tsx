import React, { useEffect } from 'react';
import { X, Keyboard } from 'lucide-react';

interface ShortcutsHelpProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function ShortcutsHelp({ isOpen, onClose }: ShortcutsHelpProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const shortcuts = [
    { key: '↑ ↓ ← → / Enter', description: 'Navigate Smart Desk Grid & Open Selected Item' },
    { key: 'Underlined Key', description: 'Direct Jump in Smart Desk (e.g., C, A, B, P, T, L, S, G)' },
    { key: '/', description: 'Focus Smart Desk Instant Command Search' },
    { key: 'F2', description: 'Change Working Date' },
    { key: 'F4', description: 'Contra Voucher' },
    { key: 'F5', description: 'Payment Voucher' },
    { key: 'F6', description: 'Receipt Voucher' },
    { key: 'F7', description: 'Journal Voucher' },
    { key: 'F8', description: 'Sales Voucher' },
    { key: 'F9', description: 'Purchase Voucher' },
    { key: 'F10', description: 'Other Vouchers (Returns, Stock Journal, Notes)' },
    { key: 'F11 / F12', description: 'Company Features & Configuration Settings' },
    { key: 'Alt + F6', description: 'Credit Note' },
    { key: 'Alt + F5', description: 'Debit Note' },
    { key: 'Ctrl + A', description: 'Save / Accept Active Form or Voucher' },
    { key: 'Ctrl + B', description: 'Bank Reconciliation (BRS)' },
    { key: 'Alt + C', description: 'Create Ledger or Stock Item' },
    { key: 'Ctrl + F', description: 'Focus Page Search / Filter' },
    { key: 'Ctrl + K / Alt + Q / Alt + G', description: 'Go To (Quick Search Pages, Ledgers, Reports)' },
    { key: 'Alt + K', description: 'Calculator' },
    { key: 'Alt + M', description: 'Go to Dashboard Overview' },
    { key: 'Alt + P', description: 'Print Voucher / Report' },
    { key: 'Alt + H', description: 'Keyboard Shortcuts Help' },
    { key: 'Alt + F11', description: 'Toggle Full Screen Mode' },
    { key: 'Enter', description: 'Next Field / Select' },
    { key: 'Esc', description: 'Close Modal / Back to Smart Desk' },
  ];

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/55 backdrop-blur-xs">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-lg overflow-hidden border border-slate-200">
        <div className="px-5 py-3 flex items-center justify-between bg-gradient-to-r from-[#0f2942] via-[#163d66] to-[#0f4c5c] text-white">
          <div className="flex items-center gap-2.5">
            <Keyboard size={18} className="text-amber-300" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-amber-300">Keyboard Shortcuts</h2>
          </div>
          <button
            onClick={onClose}
            className="text-[10px] font-mono bg-white/15 hover:bg-white/25 text-white px-2.5 py-1 rounded border border-white/20 cursor-pointer flex items-center gap-1"
          >
            <X size={13} />
            <span>Esc</span>
          </button>
        </div>
        
        <div className="p-4 max-h-[68vh] overflow-y-auto bg-[#e8eef5]">
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden divide-y divide-slate-200/80 shadow-2xs">
            {shortcuts.map((s, i) => (
              <div key={i} className="flex items-center justify-between px-4 py-2.5 hover:bg-blue-50/70 transition-colors">
                <span className="text-xs font-semibold text-slate-700">{s.description}</span>
                <kbd className="px-2.5 py-1 bg-slate-100 border border-slate-300 rounded-md text-[11px] font-mono font-bold text-[#0f2942] shrink-0 ml-3">
                  {s.key}
                </kbd>
              </div>
            ))}
          </div>
        </div>

        <div className="px-5 py-2.5 bg-[#0f2942] border-t border-slate-700/60 flex items-center justify-between">
          <span className="text-[11px] text-sky-200 font-medium">Press Esc anytime to close</span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-lg text-xs font-extrabold transition-colors cursor-pointer"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
