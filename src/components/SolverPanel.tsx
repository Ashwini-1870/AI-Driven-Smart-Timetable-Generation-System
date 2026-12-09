import React from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import type {
  FeasibilityCheckResult,
  SolverProgress,
  SolverResult,
  SolverStatus,
} from '../engine/types.ts';

interface SolverPanelProps {
  timeLimitMs: number;
  onChangeTimeLimitMs: (ms: number) => void;
  enableFailureCaching: boolean;
  onChangeFailureCaching: (val: boolean) => void;
  preventSameDayDuplicate: boolean;
  onChangePreventSameDayDuplicate: (val: boolean) => void;
  feasibility: FeasibilityCheckResult | null;
  solverStatus: SolverStatus | 'IDLE' | 'RUNNING';
  progress: SolverProgress | null;
  result: SolverResult | null;
}

const HARD_CONSTRAINTS = [
  'No teacher double-booking',
  'No classroom double-booking',
  'No laboratory double-booking',
  'No student batch conflicts',
  'No full-division lecture overlapping practical batches',
  'Correct teacher-subject eligibility',
  'Correct teacher-class eligibility',
  'Teacher availability respected',
  'Room & laboratory availability respected',
  'Classroom capacity respected',
  'Laboratory capacity respected',
  'Laboratory suitability respected',
  'Exact mandatory weekly workload coverage',
  'Consecutive practical periods',
  'No practical block crossing prohibited breaks',
  'Approved teacher-batch mappings',
  'Fixed academic activities preserved',
  'No duplicate activities',
  'Correct academic semester scope',
  'Cross-department resource conflicts prevented',
];

export const SolverPanel: React.FC<SolverPanelProps> = ({
  timeLimitMs,
  onChangeTimeLimitMs,
  enableFailureCaching,
  onChangeFailureCaching,
  preventSameDayDuplicate,
  onChangePreventSameDayDuplicate,
  feasibility,
  solverStatus,
  progress,
  result,
}) => {
  const diagnostics = result?.diagnostics ?? feasibility?.diagnostics ?? [];
  const stats = result?.stats;

  return (
    <div className="space-y-4">
      {/* Solver Configuration */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h3 className="text-sm font-semibold text-slate-900 mb-4">CSP Solver Configuration</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <label className="flex flex-col gap-1.5 text-xs font-medium text-slate-700">
            Time Limit (ms)
            <select
              value={timeLimitMs}
              onChange={(e) => onChangeTimeLimitMs(Number(e.target.value))}
              className="h-9 px-3 border border-slate-300 rounded-md text-sm font-mono tabular-nums bg-white text-slate-900"
            >
              <option value={500}>500 ms</option>
              <option value={2000}>2,000 ms</option>
              <option value={5000}>5,000 ms</option>
              <option value={15000}>15,000 ms</option>
              <option value={30000}>30,000 ms</option>
            </select>
          </label>

          <label className="flex items-start gap-2.5 text-sm text-slate-800 pt-1">
            <input
              type="checkbox"
              checked={enableFailureCaching}
              onChange={(e) => onChangeFailureCaching(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-700"
            />
            <span>
              <span className="font-medium block text-xs text-slate-900">
                Failure Caching (Proven Dead-Ends)
              </span>
              <span className="text-xs text-slate-500">
                Caches exhaustively proven failed states only; never caches timed-out or cancelled branches.
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2.5 text-sm text-slate-800 pt-1">
            <input
              type="checkbox"
              checked={preventSameDayDuplicate}
              onChange={(e) => onChangePreventSameDayDuplicate(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-slate-300 text-blue-700"
            />
            <span>
              <span className="font-medium block text-xs text-slate-900">
                Prevent Same-Day Duplicate Activities
              </span>
              <span className="text-xs text-slate-500">
                Distributes lectures of the same subject across distinct days when weekly load permits.
              </span>
            </span>
          </label>
        </div>
      </div>

      {/* Live / Final Execution Metrics */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex items-center justify-between gap-4 mb-4">
          <h3 className="text-sm font-semibold text-slate-900">Execution Status & Search Metrics</h3>
          <StatusBadge status={solverStatus} />
        </div>

        {progress && solverStatus === 'RUNNING' && (
          <div className="mb-4">
            <div className="flex justify-between text-xs text-slate-600 font-mono tabular-nums mb-1.5">
              <span>
                Assigned {progress.assignedCount} / {progress.totalVariables || '?'} variables
              </span>
              <span>{progress.elapsedMs.toFixed(1)} ms</span>
            </div>
            <div className="h-2 w-full bg-slate-100 rounded overflow-hidden">
              <div
                className="h-full bg-blue-700 transition-all duration-150"
                style={{
                  width:
                    progress.totalVariables > 0
                      ? `${Math.min(100, Math.round((progress.assignedCount / progress.totalVariables) * 100))}%`
                      : '15%',
                }}
              />
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-slate-200 pt-4">
          <MetricCell
            label="Variables Assigned"
            value={
              stats
                ? `${stats.assignedCount} / ${stats.variableCount}`
                : feasibility
                  ? `0 / ${feasibility.summary.totalVariables}`
                  : '—'
            }
          />
          <MetricCell
            label="Nodes Explored"
            value={stats ? stats.nodesExplored.toLocaleString() : progress ? progress.nodesExplored.toLocaleString() : '—'}
          />
          <MetricCell
            label="Backtracks"
            value={stats ? stats.backtracks.toLocaleString() : progress ? progress.backtracks.toLocaleString() : '—'}
          />
          <MetricCell
            label="Forward Prunings"
            value={stats ? stats.forwardPrunings.toLocaleString() : '—'}
          />
          <MetricCell
            label="Undo Operations"
            value={stats ? stats.undoOperations.toLocaleString() : '—'}
          />
          <MetricCell
            label="Failure Cache Hits"
            value={stats ? stats.cacheHits.toLocaleString() : progress ? progress.cacheHits.toLocaleString() : '—'}
          />
          <MetricCell
            label="Failure Cache Writes"
            value={stats ? stats.cacheWrites.toLocaleString() : '—'}
          />
          <MetricCell
            label="Elapsed Time"
            value={stats ? `${stats.elapsedMs.toFixed(2)} ms` : progress ? `${progress.elapsedMs.toFixed(1)} ms` : '—'}
          />
        </div>
      </div>

      {/* Diagnostics */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            Pre-Check & Solver Diagnostics ({diagnostics.length})
          </h3>
          {feasibility && (
            <span className="text-xs text-slate-600 font-mono tabular-nums">
              Pre-Check: {feasibility.feasible ? 'READY' : 'BLOCKED'} · {feasibility.summary.totalRequiredPeriods} required periods
            </span>
          )}
        </div>

        {diagnostics.length === 0 ? (
          <div className="p-5 text-xs text-slate-500">
            No constraint violations or warnings reported. Run Check Feasibility or Generate Timetable to inspect live diagnostics.
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {diagnostics.map((d, idx) => (
              <div key={`${d.code}-${idx}`} className="px-5 py-3 flex items-start gap-3 text-sm">
                {d.severity === 'ERROR' ? (
                  <XCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
                ) : d.severity === 'WARNING' ? (
                  <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
                ) : (
                  <Info className="w-4 h-4 text-blue-600 mt-0.5 shrink-0" />
                )}
                <div>
                  <div className="text-xs font-mono text-slate-500">{d.code}</div>
                  <div className="text-sm text-slate-800 mt-0.5">{d.message}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Hard Constraints Verification Ledger */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <h3 className="text-sm font-semibold text-slate-900 mb-3">
          Hard Constraint Verification Scope (20 Enforced Rules)
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2 text-xs text-slate-700">
          {HARD_CONSTRAINTS.map((label, i) => (
            <div key={label} className="flex items-center gap-2 py-1 border-b border-slate-100">
              <CheckCircle2
                className={`w-3.5 h-3.5 shrink-0 ${
                  result?.status === 'FEASIBLE' ? 'text-emerald-600' : 'text-slate-400'
                }`}
              />
              <span className="font-mono tabular-nums text-slate-400 w-5">
                {String(i + 1).padStart(2, '0')}.
              </span>
              <span>{label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

const MetricCell: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div>
    <div className="text-xs text-slate-500">{label}</div>
    <div className="text-base font-semibold text-slate-900 font-mono tabular-nums mt-0.5">
      {value}
    </div>
  </div>
);

const StatusBadge: React.FC<{ status: SolverStatus | 'IDLE' | 'RUNNING' }> = ({ status }) => {
  if (status === 'FEASIBLE') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
        <CheckCircle2 className="w-4 h-4" />
        FEASIBLE (Verified Complete)
      </span>
    );
  }
  if (status === 'INFEASIBLE' || status === 'INVALID_INPUT' || status === 'ERROR') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
        <XCircle className="w-4 h-4" />
        {status}
      </span>
    );
  }
  if (status === 'TIMEOUT' || status === 'CANCELLED') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
        <AlertTriangle className="w-4 h-4" />
        {status}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
      <Info className="w-4 h-4" />
      {status}
    </span>
  );
};
