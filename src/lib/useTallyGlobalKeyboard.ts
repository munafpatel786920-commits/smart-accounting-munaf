import { useEffect } from 'react';

const ROW_ACTIVE_ATTR = 'data-tally-row-active';

function isVisible(el: HTMLElement | null): el is HTMLElement {
  if (!el) return false;
  if (el.offsetParent === null) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  return true;
}

function clearActiveRows(scope: Document | HTMLElement = document) {
  scope.querySelectorAll(`[${ROW_ACTIVE_ATTR}="true"]`).forEach((el) => {
    el.removeAttribute(ROW_ACTIVE_ATTR);
  });
}

function getActiveScope(): Document | HTMLElement {
  const modals = Array.from(document.querySelectorAll<HTMLElement>('.fixed.inset-0, [data-global-modal="true"]')).filter(
    (el) => isVisible(el) && !el.classList.contains('pointer-events-none')
  );
  if (modals.length > 0) {
    return modals[modals.length - 1];
  }
  return document.querySelector('main') || document;
}

function getNavigableRows(scope: Document | HTMLElement): HTMLTableRowElement[] {
  const rows = Array.from(scope.querySelectorAll<HTMLTableRowElement>('table tbody tr'));
  return rows.filter((tr) => {
    if (!isVisible(tr)) return false;
    if (tr.closest('.voucher-print-paper, .printable-payslip, #cheque-print-area')) return false;
    if (tr.getAttribute('data-tally-skip-row') === 'true') return false;
    // Skip empty-state single spanning rows without actions
    if (tr.children.length === 1 && (tr.children[0] as HTMLElement).getAttribute('colspan')) {
      return false;
    }
    return true;
  });
}

function getFocusableFormFields(container: HTMLElement): HTMLElement[] {
  const selector =
    'input:not([type="hidden"]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]), button[type="submit"]:not([disabled])';
  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter((el) => {
    if (!isVisible(el)) return false;
    if (el.tabIndex < 0) return false;
    if (el.getAttribute('data-global-search') === 'true') return false;
    return true;
  });
}

/**
 * Provides authentic Tally Prime-style keyboard & mouse parity across the entire app:
 * - ArrowUp / ArrowDown / Home / End navigate table rows with a live butter-yellow Tally cursor
 * - Enter on a highlighted row opens/drills into it (mouse click also syncs active row)
 * - Enter inside form fields advances focus to the next field (Shift+Enter goes back)
 * - Ctrl+A triggers the active modal/form Save/Submit button when pages don't override it
 * Safely yields to capture-phase handlers on Gateway, Voucher Entry, and custom pickers.
 */
export function useTallyGlobalKeyboard(pathname: string) {
  useEffect(() => {
    const isDedicatedKeyboardPage =
      pathname === '/' ||
      pathname === '/gateway' ||
      pathname.startsWith('/vouchers');

    // Sync active row when user clicks any table row with the mouse
    const handleMouseDown = (e: MouseEvent) => {
      if (isDedicatedKeyboardPage) return;
      const target = e.target as HTMLElement | null;
      const tr = target?.closest('table tbody tr') as HTMLTableRowElement | null;
      if (!tr || !isVisible(tr)) return;
      if (tr.closest('.voucher-print-paper, .printable-payslip, #cheque-print-area')) return;
      clearActiveRows(getActiveScope());
      tr.setAttribute(ROW_ACTIVE_ATTR, 'true');
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (isDedicatedKeyboardPage) return;

      // Never interfere with custom EasyPicker dropdown lists
      if (document.querySelector('[data-easy-picker-dropdown="true"]')) return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName || '';
      const isInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      const isGlobalSearch = target?.getAttribute('data-global-search') === 'true';
      const scope = getActiveScope();

      // 1. Enter / Shift+Enter advances or retreats through form fields (Tally Prime style)
      if (
        e.key === 'Enter' &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        isInput &&
        !isGlobalSearch &&
        tag !== 'TEXTAREA' &&
        !target?.closest('.tally-voucher-entry')
      ) {
        const inputType = (target as HTMLInputElement).type;
        if (inputType === 'submit' || inputType === 'button' || inputType === 'reset') return;
        const formContainer =
          (target?.closest('form') as HTMLElement | null) ||
          (target?.closest('.fixed.inset-0 > div') as HTMLElement | null);
        if (formContainer) {
          const fields = getFocusableFormFields(formContainer);
          const idx = target ? fields.indexOf(target) : -1;
          if (idx !== -1) {
            const nextIdx = e.shiftKey ? idx - 1 : idx + 1;
            if (nextIdx >= 0 && nextIdx < fields.length) {
              e.preventDefault();
              const nextEl = fields[nextIdx];
              nextEl.focus();
              if (nextEl instanceof HTMLInputElement && nextEl.type === 'text') {
                try {
                  nextEl.select();
                } catch {
                  // Ignore unsupported selection types
                }
              }
              return;
            }
          }
        }
      }

      // 2. Allow ArrowDown from global search input to jump straight into the table rows
      if (isGlobalSearch && e.key === 'ArrowDown' && !e.ctrlKey && !e.altKey) {
        const rows = getNavigableRows(scope);
        if (rows.length > 0) {
          e.preventDefault();
          (target as HTMLInputElement).blur();
          clearActiveRows(scope);
          rows[0].setAttribute(ROW_ACTIVE_ATTR, 'true');
          rows[0].scrollIntoView({ block: 'nearest' });
        }
        return;
      }

      // Skip arrow table navigation while editing inside inputs/selects/textareas
      if (isInput && !isGlobalSearch) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      // 3. ArrowUp / ArrowDown / Home / End row cursor navigation in any table
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        const rows = getNavigableRows(scope);
        if (rows.length === 0) return;
        const currentIdx = rows.findIndex((r) => r.getAttribute(ROW_ACTIVE_ATTR) === 'true');
        let nextIdx = 0;
        if (e.key === 'ArrowDown') {
          nextIdx = currentIdx < 0 ? 0 : Math.min(currentIdx + 1, rows.length - 1);
        } else if (e.key === 'ArrowUp') {
          nextIdx = currentIdx < 0 ? 0 : Math.max(currentIdx - 1, 0);
        } else if (e.key === 'Home') {
          nextIdx = 0;
        } else if (e.key === 'End') {
          nextIdx = rows.length - 1;
        }
        e.preventDefault();
        clearActiveRows(scope);
        const nextRow = rows[nextIdx];
        nextRow.setAttribute(ROW_ACTIVE_ATTR, 'true');
        nextRow.scrollIntoView({ block: 'nearest' });
        return;
      }

      // 4. Enter opens / drills down into the active highlighted row
      if (e.key === 'Enter' && tag !== 'BUTTON' && tag !== 'A') {
        const rows = getNavigableRows(scope);
        const activeRow = rows.find((r) => r.getAttribute(ROW_ACTIVE_ATTR) === 'true');
        if (!activeRow) return;
        e.preventDefault();
        // Prefer an explicit link or primary edit/view button inside the row; otherwise click the row
        const innerTarget =
          activeRow.querySelector<HTMLElement>('a[href], button[data-tally-row-action="true"]') ||
          activeRow.querySelector<HTMLElement>('td button:not([title*="Delete"]):not([title*="delete"])') ||
          activeRow;
        innerTarget.click();
      }
    };

    // 5. Fallback Ctrl+A universal form/modal Accept handler
    const handleCtrlAccept = (e: Event) => {
      if (e.defaultPrevented) return;
      if (isDedicatedKeyboardPage) return;
      const scope = getActiveScope();
      const submitBtn = Array.from(
        scope.querySelectorAll<HTMLButtonElement>(
          'button[type="submit"]:not([disabled]), button[data-tally-primary="true"]:not([disabled])'
        )
      ).find((el) => isVisible(el));
      if (submitBtn) {
        e.preventDefault();
        submitBtn.click();
        return;
      }
      // Fallback: find Save / Update / Accept button inside open modal
      if (scope instanceof HTMLElement && !scope.matches('main')) {
        const fallbackBtn = Array.from(scope.querySelectorAll<HTMLButtonElement>('button:not([disabled])')).find(
          (btn) => {
            if (!isVisible(btn)) return false;
            const txt = (btn.textContent || '').trim().toLowerCase();
            return /^(save|update|accept|confirm|create|submit)\b/.test(txt);
          }
        );
        if (fallbackBtn) {
          e.preventDefault();
          fallbackBtn.click();
        }
      }
    };

    // Clear stale highlight when route changes
    clearActiveRows(document);

    window.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('tally-ctrl-a', handleCtrlAccept);
    return () => {
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('tally-ctrl-a', handleCtrlAccept);
    };
  }, [pathname]);
}
