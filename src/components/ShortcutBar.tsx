import React from 'react';
import { Keyboard, PanelRightClose, PanelRightOpen } from 'lucide-react';

export interface ShortcutBarAction {
  key: string;
  label: string;
  action: () => void;
  active?: boolean;
  group?: 'vouchers' | 'actions';
  title?: string;
}

interface ShortcutBarProps {
  actions: ShortcutBarAction[];
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

export default function ShortcutBar({
  actions,
  collapsed = false,
  onToggleCollapse,
}: ShortcutBarProps) {
  const voucherActions = actions.filter((a) => a.group !== 'actions');
  const utilityActions = actions.filter((a) => a.group === 'actions');

  if (collapsed) {
    return (
      <aside className="hidden lg:flex flex-col items-center w-9 shrink-0 bg-[#0b1f35] text-white border-l border-amber-400/20 py-2 gap-2 no-print select-none">
        {onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            className="p-1.5 rounded bg-white/10 hover:bg-white/20 text-amber-300 border border-white/15 cursor-pointer"
            title="Expand Shortcut Bar"
          >
            <PanelRightOpen size={14} />
          </button>
        )}
        <div
          className="text-[10px] font-mono font-bold text-amber-300/80 uppercase tracking-widest mt-2"
          style={{ writingMode: 'vertical-rl' }}
        >
          Shortcuts
        </div>
      </aside>
    );
  }

  return (
    <aside
      data-tour="right-shortcut-bar"
      className="hidden lg:flex flex-col w-40 xl:w-44 shrink-0 bg-[#0b1f35] text-white border-l border-amber-400/20 no-print select-none"
    >
      <div className="px-2.5 py-2 border-b border-white/10 flex items-center justify-between gap-1 bg-[#091a2d] shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Keyboard size={13} className="text-amber-300 shrink-0" />
          <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300 truncate">
            Function Keys
          </span>
        </div>
        {onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            className="p-1 rounded hover:bg-white/15 text-sky-200 cursor-pointer shrink-0"
            title="Collapse Shortcut Bar"
          >
            <PanelRightClose size={13} />
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-1.5 py-2 space-y-2 custom-scrollbar">
        <div className="space-y-1">
          {voucherActions.map((item) => (
            <button
              key={`${item.key}-${item.label}`}
              type="button"
              onClick={item.action}
              title={item.title || `${item.key}: ${item.label}`}
              className={`w-full flex items-center justify-between gap-1.5 px-2 py-1.5 rounded text-left text-[11px] border transition-colors cursor-pointer ${
                item.active
                  ? 'bg-amber-400 text-slate-950 border-amber-300 font-bold shadow-2xs'
                  : 'bg-white/5 hover:bg-white/15 text-slate-100 border-white/10 font-medium'
              }`}
            >
              <kbd
                className={`px-1 py-0.5 rounded text-[9.5px] font-mono font-bold shrink-0 ${
                  item.active
                    ? 'bg-[#0f2942] text-amber-300'
                    : 'bg-black/30 text-amber-300 border border-white/10'
                }`}
              >
                {item.key}
              </kbd>
              <span className="truncate flex-1 text-right">{item.label}</span>
            </button>
          ))}
        </div>

        {utilityActions.length > 0 && (
          <div className="pt-2 border-t border-white/10 space-y-1">
            <div className="px-1 text-[9.5px] font-bold uppercase tracking-widest text-sky-300/75">
              Actions
            </div>
            {utilityActions.map((item) => (
              <button
                key={`${item.key}-${item.label}`}
                type="button"
                onClick={item.action}
                title={item.title || `${item.key}: ${item.label}`}
                className="w-full flex items-center justify-between gap-1.5 px-2 py-1.5 rounded text-left text-[11px] bg-white/5 hover:bg-white/15 text-slate-100 border border-white/10 font-medium transition-colors cursor-pointer"
              >
                <kbd className="px-1 py-0.5 rounded text-[9.5px] font-mono font-bold shrink-0 bg-black/30 text-emerald-300 border border-white/10">
                  {item.key}
                </kbd>
                <span className="truncate flex-1 text-right">{item.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
