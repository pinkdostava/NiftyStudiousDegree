import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  useGetWorkspace,
  getGetWorkspaceQueryKey,
  useGetSchedule,
  getGetScheduleQueryKey,
  useGetAnalytics,
  getGetAnalyticsQueryKey,
  useGetAttendanceAlerts,
  getGetAttendanceAlertsQueryKey,
  useGetAttendanceCoverageAlerts,
  getGetAttendanceCoverageAlertsQueryKey,
  useGetUnplannedAttendance,
  getGetUnplannedAttendanceQueryKey,
  useGetAttendanceHistory,
  getGetAttendanceHistoryQueryKey,
  useSaveRecord,
  useDeleteRecord,
  useDeleteAuditEntry,
  useSaveSettings,
  useSaveSchedule,
  useDeleteSchedule,
  useCopySchedule,
  useManageDemo,
  useSavePayrollRun,
  useSetEmployeeAttendancePin,
  useConfirmUnplannedAttendance,
  useDistributeShortage,
} from '@workspace/api-client-react';
import type { GetAnalyticsParams, GetAttendanceHistoryParams } from '@workspace/api-client-react';
import { useToast } from '@/hooks/use-toast';
import { errorMessage } from '@/lib/hr';

export function useWorkspace() {
  return useGetWorkspace({
    query: { queryKey: getGetWorkspaceQueryKey(), refetchOnWindowFocus: true, staleTime: 15_000, retry: (n, e) => (e as { status?: number })?.status === 403 || (e as { status?: number })?.status === 401 ? false : n < 2 },
  });
}

export function useSchedule(month: string, enabled = true, refetchIntervalMs = 60_000) {
  return useGetSchedule({ month }, { query: {
    queryKey: getGetScheduleQueryKey({ month }),
    refetchOnWindowFocus: true,
    enabled: enabled && /^\d{4}-\d{2}$/.test(month),
    refetchInterval: enabled ? refetchIntervalMs : false,
  } });
}

export function useAttendanceAlerts() {
  return useGetAttendanceAlerts({
    query: { queryKey: getGetAttendanceAlertsQueryKey(), refetchOnWindowFocus: true, refetchInterval: 60_000 },
  });
}

export function useAttendanceCoverageAlerts(fromDate: string, toDate: string) {
  const params = { fromDate, toDate };
  return useGetAttendanceCoverageAlerts(params, {
    query: {
      queryKey: getGetAttendanceCoverageAlertsQueryKey(params),
      refetchOnWindowFocus: true,
      refetchInterval: 60_000,
      staleTime: 30_000,
    },
  });
}

export function useUnplannedAttendance(enabled: boolean) {
  return useGetUnplannedAttendance({
    query: {
      queryKey: getGetUnplannedAttendanceQueryKey(),
      enabled,
      refetchOnWindowFocus: true,
      refetchInterval: enabled ? 60_000 : false,
    },
  });
}

export function useAttendanceHistory(params: GetAttendanceHistoryParams) {
  const clean: GetAttendanceHistoryParams = {
    offset: params.offset ?? 0,
    limit: params.limit ?? 100,
  };
  if (params.employeeId) clean.employeeId = params.employeeId;
  if (params.departmentId) clean.departmentId = params.departmentId;
  if (params.contractType) clean.contractType = params.contractType;
  if (params.date) clean.date = params.date;
  if (params.fromDate) clean.fromDate = params.fromDate;
  if (params.toDate) clean.toDate = params.toDate;
  const validRange = !clean.fromDate || !clean.toDate || clean.fromDate <= clean.toDate;
  return useGetAttendanceHistory(clean, {
    query: {
      queryKey: getGetAttendanceHistoryQueryKey(clean),
      refetchOnWindowFocus: true,
      staleTime: 30_000,
      refetchInterval: clean.offset === 0 ? 60_000 : false,
      enabled: validRange,
    },
  });
}

export function useAnalytics(params: GetAnalyticsParams) {
  const clean: GetAnalyticsParams = { month: params.month };
  if (params.departmentId) clean.departmentId = params.departmentId;
  if (params.employeeId) clean.employeeId = params.employeeId;
  if (params.fromDate) clean.fromDate = params.fromDate;
  if (params.toDate) clean.toDate = params.toDate;
  const hasDateRange = Boolean(clean.fromDate || clean.toDate);
  const validDateRange = !hasDateRange ||
    Boolean(clean.fromDate && clean.toDate && /^\d{4}-\d{2}-\d{2}$/.test(clean.fromDate) &&
      /^\d{4}-\d{2}-\d{2}$/.test(clean.toDate) && clean.fromDate <= clean.toDate);
  return useGetAnalytics(clean, {
    query: {
      queryKey: getGetAnalyticsQueryKey(clean),
      refetchOnWindowFocus: true,
      enabled: /^\d{4}-\d{2}$/.test(clean.month) && validDateRange,
    },
  });
}

export function useShortageDistribution() {
  const invalidate = useInvalidateAll();
  const { toast } = useToast();
  return useDistributeShortage({
    mutation: {
      onSuccess: (result, variables) => {
        if (variables.data.commit) {
          invalidate();
          toast({
            title: 'Robni manjak je raspodeljen',
            description: `${result.count} zaposlenih · ${result.totalAmount.toLocaleString('sr-Latn-RS')} RSD`,
          });
        }
      },
      onError: (error: unknown) => {
        toast({ title: 'Raspodela manjka nije uspela', description: errorMessage(error), variant: 'destructive' });
      },
    },
  });
}

export function useInvalidateAll() {
  const qc = useQueryClient();
  return useCallback(() => {
    qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
    qc.invalidateQueries({ queryKey: getGetScheduleQueryKey() });
    qc.invalidateQueries({ queryKey: getGetAnalyticsQueryKey() });
    qc.invalidateQueries({ queryKey: getGetAttendanceAlertsQueryKey() });
    qc.invalidateQueries({ queryKey: getGetUnplannedAttendanceQueryKey() });
    qc.invalidateQueries({ queryKey: getGetAttendanceHistoryQueryKey() });
  }, [qc]);
}

function useMutOpts() {
  const invalidate = useInvalidateAll();
  const { toast } = useToast();
  return {
    mutation: {
      onSuccess: () => invalidate(),
      onError: (e: unknown) => {
        toast({ title: 'Radnja nije uspela', description: errorMessage(e), variant: 'destructive' });
        if ((e as { status?: number })?.status === 409) invalidate();
      },
    },
  };
}

export function useHrMutations() {
  const opts = useMutOpts();
  return {
    saveRecord: useSaveRecord(opts),
    deleteRecord: useDeleteRecord(opts),
    deleteAuditEntry: useDeleteAuditEntry(opts),
    saveSettings: useSaveSettings(opts),
    saveSchedule: useSaveSchedule(opts),
    deleteSchedule: useDeleteSchedule(opts),
    copySchedule: useCopySchedule(opts),
    manageDemo: useManageDemo(opts),
    savePayrollRun: useSavePayrollRun(opts),
    setAttendancePin: useSetEmployeeAttendancePin(opts),
    confirmUnplannedAttendance: useConfirmUnplannedAttendance(opts),
  };
}
