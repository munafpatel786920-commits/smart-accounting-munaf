const ACTIVE_SESSION_KEY = 'smartAccounting_activeSession';
let activeSessionMemory = false;

export function hasActiveSession(): boolean {
  if (activeSessionMemory) return true;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage.getItem(ACTIVE_SESSION_KEY) === 'true';
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
  return false;
}

export function markActiveSession(): void {
  activeSessionMemory = true;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(ACTIVE_SESSION_KEY, 'true');
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}

export function clearActiveSession(): void {
  activeSessionMemory = false;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(ACTIVE_SESSION_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
}
