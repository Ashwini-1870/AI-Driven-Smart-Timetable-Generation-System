import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CalendarDays,
  CheckSquare,
  Database,
  Play,
  SlidersHorizontal,
  Square,
  Upload,
} from 'lucide-react';
import { AcademicDataPanel } from './components/AcademicDataPanel.tsx';
import { SolverPanel } from './components/SolverPanel.tsx';
import { TeachingLoadUploader } from './components/TeachingLoadUploader.tsx';
import { TimetableGrid } from './components/TimetableGrid.tsx';
import type {
  FeasibilityCheckResult,
  ScheduledAssignment,
  SolverProblemInput,
  SolverProgress,
  SolverResult,
  SolverStatus,
} from './engine/types.ts';
import type { SqlDatabaseBundle, TeachingLoadRow } from './engine/index.ts';

type WorkspaceSection = 'TIMETABLE' | 'UPLOAD' | 'DATA' | 'SOLVER';

export default function App() {
  const [section, setSection] = useState<WorkspaceSection>('TIMETABLE');
  const [problem, setProblem] = useState<SolverProblemInput | null>(null);
  const [uploadedRows, setUploadedRows] = useState<TeachingLoadRow[] | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Solver configuration
  const [timeLimitMs, setTimeLimitMs] = useState<number>(15000);
  const [enableFailureCaching, setEnableFailureCaching] = useState<boolean>(true);
  const [preventSameDayDuplicate, setPreventSameDayDuplicate] = useState<boolean>(true);

  // Execution state
  const [feasibility, setFeasibility] = useState<FeasibilityCheckResult | null>(null);
  const [solverStatus, setSolverStatus] = useState<SolverStatus | 'IDLE' | 'RUNNING'>('IDLE');
  const [progress, setProgress] = useState<SolverProgress | null>(null);
  const [result, setResult] = useState<SolverResult | null>(null);
  const [assignments, setAssignments] = useState<ScheduledAssignment[]>([]);

  const activeJobIdRef = useRef<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const loadSampleProblem = useCallback(async () => {
    try {
      setLoadError(null);
      const res = await fetch('/api/problem/sample');
      if (!res.ok) throw new Error(`Failed to load dataset (${res.status})`);
      const data = (await res.json()) as SolverProblemInput;
      setProblem(data);
      setUploadedRows(undefined);
      setFeasibility(null);
      setResult(null);
      setAssignments([]);
      setSolverStatus('IDLE');
      setProgress(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load academic dataset.');
    }
  }, []);

  const loadDSAllYearsProblem = useCallback(async () => {
    try {
      setLoadError(null);
      const res = await fetch('/api/teaching-load/ds-all-years');
      if (res.ok) {
        const bundle = (await res.json()) as SqlDatabaseBundle;
        setProblem(bundle.problem);
        setUploadedRows(bundle.rows);
        setFeasibility(null);
        setResult(null);
        setAssignments([]);
        setSolverStatus('IDLE');
        setProgress(null);
        return;
      }
      await loadSampleProblem();
    } catch {
      await loadSampleProblem();
    }
  }, [loadSampleProblem]);

  useEffect(() => {
    void loadDSAllYearsProblem();
    return () => stopPolling();
  }, [loadDSAllYearsProblem, stopPolling]);

  const handleCheckFeasibility = async () => {
    if (!problem) return;
    try {
      const res = await fetch('/api/timetable/feasibility', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          problem,
          options: { preventSameDayDuplicateActivities: preventSameDayDuplicate },
        }),
      });
      const data = (await res.json()) as FeasibilityCheckResult;
      setFeasibility(data);
      setSection('SOLVER');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Feasibility check request failed.');
    }
  };

  const handleGenerateTimetable = async (problemOverride?: SolverProblemInput) => {
    const activeProblem = problemOverride ?? problem;
    if (!activeProblem || solverStatus === 'RUNNING') return;
    stopPolling();
    setSolverStatus('RUNNING');
    setResult(null);
    setProgress({
      nodesExplored: 0,
      backtracks: 0,
      assignedCount: 0,
      totalVariables: 0,
      cacheHits: 0,
      elapsedMs: 0,
    });

    try {
      const feasRes = await fetch('/api/timetable/feasibility', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          problem: activeProblem,
          options: { preventSameDayDuplicateActivities: preventSameDayDuplicate },
        }),
      });
      const feasData = (await feasRes.json()) as FeasibilityCheckResult;
      setFeasibility(feasData);

      const jobRes = await fetch('/api/timetable/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          problem: activeProblem,
          options: {
            timeLimitMs,
            enableFailureCaching,
            preventSameDayDuplicateActivities: preventSameDayDuplicate,
          },
        }),
      });
      if (!jobRes.ok) {
        throw new Error(`Failed to start solver job (${jobRes.status})`);
      }
      const { jobId } = (await jobRes.json()) as { jobId: string };
      activeJobIdRef.current = jobId;

      const pollJob = async () => {
        try {
          const statusRes = await fetch(`/api/timetable/jobs/${jobId}`);
          if (!statusRes.ok) return;
          const payload = (await statusRes.json()) as {
            status: 'RUNNING' | SolverStatus;
            progress: SolverProgress;
            result: SolverResult | null;
          };
          setProgress(payload.progress);
          if (payload.status !== 'RUNNING' && payload.result) {
            stopPolling();
            activeJobIdRef.current = null;
            setSolverStatus(payload.result.status);
            setResult(payload.result);
            setAssignments(
              payload.result.status === 'FEASIBLE' ? payload.result.assignments : [],
            );
            if (payload.result.status !== 'FEASIBLE') {
              setSection('SOLVER');
            }
          }
        } catch {
          // ignore transient poll error
        }
      };

      await pollJob();
      pollTimerRef.current = window.setInterval(() => {
        void pollJob();
      }, 150);
    } catch (err) {
      stopPolling();
      setSolverStatus('ERROR');
      setLoadError(err instanceof Error ? err.message : 'Timetable generation failed.');
    }
  };

  const handleCancelGeneration = async () => {
    const jobId = activeJobIdRef.current;
    if (!jobId) return;
    try {
      await fetch(`/api/timetable/jobs/${jobId}/cancel`, { method: 'POST' });
    } catch {
      // ignore cancel network error
    }
  };

  const activeSemesterName =
    problem?.semesters.find((s) => s.id === problem.semesterId)?.name ?? problem?.semesterId ?? '';

  const sectionLabel =
    section === 'TIMETABLE'
      ? 'Timetable Grid'
      : section === 'UPLOAD'
        ? 'Upload Teaching Load'
        : section === 'DATA'
          ? 'Academic Data'
          : 'Solver & Diagnostics';

  const handleApplyUploadedProblem = (
    nextProblem: SolverProblemInput,
    autoGenerate: boolean,
    rowsSnapshot?: TeachingLoadRow[],
  ) => {
    setProblem(nextProblem);
    if (rowsSnapshot) {
      setUploadedRows(rowsSnapshot);
    }
    setFeasibility(null);
    setResult(null);
    setAssignments([]);
    setSolverStatus('IDLE');
    setProgress(null);
    setSection('TIMETABLE');
    if (autoGenerate) {
      void handleGenerateTimetable(nextProblem);
    }
  };

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Sidebar (248px) */}
      <aside className="w-[248px] shrink-0 bg-white border-r border-slate-200 flex flex-col justify-between p-4">
        <div>
          <div className="px-2 py-2 mb-4">
            <div className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
              ChronoCSP
            </div>
          </div>

          <nav className="space-y-1">
            <button
              type="button"
              onClick={() => setSection('TIMETABLE')}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                section === 'TIMETABLE'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <CalendarDays className="w-4 h-4 shrink-0" />
              Timetable Grid
            </button>

            <button
              type="button"
              onClick={() => setSection('UPLOAD')}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                section === 'UPLOAD'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Upload className="w-4 h-4 shrink-0" />
              Upload Teaching Load
            </button>

            <button
              type="button"
              onClick={() => setSection('DATA')}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                section === 'DATA'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Database className="w-4 h-4 shrink-0" />
              Academic Data
            </button>

            <button
              type="button"
              onClick={() => setSection('SOLVER')}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                section === 'SOLVER'
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4 shrink-0" />
              Solver & Diagnostics
            </button>
          </nav>
        </div>

        {problem && (
          <div className="border-t border-slate-200 pt-4 px-2 space-y-2 text-xs text-slate-600">
            <div className="font-medium text-slate-800 truncate">{activeSemesterName}</div>
            <div className="font-mono tabular-nums space-y-1 text-slate-500">
              <div>{problem.selectedClassIds.length} classes in global scope</div>
              <div>
                {problem.teachers.length} faculty ·{' '}
                {problem.rooms.filter((r) => r.kind === 'CLASSROOM').length} classrooms ·{' '}
                {problem.rooms.filter((r) => r.kind === 'LAB').length} labs
              </div>
              <div>{problem.fixedActivities.length} fixed activities</div>
            </div>
          </div>
        )}
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Contextual Bar */}
        <header className="h-14 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-2 text-sm text-slate-600 truncate">
            <span className="font-medium text-slate-900 whitespace-nowrap">Academic Scheduling</span>
            <span aria-hidden="true">/</span>
            <span className="truncate">{activeSemesterName || 'Loading...'}</span>
            <span aria-hidden="true">/</span>
            <span className="text-slate-900 font-medium whitespace-nowrap">{sectionLabel}</span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleCheckFeasibility}
              disabled={!problem || solverStatus === 'RUNNING'}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <CheckSquare className="w-3.5 h-3.5" />
              Check Feasibility
            </button>

            {solverStatus === 'RUNNING' ? (
              <button
                type="button"
                onClick={handleCancelGeneration}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Square className="w-3.5 h-3.5" />
                Cancel Generation
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleGenerateTimetable()}
                disabled={!problem}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                Generate Timetable
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1400px] w-full mx-auto">
          {loadError && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
              {loadError}
            </div>
          )}

          {!problem ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-sm text-slate-500">
              Loading institutional academic dataset...
            </div>
          ) : (
            <>
              {section === 'TIMETABLE' && (
                <TimetableGrid
                  problem={problem}
                  assignments={assignments}
                  solverStatus={solverStatus}
                  onGenerate={() => void handleGenerateTimetable()}
                  onOpenUpload={() => setSection('UPLOAD')}
                />
              )}

              {section === 'UPLOAD' && (
                <TeachingLoadUploader
                  initialRows={uploadedRows}
                  initialRooms={problem.rooms}
                  initialSemesterName={activeSemesterName}
                  onApplyProblem={handleApplyUploadedProblem}
                />
              )}

              {section === 'DATA' && (
                <AcademicDataPanel
                  problem={problem}
                  onChange={(next) => {
                    setProblem(next);
                    setFeasibility(null);
                  }}
                  onResetSample={() => void loadDSAllYearsProblem()}
                />
              )}

              {section === 'SOLVER' && (
                <SolverPanel
                  timeLimitMs={timeLimitMs}
                  onChangeTimeLimitMs={setTimeLimitMs}
                  enableFailureCaching={enableFailureCaching}
                  onChangeFailureCaching={setEnableFailureCaching}
                  preventSameDayDuplicate={preventSameDayDuplicate}
                  onChangePreventSameDayDuplicate={setPreventSameDayDuplicate}
                  feasibility={feasibility}
                  solverStatus={solverStatus}
                  progress={progress}
                  result={result}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
