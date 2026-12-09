import React, { useState } from 'react';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { FixedActivity, SolverProblemInput } from '../engine/types.ts';

interface AcademicDataPanelProps {
  problem: SolverProblemInput;
  onChange: (next: SolverProblemInput) => void;
  onResetSample: () => void;
}

type DataTab = 'CLASSES' | 'SUBJECTS' | 'FACULTY' | 'ROOMS' | 'FIXED' | 'CONFIG';

export const AcademicDataPanel: React.FC<AcademicDataPanelProps> = ({
  problem,
  onChange,
  onResetSample,
}) => {
  const [activeTab, setActiveTab] = useState<DataTab>('CLASSES');

  const toggleSelectedClass = (classId: string) => {
    const exists = problem.selectedClassIds.includes(classId);
    const nextIds = exists
      ? problem.selectedClassIds.filter((id) => id !== classId)
      : [...problem.selectedClassIds, classId];
    onChange({ ...problem, selectedClassIds: nextIds });
  };

  const updateSubjectNumber = (
    subjectId: string,
    field: 'lecturePeriodsPerWeek' | 'practicalPeriodsPerWeek' | 'practicalBlockDuration',
    value: number,
  ) => {
    onChange({
      ...problem,
      subjects: problem.subjects.map((s) =>
        s.id === subjectId ? { ...s, [field]: Math.max(0, Math.floor(value || 0)) } : s,
      ),
    });
  };

  const toggleTeacherUnavailable = (teacherId: string, day: number, period: number) => {
    onChange({
      ...problem,
      teachers: problem.teachers.map((t) => {
        if (t.id !== teacherId) return t;
        const exists = t.unavailableSlots.some((u) => u.day === day && u.period === period);
        return {
          ...t,
          unavailableSlots: exists
            ? t.unavailableSlots.filter((u) => !(u.day === day && u.period === period))
            : [...t.unavailableSlots, { day, period }],
        };
      }),
    });
  };

  const updateRoomCapacity = (roomId: string, capacity: number) => {
    onChange({
      ...problem,
      rooms: problem.rooms.map((r) =>
        r.id === roomId ? { ...r, capacity: Math.max(1, Math.floor(capacity || 1)) } : r,
      ),
    });
  };

  const toggleRoomUnavailable = (roomId: string, day: number, period: number) => {
    onChange({
      ...problem,
      rooms: problem.rooms.map((r) => {
        if (r.id !== roomId) return r;
        const exists = r.unavailableSlots.some((u) => u.day === day && u.period === period);
        return {
          ...r,
          unavailableSlots: exists
            ? r.unavailableSlots.filter((u) => !(u.day === day && u.period === period))
            : [...r.unavailableSlots, { day, period }],
        };
      }),
    });
  };

  const removeFixedActivity = (id: string) => {
    onChange({
      ...problem,
      fixedActivities: problem.fixedActivities.filter((f) => f.id !== id),
    });
  };

  const addFixedActivity = (fa: FixedActivity) => {
    onChange({
      ...problem,
      fixedActivities: [...problem.fixedActivities, fa],
    });
  };

  const toggleBreakAfter = (period: number) => {
    const current = problem.scheduleConfig.prohibitedBreakAfterPeriods;
    const next = current.includes(period)
      ? current.filter((p) => p !== period)
      : [...current, period].sort((a, b) => a - b);
    onChange({
      ...problem,
      scheduleConfig: { ...problem.scheduleConfig, prohibitedBreakAfterPeriods: next },
    });
  };

  const toggleBlockedPeriod = (period: number) => {
    const current = problem.scheduleConfig.blockedPeriods;
    const next = current.includes(period)
      ? current.filter((p) => p !== period)
      : [...current, period].sort((a, b) => a - b);
    onChange({
      ...problem,
      scheduleConfig: { ...problem.scheduleConfig, blockedPeriods: next },
    });
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
          {(
            [
              { id: 'CLASSES', label: 'Classes & Scope' },
              { id: 'SUBJECTS', label: 'Subjects & Workload' },
              { id: 'FACULTY', label: 'Faculty Availability' },
              { id: 'ROOMS', label: 'Rooms & Labs' },
              { id: 'FIXED', label: 'Fixed Activities' },
              { id: 'CONFIG', label: 'Breaks & Periods' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                activeTab === t.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onResetSample}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset Institutional Dataset
        </button>
      </div>

      {activeTab === 'CLASSES' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Global Generation Scope ({problem.selectedClassIds.length} of {problem.classes.length} selected)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                All selected classes across departments are solved simultaneously so shared teachers and rooms cannot conflict.
              </p>
            </div>
            <select
              aria-label="Active Academic Semester"
              value={problem.semesterId}
              onChange={(e) => onChange({ ...problem, semesterId: e.target.value })}
              className="h-9 px-3 text-sm bg-white border border-slate-300 rounded-md text-slate-900"
            >
              {problem.semesters.map((sem) => (
                <option key={sem.id} value={sem.id}>
                  {sem.name} ({sem.academicYear})
                </option>
              ))}
            </select>
          </div>
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-4 w-20">Include</th>
                <th className="py-2.5 px-4">Class</th>
                <th className="py-2.5 px-4">Department</th>
                <th className="py-2.5 px-4 text-right">Students</th>
                <th className="py-2.5 px-4">Batches</th>
                <th className="py-2.5 px-4">Subjects</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {problem.classes.map((cls) => {
                const dept = problem.departments.find((d) => d.id === cls.departmentId);
                const selected = problem.selectedClassIds.includes(cls.id);
                return (
                  <tr key={cls.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4">
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleSelectedClass(cls.id)}
                        aria-label={`Include ${cls.name}`}
                        className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                      />
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{cls.name}</td>
                    <td className="py-2.5 px-4 text-slate-600">{dept?.name ?? cls.departmentId}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-800">
                      {cls.studentCount}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 font-mono tabular-nums">
                      {cls.batches.map((b) => `${b.name} (${b.studentCount})`).join(' · ')}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600">
                      {cls.subjectIds
                        .map((sid) => problem.subjects.find((s) => s.id === sid)?.code ?? sid)
                        .join(' · ')}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'SUBJECTS' && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-2.5 px-4">Code</th>
                <th className="py-2.5 px-4">Subject Name</th>
                <th className="py-2.5 px-4">Required Lab Type</th>
                <th className="py-2.5 px-4 text-right">Lectures / Wk</th>
                <th className="py-2.5 px-4 text-right">Practicals / Wk</th>
                <th className="py-2.5 px-4 text-right">Block Size</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-sm">
              {problem.subjects.map((sub) => (
                <tr key={sub.id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 font-mono font-medium text-slate-900">{sub.code}</td>
                  <td className="py-2.5 px-4 text-slate-800">{sub.name}</td>
                  <td className="py-2.5 px-4 text-xs text-slate-600">
                    {sub.requiredLabType ?? 'None (Lecture only)'}
                  </td>
                  <td className="py-2 px-4 text-right">
                    <input
                      type="number"
                      min={0}
                      max={15}
                      value={sub.lecturePeriodsPerWeek}
                      onChange={(e) =>
                        updateSubjectNumber(sub.id, 'lecturePeriodsPerWeek', Number(e.target.value))
                      }
                      className="w-20 h-8 px-2 text-right font-mono tabular-nums border border-slate-300 rounded text-sm"
                    />
                  </td>
                  <td className="py-2 px-4 text-right">
                    <input
                      type="number"
                      min={0}
                      max={12}
                      value={sub.practicalPeriodsPerWeek}
                      onChange={(e) =>
                        updateSubjectNumber(sub.id, 'practicalPeriodsPerWeek', Number(e.target.value))
                      }
                      className="w-20 h-8 px-2 text-right font-mono tabular-nums border border-slate-300 rounded text-sm"
                    />
                  </td>
                  <td className="py-2 px-4 text-right">
                    <input
                      type="number"
                      min={1}
                      max={4}
                      value={sub.practicalBlockDuration}
                      onChange={(e) =>
                        updateSubjectNumber(sub.id, 'practicalBlockDuration', Number(e.target.value))
                      }
                      className="w-20 h-8 px-2 text-right font-mono tabular-nums border border-slate-300 rounded text-sm"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activeTab === 'FACULTY' && (
        <div className="space-y-4">
          {problem.teachers.map((t) => {
            const dept = problem.departments.find((d) => d.id === t.departmentId);
            return (
              <div key={t.id} className="bg-white border border-slate-200 rounded-lg p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">{t.name}</h4>
                    <div className="text-xs text-slate-500 mt-0.5">
                      <span>{dept?.name ?? t.departmentId}</span>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span>
                        Subjects: {t.eligibleSubjectIds.map((sid) => problem.subjects.find((s) => s.id === sid)?.code ?? sid).join(', ')}
                      </span>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span>
                        Classes: {t.eligibleClassIds.map((cid) => problem.classes.find((c) => c.id === cid)?.name ?? cid).join(', ')}
                      </span>
                    </div>
                  </div>
                  <div className="text-xs text-slate-600 font-mono tabular-nums">
                    Max Load: {t.maxWeeklyPeriods ?? 'Unlimited'} periods/wk · Click slots to mark unavailable
                  </div>
                </div>
                <div className="grid grid-cols-5 gap-2">
                  {Array.from({ length: problem.scheduleConfig.daysPerWeek }, (_, day) => (
                    <div key={day} className="border border-slate-200 rounded p-2">
                      <div className="text-[11px] font-semibold text-slate-600 mb-1.5">
                        {problem.scheduleConfig.dayNames[day]}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {Array.from({ length: problem.scheduleConfig.periodsPerDay }, (_, period) => {
                          const isBlocked = problem.scheduleConfig.blockedPeriods.includes(period);
                          const isUnavail = t.unavailableSlots.some(
                            (u) => u.day === day && u.period === period,
                          );
                          return (
                            <button
                              key={period}
                              type="button"
                              disabled={isBlocked}
                              onClick={() => toggleTeacherUnavailable(t.id, day, period)}
                              className={`px-2 py-1 text-[11px] font-mono tabular-nums rounded border transition-colors ${
                                isBlocked
                                  ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                                  : isUnavail
                                    ? 'bg-red-50 text-red-700 border-red-300 font-semibold'
                                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                              }`}
                            >
                              P{period + 1}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {activeTab === 'ROOMS' && (
        <div className="space-y-4">
          {problem.rooms.map((r) => (
            <div key={r.id} className="bg-white border border-slate-200 rounded-lg p-4">
              <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">{r.name}</h4>
                  <div className="text-xs text-slate-500 mt-0.5">
                    <span>{r.kind === 'LAB' ? 'Laboratory' : 'Classroom'}</span>
                    {r.labTypes && r.labTypes.length > 0 && (
                      <>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        <span>Types: {r.labTypes.join(', ')}</span>
                      </>
                    )}
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  Capacity
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={r.capacity}
                    onChange={(e) => updateRoomCapacity(r.id, Number(e.target.value))}
                    className="w-20 h-8 px-2 text-right font-mono tabular-nums border border-slate-300 rounded text-sm"
                  />
                </label>
              </div>
              <div className="grid grid-cols-5 gap-2">
                {Array.from({ length: problem.scheduleConfig.daysPerWeek }, (_, day) => (
                  <div key={day} className="border border-slate-200 rounded p-2">
                    <div className="text-[11px] font-semibold text-slate-600 mb-1.5">
                      {problem.scheduleConfig.dayNames[day]}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {Array.from({ length: problem.scheduleConfig.periodsPerDay }, (_, period) => {
                        const isBlocked = problem.scheduleConfig.blockedPeriods.includes(period);
                        const isUnavail = r.unavailableSlots.some(
                          (u) => u.day === day && u.period === period,
                        );
                        return (
                          <button
                            key={period}
                            type="button"
                            disabled={isBlocked}
                            onClick={() => toggleRoomUnavailable(r.id, day, period)}
                            className={`px-2 py-1 text-[11px] font-mono tabular-nums rounded border transition-colors ${
                              isBlocked
                                ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                                : isUnavail
                                  ? 'bg-red-50 text-red-700 border-red-300 font-semibold'
                                  : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                            }`}
                          >
                            P{period + 1}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {activeTab === 'FIXED' && (
        <FixedActivitiesEditor
          problem={problem}
          onAdd={addFixedActivity}
          onRemove={removeFixedActivity}
        />
      )}

      {activeTab === 'CONFIG' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-6">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 mb-1">Blocked Recess / Break Periods</h3>
            <p className="text-xs text-slate-500 mb-3">
              No lectures or practicals can be scheduled during blocked periods.
            </p>
            <div className="flex flex-wrap gap-2">
              {Array.from({ length: problem.scheduleConfig.periodsPerDay }, (_, p) => {
                const active = problem.scheduleConfig.blockedPeriods.includes(p);
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => toggleBlockedPeriod(p)}
                    className={`px-3 py-1.5 text-xs font-mono tabular-nums rounded border transition-colors ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    P{p + 1} · {problem.scheduleConfig.periodLabels[p] ?? ''}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-slate-200 pt-5">
            <h3 className="text-sm font-semibold text-slate-900 mb-1">
              Prohibited Break Boundaries Between Periods
            </h3>
            <p className="text-xs text-slate-500 mb-3">
              Practical blocks cannot span continuously across selected period transitions (e.g. short morning recess).
            </p>
            <div className="flex flex-wrap gap-2">
              {Array.from({ length: problem.scheduleConfig.periodsPerDay - 1 }, (_, p) => {
                const active = problem.scheduleConfig.prohibitedBreakAfterPeriods.includes(p);
                return (
                  <button
                    key={p}
                    type="button"
                    onClick={() => toggleBreakAfter(p)}
                    className={`px-3 py-1.5 text-xs font-mono tabular-nums rounded border transition-colors ${
                      active
                        ? 'bg-amber-700 text-white border-amber-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    Between P{p + 1} & P{p + 2}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const FixedActivitiesEditor: React.FC<{
  problem: SolverProblemInput;
  onAdd: (fa: FixedActivity) => void;
  onRemove: (id: string) => void;
}> = ({ problem, onAdd, onRemove }) => {
  const [classId, setClassId] = useState(problem.classes[0]?.id ?? '');
  const [subjectId, setSubjectId] = useState(problem.subjects[0]?.id ?? '');
  const [teacherId, setTeacherId] = useState(problem.teachers[0]?.id ?? '');
  const [roomId, setRoomId] = useState(problem.rooms[0]?.id ?? '');
  const [day, setDay] = useState(0);
  const [startPeriod, setStartPeriod] = useState(0);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    onAdd({
      id: `fix-${Date.now()}`,
      semesterId: problem.semesterId,
      classId,
      batchId: null,
      subjectId,
      teacherId,
      roomId,
      kind: 'LECTURE',
      day,
      startPeriod,
      duration: 1,
    });
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Fixed Academic Activities</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Pre-pinned slots enforced as singleton CSP variables before backtracking begins.
          </p>
        </div>
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
              <th className="py-2.5 px-4">Class</th>
              <th className="py-2.5 px-4">Subject</th>
              <th className="py-2.5 px-4">Teacher</th>
              <th className="py-2.5 px-4">Room</th>
              <th className="py-2.5 px-4">Slot</th>
              <th className="py-2.5 px-4 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-sm">
            {problem.fixedActivities.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-6 text-center text-xs text-slate-500">
                  No fixed activities defined.
                </td>
              </tr>
            ) : (
              problem.fixedActivities.map((fa) => {
                const cls = problem.classes.find((c) => c.id === fa.classId);
                const subj = problem.subjects.find((s) => s.id === fa.subjectId);
                const tch = problem.teachers.find((t) => t.id === fa.teacherId);
                const rm = problem.rooms.find((r) => r.id === fa.roomId);
                return (
                  <tr key={fa.id}>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{cls?.name ?? fa.classId}</td>
                    <td className="py-2.5 px-4 text-slate-700">{subj?.code ?? fa.subjectId}</td>
                    <td className="py-2.5 px-4 text-slate-700">{tch?.name ?? fa.teacherId}</td>
                    <td className="py-2.5 px-4 text-slate-700">{rm?.name ?? fa.roomId}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-xs text-slate-700">
                      {problem.scheduleConfig.dayNames[fa.day]} · P{fa.startPeriod + 1} ({fa.duration}p)
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => onRemove(fa.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-red-700 hover:bg-red-50 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <form
        onSubmit={handleAdd}
        className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-end gap-3"
      >
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
          Class
          <select
            value={classId}
            onChange={(e) => setClassId(e.target.value)}
            className="h-9 px-2.5 border border-slate-300 rounded text-sm bg-white"
          >
            {problem.classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
          Subject
          <select
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value)}
            className="h-9 px-2.5 border border-slate-300 rounded text-sm bg-white"
          >
            {problem.subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} · {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
          Teacher
          <select
            value={teacherId}
            onChange={(e) => setTeacherId(e.target.value)}
            className="h-9 px-2.5 border border-slate-300 rounded text-sm bg-white"
          >
            {problem.teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
          Room
          <select
            value={roomId}
            onChange={(e) => setRoomId(e.target.value)}
            className="h-9 px-2.5 border border-slate-300 rounded text-sm bg-white"
          >
            {problem.rooms
              .filter((r) => r.kind === 'CLASSROOM')
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
          Day
          <select
            value={day}
            onChange={(e) => setDay(Number(e.target.value))}
            className="h-9 px-2.5 border border-slate-300 rounded text-sm bg-white"
          >
            {problem.scheduleConfig.dayNames.map((name, idx) => (
              <option key={idx} value={idx}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
          Period
          <select
            value={startPeriod}
            onChange={(e) => setStartPeriod(Number(e.target.value))}
            className="h-9 px-2.5 border border-slate-300 rounded text-sm bg-white"
          >
            {Array.from({ length: problem.scheduleConfig.periodsPerDay }, (_, idx) => (
              <option key={idx} value={idx}>
                P{idx + 1}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Pin Fixed Lecture
        </button>
      </form>
    </div>
  );
};
