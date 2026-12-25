import { config } from './config.ts';

export interface MaintenanceState {
  enabled: boolean;
  message: string | null;
  until: number | null;
}

let runtime: MaintenanceState | null = null;

export function maintenanceState(): MaintenanceState {
  if (runtime) return { ...runtime };
  return {
    enabled: config.maintenanceMode,
    message: config.maintenanceMessage,
    until: config.maintenanceUntil,
  };
}

export function isMaintenanceMode(): boolean {
  return maintenanceState().enabled;
}

export function setMaintenanceState(next: Partial<MaintenanceState> & { enabled: boolean }): MaintenanceState {
  const state: MaintenanceState = {
    enabled: next.enabled,
    message: next.message ?? null,
    until: next.until ?? null,
  };
  runtime = state;
  return { ...state };
}

export function clearMaintenanceState(): void {
  runtime = null;
}

export function maintenanceExempt(path: string): boolean {
  return path === '/api/admin/maintenance' || path === '/api/store/webhook';
}