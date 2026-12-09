import React, { useMemo, useRef, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FlaskConical,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  buildProblemFromTeachingLoad,
  get2025SemIIDSTeachingLoadRows,
  getInstitutionalDbRooms,
  type Room,
  type SolverProblemInput,
  type SqlDatabaseBundle,
  type TeachingLoadRow,
} from '../engine/index.ts';

interface TeachingLoadUploaderProps {
  initialRows?: TeachingLoadRow[];
  initialRooms?: Room[];
  initialSemesterName?: string;
  onApplyProblem: (
    problem: SolverProblemInput,
    autoGenerate: boolean,
    rowsSnapshot?: TeachingLoadRow[],
  ) => void;
}

export const TeachingLoadUploader: React.FC<TeachingLoadUploaderProps> = ({
  initialRows,
  initialRooms,
  initialSemesterName,
  onApplyProblem,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rows, setRows] = useState<TeachingLoadRow[]>(
    () => (initialRows && initialRows.length > 0 ? initialRows : get2025SemIIDSTeachingLoadRows()),
  );
  const [rooms, setRooms] = useState<Room[]>(
    () => (initialRooms && initialRooms.length > 0 ? initialRooms : getInstitutionalDbRooms(6, 10)),
  );
  const [semesterName, setSemesterName] = useState(
    initialSemesterName || '2026-27 ODD SEM-I (DS All Years)',
  );
  const [daysPerWeek, setDaysPerWeek] = useState(6);
  const [periodsPerDay, setPeriodsPerDay] = useState(8);
  const [batchesPerClass, setBatchesPerClass] = useState(3);
  const [autoGenerateOnUpload, setAutoGenerateOnUpload] = useState(true);

  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const totalTh = useMemo(() => rows.reduce((s, r) => s + (r.thLoad || 0), 0), [rows]);
  const totalPr = useMemo(() => rows.reduce((s, r) => s + (r.prLoad || 0), 0), [rows]);
  const totalLoad = totalTh + totalPr;

  const classrooms = useMemo(() => rooms.filter((r) => r.kind === 'CLASSROOM'), [rooms]);
  const labs = useMemo(() => rooms.filter((r) => r.kind === 'LAB'), [rooms]);

  const classSummary = useMemo(() => {
    const map = new Map<string, { th: number; pr: number; subjects: Set<string> }>();
    for (const r of rows) {
      const cls = r.className.trim() || 'SY-DS-A';
      const prev = map.get(cls) ?? { th: 0, pr: 0, subjects: new Set<string>() };
      prev.th += r.thLoad || 0;
      prev.pr += r.prLoad || 0;
      prev.subjects.add(r.subjectName.trim());
      map.set(cls, prev);
    }
    return Array.from(map.entries()).map(([className, stats]) => ({
      className,
      th: stats.th,
      pr: stats.pr,
      subjectCount: stats.subjects.size,
    }));
  }, [rows]);

  const facultySummary = useMemo(() => {
    const map = new Map<string, { th: number; pr: number }>();
    for (const r of rows) {
      const name = r.facultyName.trim() || 'Unnamed Faculty';
      const prev = map.get(name) ?? { th: 0, pr: 0 };
      prev.th += r.thLoad || 0;
      prev.pr += r.prLoad || 0;
      map.set(name, prev);
    }
    return Array.from(map.entries()).map(([name, counts]) => ({
      name,
      th: counts.th,
      pr: counts.pr,
      total: counts.th + counts.pr,
    }));
  }, [rows]);

  const ensureSufficientClassrooms = (currentRooms: Room[], targetRows: TeachingLoadRow[]): Room[] => {
    const classSet = new Set(targetRows.map((r) => r.className.trim() || 'SY-DS-A'));
    const existingClassrooms = currentRooms.filter((r) => r.kind === 'CLASSROOM');
    if (existingClassrooms.length >= classSet.size) return currentRooms;

    const updated = [...currentRooms];
    for (let i = existingClassrooms.length; i < classSet.size; i++) {
      const num = 106 + (i - existingClassrooms.length);
      updated.push({
        id: `rm-extra-${num}`,
        name: `Classroom ${num}`,
        departmentId: 'dept-ds',
        kind: 'CLASSROOM',
        capacity: 75,
        unavailableSlots: [],
      });
    }
    return updated;
  };

  const handleFileSelected = async (file: File) => {
    setUploading(true);
    setUploadError(null);
    setUploadNotice(null);

    try {
      const lower = file.name.toLowerCase();
      const isText =
        lower.endsWith('.sql') ||
        lower.endsWith('.csv') ||
        lower.endsWith('.tsv') ||
        lower.endsWith('.json') ||
        file.type.includes('csv') ||
        file.type.includes('json') ||
        file.type.includes('sql') ||
        file.type.startsWith('text/');

      const payload: {
        fileName: string;
        mimeType: string;
        textContent?: string;
        contentBase64?: string;
      } = {
        fileName: file.name,
        mimeType: file.type,
      };

      if (isText) {
        payload.textContent = await file.text();
      } else {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = '';
        const chunkSize = 0x8000;
        for (let i = 0; i < bytes.length; i += chunkSize) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
        }
        payload.contentBase64 = btoa(binary);
      }

      const res = await fetch('/api/teaching-load/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as {
        rows?: TeachingLoadRow[];
        problem?: SolverProblemInput;
        metadata?: SqlDatabaseBundle['metadata'];
        source?: string;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(data.error || `Failed to parse "${file.name}".`);
      }

      if (data.problem && data.rows && data.rows.length > 0) {
        // SQL database bundle (returns both extracted rows and full problem with DB classrooms/labs)
        setRows(data.rows);
        setRooms(data.problem.rooms);
        const semTitle = data.problem.semesters[0]?.name || semesterName;
        setSemesterName(semTitle);
        setUploadNotice(
          `Extracted ${data.rows.length} rows across ${data.problem.classes.length} classes (${data.problem.classes.map((c) => c.name).join(', ')}) with ${data.problem.rooms.filter((r) => r.kind === 'CLASSROOM').length} classrooms & ${data.problem.rooms.filter((r) => r.kind === 'LAB').length} labs from "${file.name}".`,
        );
        if (autoGenerateOnUpload) {
          onApplyProblem(data.problem, true, data.rows);
        }
        return;
      }

      if (data.problem) {
        setRooms(data.problem.rooms);
        onApplyProblem(data.problem, autoGenerateOnUpload);
        setUploadNotice(`Imported full SolverProblemInput JSON from "${file.name}".`);
        return;
      }

      if (data.rows && data.rows.length > 0) {
        const normalizedRows = data.rows.map((r) => ({
          ...r,
          practicalBlockDuration: r.prLoad > 0 ? Math.max(2, r.practicalBlockDuration || 2) : 2,
        }));
        const nextRooms = ensureSufficientClassrooms(rooms, normalizedRows);
        setRows(normalizedRows);
        setRooms(nextRooms);
        setUploadNotice(
          `Extracted ${normalizedRows.length} teaching load rows from "${file.name}" (${data.source ?? 'File'}).`,
        );
        if (autoGenerateOnUpload) {
          const problem = buildProblemFromTeachingLoad(normalizedRows, {
            semesterId: 'sem-uploaded-ds',
            semesterName,
            academicYear: '2026–2027',
            daysPerWeek,
            periodsPerDay,
            defaultBatchesPerClass: batchesPerClass,
            customRooms: nextRooms,
          });
          onApplyProblem(problem, true, normalizedRows);
        }
      } else {
        throw new Error('No teaching load rows found in uploaded file.');
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to parse uploaded file.');
    } finally {
      setUploading(false);
    }
  };

  const handleLoadAllYearsDBPreset = async () => {
    setUploading(true);
    setUploadError(null);
    setUploadNotice(null);
    try {
      const res = await fetch('/api/teaching-load/ds-all-years');
      if (!res.ok) throw new Error(`Failed to load DB dataset (${res.status})`);
      const bundle = (await res.json()) as SqlDatabaseBundle;
      setRows(bundle.rows);
      setRooms(bundle.problem.rooms);
      setSemesterName(bundle.problem.semesters[0]?.name ?? '2026-27 ODD SEM-I (DS All Years)');
      setDaysPerWeek(bundle.problem.scheduleConfig.daysPerWeek);
      setPeriodsPerDay(bundle.problem.scheduleConfig.periodsPerDay);
      setUploadNotice(
        `Loaded SQL Database All-Years DS (${bundle.metadata.classNames.join(', ')}) — ${bundle.problem.rooms.filter((r) => r.kind === 'CLASSROOM').length} classrooms & ${bundle.problem.rooms.filter((r) => r.kind === 'LAB').length} labs, 2-hr practical blocks.`,
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to load DB preset.');
    } finally {
      setUploading(false);
    }
  };

  const handleLoadDSPreset = () => {
    const sem2Rows = get2025SemIIDSTeachingLoadRows();
    const nextRooms = ensureSufficientClassrooms(getInstitutionalDbRooms(5, 10), sem2Rows);
    setRows(sem2Rows);
    setRooms(nextRooms);
    setSemesterName('2025-26 Sem-II (Data Science)');
    setDaysPerWeek(6);
    setPeriodsPerDay(8);
    setBatchesPerClass(3);
    setUploadError(null);
    setUploadNotice('Loaded 2025-26 Sem-II Teaching Load (DS) — 11 faculty, 194 total weekly hours.');
  };

  const updateRow = (id: string, patch: Partial<TeachingLoadRow>) => {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRow = (id: string) => {
    setRows((prev) => prev.filter((r) => r.id !== id));
  };

  const addEmptyRow = () => {
    setRows((prev) => [
      ...prev,
      {
        id: `row-${Date.now()}`,
        facultyName: 'New Faculty',
        subjectName: 'New Subject',
        className: 'TY-DS-B',
        thLoad: 3,
        prLoad: 6,
        practicalBlockDuration: 2,
        requiredLabType: 'COMPUTING',
      },
    ]);
  };

  const addRoom = (kind: 'CLASSROOM' | 'LAB') => {
    const count = rooms.filter((r) => r.kind === kind).length + 1;
    setRooms((prev) => [
      ...prev,
      kind === 'CLASSROOM'
        ? {
            id: `rm-cr-${Date.now()}`,
            name: `Classroom ${106 + count}`,
            departmentId: 'dept-ds',
            kind: 'CLASSROOM',
            capacity: 75,
            unavailableSlots: [],
          }
        : {
            id: `rm-lab-${Date.now()}`,
            name: `DS Computing Lab ${count}`,
            departmentId: 'dept-ds',
            kind: 'LAB',
            capacity: 25,
            labTypes: ['COMPUTING'],
            unavailableSlots: [],
          },
    ]);
  };

  const updateRoom = (id: string, patch: Partial<Room>) => {
    setRooms((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRoom = (id: string) => {
    setRooms((prev) => prev.filter((r) => r.id !== id));
  };

  const buildAndApply = (autoGenerate: boolean) => {
    if (rows.length === 0) {
      setUploadError('Add or upload at least one teaching load row first.');
      return;
    }
    const nextRooms = ensureSufficientClassrooms(rooms, rows);
    if (nextRooms.length !== rooms.length) {
      setRooms(nextRooms);
    }
    const problem = buildProblemFromTeachingLoad(rows, {
      semesterId: 'sem-ds-active',
      semesterName,
      academicYear: '2026–2027',
      daysPerWeek,
      periodsPerDay,
      defaultBatchesPerClass: batchesPerClass,
      customRooms: nextRooms,
    });
    onApplyProblem(problem, autoGenerate, rows);
  };

  return (
    <div className="space-y-4">
      {/* Upload Card */}
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Upload Faculty Teaching Load or SQL Database
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Upload a Teaching Load PDF, SQL dump (.sql), CSV/TSV, JSON, or scanned sheet. Extracted years (FY, SY A &amp; B, TY A &amp; B, B.Tech), 2-hour practical blocks, classrooms, and labs are automatically wired into the CSP solver.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleLoadAllYearsDBPreset()}
              disabled={uploading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Load DB All-Years DS (FY / SY A&amp;B / TY A&amp;B / BTech)
            </button>
            <button
              type="button"
              onClick={handleLoadDSPreset}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md transition-colors whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Load 2025-26 Sem-II (DS)
            </button>
            <a
              href="/api/teaching-load/template.csv"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              CSV Template
            </a>
          </div>
        </div>

        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const file = e.dataTransfer.files?.[0];
            if (file) void handleFileSelected(file);
          }}
          className="border border-dashed border-slate-300 rounded-lg p-6 text-center bg-slate-50/70 hover:bg-slate-50 transition-colors"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.sql,.csv,.tsv,.json,.png,.jpg,.jpeg"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFileSelected(file);
              e.target.value = '';
            }}
          />
          <Upload className="w-6 h-6 text-slate-500 mx-auto mb-2" />
          <div className="text-sm font-medium text-slate-900">
            {uploading
              ? 'Extracting teaching load, classrooms & labs...'
              : 'Drop your Teaching Load PDF, SQL (.sql), CSV, or JSON here'}
          </div>
          <div className="text-xs text-slate-500 mt-1 mb-4">
            Supports PDF, SQL database dumps (.sql), CSV/TSV, JSON, and PNG/JPG sheets
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              {uploading ? 'Extracting...' : 'Choose File & Extract'}
            </button>
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={autoGenerateOnUpload}
                onChange={(e) => setAutoGenerateOnUpload(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              Auto-generate timetable immediately on upload
            </label>
          </div>
        </div>

        {uploadNotice && (
          <div className="mt-4 flex items-center gap-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{uploadNotice}</span>
          </div>
        )}
        {uploadError && (
          <div className="mt-4 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-2">
            {uploadError}
          </div>
        )}
      </div>

      {/* Extracted Year / Class Summary */}
      <div className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Schedule Structure &amp; Year-Wise Coverage ({classSummary.length} classes)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              All practical blocks are enforced as continuous 2-hour sessions without crossing breaks.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => buildAndApply(false)}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
            >
              Apply to Workspace
            </button>
            <button
              type="button"
              onClick={() => buildAndApply(true)}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap"
            >
              Apply &amp; Generate Timetable
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
          <label className="col-span-2 flex flex-col gap-1 text-xs font-medium text-slate-700">
            Semester Label
            <input
              type="text"
              value={semesterName}
              onChange={(e) => setSemesterName(e.target.value)}
              className="h-9 px-2.5 border border-slate-300 rounded text-sm text-slate-900"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
            Days / Week
            <select
              value={daysPerWeek}
              onChange={(e) => setDaysPerWeek(Number(e.target.value))}
              className="h-9 px-2.5 border border-slate-300 rounded text-sm font-mono tabular-nums bg-white"
            >
              <option value={5}>5 (Mon–Fri)</option>
              <option value={6}>6 (Mon–Sat)</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs font-medium text-slate-700">
            Periods / Day
            <select
              value={periodsPerDay}
              onChange={(e) => setPeriodsPerDay(Number(e.target.value))}
              className="h-9 px-2.5 border border-slate-300 rounded text-sm font-mono tabular-nums bg-white"
            >
              <option value={7}>7 (6 + Recess)</option>
              <option value={8}>8 (7 + Recess)</option>
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {classSummary.map((c) => (
            <div
              key={c.className}
              className="border border-slate-200 rounded-md px-3 py-2 bg-slate-50/60"
            >
              <div className="text-xs font-semibold text-slate-900 font-mono">{c.className}</div>
              <div className="text-[11px] text-slate-600 font-mono tabular-nums mt-0.5">
                TH {c.th}h · PR {c.pr}h · {c.subjectCount} subj
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Classrooms & Laboratories Inventory */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-slate-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Classrooms ({classrooms.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={() => addRoom('CLASSROOM')}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Classroom
            </button>
          </div>
          <div className="max-h-60 overflow-y-auto divide-y divide-slate-200">
            {classrooms.map((rm) => (
              <div key={rm.id} className="px-4 py-2 flex items-center justify-between gap-2 text-xs">
                <input
                  type="text"
                  value={rm.name}
                  onChange={(e) => updateRoom(rm.id, { name: e.target.value })}
                  className="flex-1 px-2 py-1 border border-transparent hover:border-slate-300 focus:border-blue-500 rounded font-medium text-slate-900"
                />
                <label className="flex items-center gap-1.5 text-slate-500 font-mono tabular-nums shrink-0">
                  Cap
                  <input
                    type="number"
                    min={10}
                    max={300}
                    value={rm.capacity}
                    onChange={(e) =>
                      updateRoom(rm.id, { capacity: Math.max(10, Number(e.target.value) || 70) })
                    }
                    className="w-16 px-1.5 py-1 text-right border border-slate-200 rounded text-slate-800"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => removeRoom(rm.id)}
                  disabled={classrooms.length <= 1}
                  aria-label={`Remove ${rm.name}`}
                  className="p-1 text-slate-400 hover:text-red-600 disabled:opacity-30"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-blue-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Laboratories ({labs.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={() => addRoom('LAB')}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Lab
            </button>
          </div>
          <div className="max-h-60 overflow-y-auto divide-y divide-slate-200">
            {labs.map((rm) => (
              <div key={rm.id} className="px-4 py-2 flex items-center justify-between gap-2 text-xs">
                <input
                  type="text"
                  value={rm.name}
                  onChange={(e) => updateRoom(rm.id, { name: e.target.value })}
                  className="flex-1 px-2 py-1 border border-transparent hover:border-slate-300 focus:border-blue-500 rounded font-medium text-slate-900"
                />
                <label className="flex items-center gap-1.5 text-slate-500 font-mono tabular-nums shrink-0">
                  Cap
                  <input
                    type="number"
                    min={10}
                    max={100}
                    value={rm.capacity}
                    onChange={(e) =>
                      updateRoom(rm.id, { capacity: Math.max(10, Number(e.target.value) || 25) })
                    }
                    className="w-16 px-1.5 py-1 text-right border border-slate-200 rounded text-slate-800"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => removeRoom(rm.id)}
                  disabled={labs.length <= 1}
                  aria-label={`Remove ${rm.name}`}
                  className="p-1 text-slate-400 hover:text-red-600 disabled:opacity-30"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Faculty Summary & Editable Rows */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Teaching Load Entries ({rows.length})
              </h3>
              <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                TH: {totalTh} hrs · PR: {totalPr} hrs · Total Load: {totalLoad} hrs
              </p>
            </div>
            <button
              type="button"
              onClick={addEmptyRow}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Row
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-2 px-3">Faculty</th>
                  <th className="py-2 px-3">Subject</th>
                  <th className="py-2 px-3">Class</th>
                  <th className="py-2 px-3 text-right w-14">TH</th>
                  <th className="py-2 px-3 text-right w-14">PR</th>
                  <th className="py-2 px-3 text-right w-14">Blk</th>
                  <th className="py-2 px-3 text-right w-14">Total</th>
                  <th className="py-2 px-3 w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="py-1.5 px-2">
                      <input
                        type="text"
                        value={r.facultyName}
                        onChange={(e) => updateRow(r.id, { facultyName: e.target.value })}
                        className="w-full px-2 py-1 border border-transparent hover:border-slate-300 focus:border-blue-500 rounded bg-transparent text-slate-900"
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="text"
                        value={r.subjectName}
                        onChange={(e) => updateRow(r.id, { subjectName: e.target.value })}
                        className="w-full px-2 py-1 border border-transparent hover:border-slate-300 focus:border-blue-500 rounded bg-transparent text-slate-800"
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="text"
                        value={r.className}
                        onChange={(e) => updateRow(r.id, { className: e.target.value })}
                        className="w-24 px-2 py-1 border border-transparent hover:border-slate-300 focus:border-blue-500 rounded bg-transparent font-mono text-slate-700"
                      />
                    </td>
                    <td className="py-1.5 px-2 text-right">
                      <input
                        type="number"
                        min={0}
                        max={20}
                        value={r.thLoad}
                        onChange={(e) =>
                          updateRow(r.id, { thLoad: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="w-12 px-1.5 py-1 text-right font-mono tabular-nums border border-slate-200 rounded"
                      />
                    </td>
                    <td className="py-1.5 px-2 text-right">
                      <input
                        type="number"
                        min={0}
                        max={24}
                        value={r.prLoad}
                        onChange={(e) =>
                          updateRow(r.id, { prLoad: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="w-12 px-1.5 py-1 text-right font-mono tabular-nums border border-slate-200 rounded"
                      />
                    </td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums text-slate-600">
                      {r.prLoad > 0 ? `${r.practicalBlockDuration}h` : '—'}
                    </td>
                    <td className="py-1.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {r.thLoad + r.prLoad}
                    </td>
                    <td className="py-1.5 px-2 text-right">
                      <button
                        type="button"
                        onClick={() => removeRow(r.id)}
                        aria-label="Remove row"
                        className="p-1 text-slate-400 hover:text-red-600 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Faculty Load Totals */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">
              Faculty Load Summary ({facultySummary.length})
            </h3>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                <th className="py-2 px-3">Faculty</th>
                <th className="py-2 px-3 text-right">TH</th>
                <th className="py-2 px-3 text-right">PR</th>
                <th className="py-2 px-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {facultySummary.map((f) => (
                <tr key={f.name}>
                  <td className="py-2 px-3 text-slate-800 truncate max-w-[160px]">{f.name}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">{f.th}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">{f.pr}</td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {f.total}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-slate-300 bg-slate-50 font-semibold">
                <td className="py-2 px-3 text-slate-900">Grand Total</td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900">{totalTh}</td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900">{totalPr}</td>
                <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900">{totalLoad}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
};
