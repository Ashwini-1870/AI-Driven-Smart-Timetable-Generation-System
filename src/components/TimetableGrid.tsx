import React, { useMemo, useState } from 'react';
import { Download, Lock, Play, CalendarClock, Upload } from 'lucide-react';
import type {
  ScheduledAssignment,
  SolverProblemInput,
  SolverStatus,
} from '../engine/types.ts';

interface TimetableGridProps {
  problem: SolverProblemInput;
  assignments: ScheduledAssignment[];
  solverStatus: SolverStatus | 'IDLE' | 'RUNNING';
  onGenerate: () => void;
  onOpenUpload?: () => void;
}

type ViewPerspective = 'CLASS' | 'TEACHER' | 'ROOM';

export const TimetableGrid: React.FC<TimetableGridProps> = ({
  problem,
  assignments,
  solverStatus,
  onGenerate,
  onOpenUpload,
}) => {
  const [perspective, setPerspective] = useState<ViewPerspective>('CLASS');

  const selectedClasses = useMemo(
    () => problem.classes.filter((c) => problem.selectedClassIds.includes(c.id)),
    [problem.classes, problem.selectedClassIds],
  );

  const [selectedEntityId, setSelectedEntityId] = useState<string>('');

  const entityOptions = useMemo(() => {
    if (perspective === 'CLASS') {
      return selectedClasses.map((c) => ({ id: c.id, label: `${c.name} (${c.studentCount} students)` }));
    }
    if (perspective === 'TEACHER') {
      return problem.teachers.map((t) => ({ id: t.id, label: t.name }));
    }
    return problem.rooms.map((r) => ({
      id: r.id,
      label: `${r.name} · ${r.kind === 'LAB' ? 'Lab' : 'Room'} (Cap ${r.capacity})`,
    }));
  }, [perspective, selectedClasses, problem.teachers, problem.rooms]);

  const activeEntityId = useMemo(() => {
    if (entityOptions.some((e) => e.id === selectedEntityId)) {
      return selectedEntityId;
    }
    return entityOptions[0]?.id ?? '';
  }, [entityOptions, selectedEntityId]);

  const subjectMap = useMemo(
    () => new Map(problem.subjects.map((s) => [s.id, s])),
    [problem.subjects],
  );
  const teacherMap = useMemo(
    () => new Map(problem.teachers.map((t) => [t.id, t])),
    [problem.teachers],
  );
  const roomMap = useMemo(
    () => new Map(problem.rooms.map((r) => [r.id, r])),
    [problem.rooms],
  );
  const classMap = useMemo(
    () => new Map(problem.classes.map((c) => [c.id, c])),
    [problem.classes],
  );

  const filteredAssignments = useMemo(() => {
    if (!activeEntityId) return [];
    return assignments.filter((a) => {
      if (perspective === 'CLASS') return a.classId === activeEntityId;
      if (perspective === 'TEACHER') return a.teacherId === activeEntityId;
      return a.roomId === activeEntityId;
    });
  }, [assignments, perspective, activeEntityId]);

  const { daysPerWeek, periodsPerDay, dayNames, periodLabels, blockedPeriods, prohibitedBreakAfterPeriods } =
    problem.scheduleConfig;

  const blockedSet = useMemo(() => new Set(blockedPeriods), [blockedPeriods]);
  const breakAfterSet = useMemo(
    () => new Set(prohibitedBreakAfterPeriods),
    [prohibitedBreakAfterPeriods],
  );

  const roomAllocationStats = useMemo(() => {
    const periodsByRoom = new Map<string, number>();
    for (const a of assignments) {
      periodsByRoom.set(a.roomId, (periodsByRoom.get(a.roomId) ?? 0) + a.duration);
    }
    const classrooms = problem.rooms
      .filter((r) => r.kind === 'CLASSROOM')
      .map((r) => ({ room: r, periods: periodsByRoom.get(r.id) ?? 0 }));
    const labs = problem.rooms
      .filter((r) => r.kind === 'LAB')
      .map((r) => ({ room: r, periods: periodsByRoom.get(r.id) ?? 0 }));
    return { classrooms, labs };
  }, [assignments, problem.rooms]);

  const exportCsv = () => {
    if (assignments.length === 0) return;
    const headers = [
      'Day',
      'StartPeriod',
      'Duration',
      'Class',
      'Batch',
      'SubjectCode',
      'SubjectName',
      'Kind',
      'Teacher',
      'Room',
      'Fixed',
    ];
    const rows = assignments.map((a) => {
      const cls = classMap.get(a.classId);
      const batch = cls?.batches.find((b) => b.id === a.batchId);
      const subj = subjectMap.get(a.subjectId);
      const tch = teacherMap.get(a.teacherId);
      const rm = roomMap.get(a.roomId);
      return [
        dayNames[a.day] ?? `Day ${a.day + 1}`,
        String(a.startPeriod + 1),
        String(a.duration),
        cls?.name ?? a.classId,
        batch?.name ?? 'Full Division',
        subj?.code ?? a.subjectId,
        subj?.name ?? '',
        a.kind,
        tch?.name ?? a.teacherId,
        rm?.name ?? a.roomId,
        a.isFixed ? 'Yes' : 'No',
      ]
        .map((v) => `"${v.replace(/"/g, '""')}"`)
        .join(',');
    });

    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `timetable-${problem.semesterId}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (assignments.length === 0) {
    return (
      <div className="space-y-4">
        <div className="bg-white border border-slate-200 rounded-lg p-10 flex flex-col items-center justify-center text-center min-h-[360px]">
          <CalendarClock className="w-8 h-8 text-slate-400 mb-3" strokeWidth={1.5} />
          <h2 className="text-lg font-semibold text-slate-900 mb-1.5">
            {solverStatus === 'RUNNING'
              ? 'Solving Global Timetable Constraints...'
              : 'Ready to Generate Global DS Department Timetable'}
          </h2>
          <p className="text-sm text-slate-600 max-w-lg mb-6">
            {solverStatus === 'INFEASIBLE' ||
            solverStatus === 'INVALID_INPUT' ||
            solverStatus === 'TIMEOUT' ||
            solverStatus === 'CANCELLED'
              ? `Last solver run ended with status ${solverStatus}. Inspect Solver & Diagnostics to review constraint conflicts or adjust academic data.`
              : `Configured for ${selectedClasses.length} classes (${selectedClasses.map((c) => c.name).join(', ')}) with ${roomAllocationStats.classrooms.length} classrooms, ${roomAllocationStats.labs.length} labs, and 2-hour practical blocks.`}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            {onOpenUpload && (
              <button
                type="button"
                onClick={onOpenUpload}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-4 h-4" />
                Upload Teaching Load
              </button>
            )}
            <button
              type="button"
              onClick={onGenerate}
              disabled={solverStatus === 'RUNNING'}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-4 h-4" />
              Generate Timetable
            </button>
          </div>
        </div>

        {/* Configured Classrooms & Labs Preview */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <h3 className="text-xs font-semibold text-slate-700 mb-2">
              Configured Classrooms ({roomAllocationStats.classrooms.length})
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              {roomAllocationStats.classrooms.map(({ room }) => (
                <div key={room.id} className="border border-slate-200 rounded px-2.5 py-1.5 bg-slate-50/70">
                  <div className="font-medium text-slate-900 truncate">{room.name}</div>
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums">Cap {room.capacity}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <h3 className="text-xs font-semibold text-slate-700 mb-2">
              Configured Laboratories ({roomAllocationStats.labs.length})
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              {roomAllocationStats.labs.map(({ room }) => (
                <div key={room.id} className="border border-slate-200 rounded px-2.5 py-1.5 bg-blue-50/40">
                  <div className="font-medium text-slate-900 truncate">{room.name}</div>
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums">Cap {room.capacity}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              {(
                [
                  { id: 'CLASS', label: 'Class View' },
                  { id: 'TEACHER', label: 'Faculty View' },
                  { id: 'ROOM', label: 'Room & Lab View' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPerspective(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    perspective === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Select schedule entity"
              value={activeEntityId}
              onChange={(e) => setSelectedEntityId(e.target.value)}
              className="h-9 px-3 text-sm bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {entityOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-4">
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              <span>{filteredAssignments.length} sessions</span>
              <span className="mx-1.5" aria-hidden="true">·</span>
              <span>{filteredAssignments.reduce((s, a) => s + a.duration, 0)} periods/wk</span>
            </div>
            <button
              type="button"
              onClick={exportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {/* Quick Class Switcher across FY, SY-A, SY-B, TY-A, TY-B, BTech */}
        {perspective === 'CLASS' && selectedClasses.length > 1 && selectedClasses.length <= 10 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
            <span className="text-[11px] font-medium text-slate-500 mr-1">Years / Divisions:</span>
            {selectedClasses.map((cls) => (
              <button
                key={cls.id}
                type="button"
                onClick={() => setSelectedEntityId(cls.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                  activeEntityId === cls.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                }`}
              >
                {cls.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Classroom & Laboratory Allocation Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="bg-white border border-slate-200 rounded-lg p-3">
          <div className="text-xs font-semibold text-slate-700 mb-2">
            Classrooms ({roomAllocationStats.classrooms.length})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {roomAllocationStats.classrooms.map(({ room, periods }) => (
              <button
                key={room.id}
                type="button"
                onClick={() => {
                  setPerspective('ROOM');
                  setSelectedEntityId(room.id);
                }}
                className={`px-2.5 py-1 text-[11px] border rounded text-left transition-colors ${
                  perspective === 'ROOM' && activeEntityId === room.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                <span className="font-medium">{room.name}</span>
                <span className="ml-1.5 font-mono tabular-nums opacity-75">
                  {periods}p · Cap {room.capacity}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-3">
          <div className="text-xs font-semibold text-slate-700 mb-2">
            Laboratories ({roomAllocationStats.labs.length})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {roomAllocationStats.labs.map(({ room, periods }) => (
              <button
                key={room.id}
                type="button"
                onClick={() => {
                  setPerspective('ROOM');
                  setSelectedEntityId(room.id);
                }}
                className={`px-2.5 py-1 text-[11px] border rounded text-left transition-colors ${
                  perspective === 'ROOM' && activeEntityId === room.id
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-blue-50/50 hover:bg-blue-50 text-slate-800 border-blue-200'
                }`}
              >
                <span className="font-medium">{room.name}</span>
                <span className="ml-1.5 font-mono tabular-nums opacity-75">
                  {periods}p · Cap {room.capacity}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Matrix */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        <table className="w-full border-collapse min-w-[920px] table-fixed">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50">
              <th className="w-36 py-2.5 px-3 text-left text-xs font-semibold text-slate-600 border-r border-slate-200">
                Period
              </th>
              {Array.from({ length: daysPerWeek }, (_, day) => (
                <th
                  key={day}
                  className="py-2.5 px-3 text-left text-xs font-semibold text-slate-700 border-r last:border-r-0 border-slate-200"
                >
                  {dayNames[day] ?? `Day ${day + 1}`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: periodsPerDay }, (_, period) => {
              const isBlocked = blockedSet.has(period);
              const hasBreakAfter = breakAfterSet.has(period);
              const periodLabel = periodLabels[period] ?? `Period ${period + 1}`;

              return (
                <React.Fragment key={period}>
                  <tr
                    className={`border-b border-slate-200 ${
                      isBlocked ? 'bg-slate-100/70' : 'bg-white'
                    }`}
                  >
                    <td className="py-2.5 px-3 align-top border-r border-slate-200">
                      <div className="text-xs font-medium text-slate-800 font-mono tabular-nums">
                        P{period + 1}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                        {periodLabel}
                      </div>
                    </td>

                    {Array.from({ length: daysPerWeek }, (_, day) => {
                      if (isBlocked) {
                        return (
                          <td
                            key={day}
                            className="py-2.5 px-3 text-xs text-slate-400 border-r last:border-r-0 border-slate-200"
                          >
                            Recess / Blocked
                          </td>
                        );
                      }

                      // Find assignments covering this (day, period)
                      const covering = filteredAssignments.filter(
                        (a) =>
                          a.day === day &&
                          period >= a.startPeriod &&
                          period < a.startPeriod + a.duration,
                      );

                      // Check if an assignment starts at this period vs continues from earlier
                      const startingHere = covering.filter((a) => a.startPeriod === period);
                      const continuing = covering.filter((a) => a.startPeriod < period);

                      return (
                        <td
                          key={day}
                          className="p-2 align-top border-r last:border-r-0 border-slate-200"
                        >
                          {covering.length === 0 ? (
                            <span className="text-xs text-slate-300">—</span>
                          ) : (
                            <div className="space-y-1.5">
                              {startingHere.map((a) => {
                                const subj = subjectMap.get(a.subjectId);
                                const tch = teacherMap.get(a.teacherId);
                                const rm = roomMap.get(a.roomId);
                                const cls = classMap.get(a.classId);
                                const batch = cls?.batches.find((b) => b.id === a.batchId);

                                return (
                                  <div
                                    key={a.variableId}
                                    className={`p-2 rounded border text-xs ${
                                      a.kind === 'PRACTICAL'
                                        ? 'bg-blue-50/60 border-blue-200 text-slate-900'
                                        : 'bg-slate-50 border-slate-200 text-slate-900'
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-1 font-semibold text-slate-900">
                                      <span className="truncate">
                                        {subj?.code ?? a.subjectId} · {subj?.name ?? ''}
                                      </span>
                                      {a.isFixed && (
                                        <Lock className="w-3 h-3 text-slate-500 shrink-0" aria-label="Fixed activity" />
                                      )}
                                    </div>
                                    <div className="mt-1 text-[11px] text-slate-600 space-y-0.5">
                                      <div className="truncate">
                                        {a.kind === 'PRACTICAL'
                                          ? `${batch?.name ?? a.batchId} (${a.duration}h lab)`
                                          : 'Full Division Lecture'}
                                        {perspective !== 'CLASS' && cls ? ` · ${cls.name}` : ''}
                                      </div>
                                      <div className="truncate text-slate-600">
                                        {perspective !== 'TEACHER' ? (tch?.name ?? a.teacherId) : ''}
                                        {perspective !== 'TEACHER' && perspective !== 'ROOM' ? ' · ' : ''}
                                        {perspective !== 'ROOM'
                                          ? `${rm?.kind === 'LAB' ? 'Lab' : 'Room'}: ${rm?.name ?? a.roomId}`
                                          : ''}
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}

                              {continuing.map((a) => {
                                const subj = subjectMap.get(a.subjectId);
                                const cls = classMap.get(a.classId);
                                const batch = cls?.batches.find((b) => b.id === a.batchId);
                                return (
                                  <div
                                    key={`${a.variableId}-cont`}
                                    className="px-2 py-1.5 rounded border border-dashed border-blue-200 bg-blue-50/30 text-[11px] text-slate-600"
                                  >
                                    {subj?.code} · {batch?.name ?? 'Lab'} (cont.)
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                  {hasBreakAfter && (
                    <tr className="bg-amber-50/60 border-b border-amber-200">
                      <td
                        colSpan={daysPerWeek + 1}
                        className="py-1 px-3 text-[11px] font-medium text-amber-800"
                      >
                        Prohibited Break Boundary after Period {period + 1} (practical blocks cannot span across)
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
