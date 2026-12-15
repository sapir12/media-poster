// A screen with unsaved work registers a guard; leaving the screen or the page asks first.
export interface LeaveGuard {
  dirty: () => boolean;
  discard: () => void;
}

let guard: LeaveGuard | null = null;

export function setLeaveGuard(g: LeaveGuard | null): void {
  guard = g;
}

export const leaveBlocked = (): boolean => guard?.dirty() ?? false;

export function leave(): void {
  guard?.discard();
  guard = null;
}

window.addEventListener('beforeunload', (e) => {
  if (leaveBlocked()) e.preventDefault();
});
