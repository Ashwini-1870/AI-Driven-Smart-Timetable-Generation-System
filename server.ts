import { GoogleGenAI, Type } from '@google/genai';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildProblemContext,
  buildProblemFromTeachingLoad,
  get2025SemIIDSTeachingLoadRows,
  getSampleTeachingLoadCsvTemplate,
  isSqlDatabaseDump,
  parseSqlDatabaseDump,
  parseTeachingLoadCsv,
  runPreGenerationFeasibilityCheck,
  solveTimetable,
  solveTimetableAsync,
  type SolverOptions,
  type SolverProblemInput,
  type SolverProgress,
  type SolverResult,
  type TeachingLoadRow,
} from './src/engine/index.ts';
import { createInstitutionalSampleProblem } from './src/engine/sampleDataset.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface SolverJob {
  id: string;
  status: 'RUNNING' | SolverResult['status'];
  progress: SolverProgress;
  result?: SolverResult;
  controller: AbortController;
  createdAt: number;
}

const jobs = new Map<string, SolverJob>();
let jobSeq = 1;

function pruneOldJobs(): void {
  if (jobs.size <= 50) return;
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, job] of jobs) {
    if (job.status !== 'RUNNING' && job.createdAt < cutoff) {
      jobs.delete(id);
    }
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/problem/sample', (_req, res) => {
    res.json(createInstitutionalSampleProblem());
  });

  app.get('/api/teaching-load/ds-2025-sem2', (_req, res) => {
    const rows = get2025SemIIDSTeachingLoadRows();
    const problem = buildProblemFromTeachingLoad(rows, {
      semesterId: 'sem-2025-26-ii',
      semesterName: '2025-26 Sem-II (Data Science)',
      academicYear: '2025–2026',
    });
    res.json({ rows, problem });
  });

  app.get('/api/teaching-load/ds-all-years', (_req, res) => {
    try {
      const sqlPath = path.resolve(__dirname, 'public/assets/aistudio/timetable_test_db_1727ed36.sql');
      if (!fs.existsSync(sqlPath)) {
        res.status(404).json({ error: 'Institutional SQL database file not found.' });
        return;
      }
      const sqlText = fs.readFileSync(sqlPath, 'utf8');
      const bundle = parseSqlDatabaseDump(sqlText, {
        includeFirstYearDS: true,
        includeExtraClassroomIfNeeded: true,
      });
      res.json(bundle);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load all-years DS database.',
      });
    }
  });

  app.get('/api/teaching-load/template.csv', (_req, res) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="teaching_load_template.csv"');
    res.send(getSampleTeachingLoadCsvTemplate());
  });

  app.post('/api/teaching-load/parse', async (req, res) => {
    try {
      const { fileName, mimeType, textContent, contentBase64 } = (req.body ?? {}) as {
        fileName?: string;
        mimeType?: string;
        textContent?: string;
        contentBase64?: string;
      };

      const lowerName = (fileName ?? '').toLowerCase();
      const lowerMime = (mimeType ?? '').toLowerCase();

      if (
        lowerName.endsWith('.sql') ||
        lowerMime.includes('sql') ||
        (textContent && isSqlDatabaseDump(textContent))
      ) {
        if (!textContent) {
          res.status(400).json({ error: 'Uploaded SQL database file is empty.' });
          return;
        }
        const bundle = parseSqlDatabaseDump(textContent, {
          includeFirstYearDS: true,
          includeExtraClassroomIfNeeded: true,
        });
        res.json({
          rows: bundle.rows,
          problem: bundle.problem,
          metadata: bundle.metadata,
          source: 'SQL_DATABASE',
        });
        return;
      }

      if (lowerName.endsWith('.json') || lowerMime.includes('json')) {
        if (!textContent) {
          res.status(400).json({ error: 'Uploaded JSON file is empty.' });
          return;
        }
        const parsed = JSON.parse(textContent) as unknown;
        if (Array.isArray(parsed)) {
          res.json({ rows: parsed as TeachingLoadRow[], source: 'JSON' });
          return;
        }
        if (parsed && typeof parsed === 'object' && 'classes' in parsed && 'teachers' in parsed) {
          res.json({ problem: parsed as SolverProblemInput, source: 'PROBLEM_JSON' });
          return;
        }
        res.status(400).json({ error: 'JSON must be an array of teaching load rows or a SolverProblemInput object.' });
        return;
      }

      if (
        lowerName.endsWith('.csv') ||
        lowerName.endsWith('.tsv') ||
        lowerMime.includes('csv') ||
        lowerMime.includes('tab-separated')
      ) {
        if (!textContent) {
          res.status(400).json({ error: 'Uploaded CSV/TSV file is empty.' });
          return;
        }
        const rows = parseTeachingLoadCsv(textContent);
        res.json({ rows, source: 'CSV' });
        return;
      }

      if (
        lowerName.endsWith('.pdf') ||
        lowerMime.includes('pdf') ||
        lowerMime.startsWith('image/')
      ) {
        if (!contentBase64) {
          res.status(400).json({ error: 'Missing file payload for PDF/image extraction.' });
          return;
        }
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
          res.status(400).json({
            error:
              'GEMINI_API_KEY is not configured for PDF/image parsing. Upload a SQL (.sql), CSV/TSV, or JSON teaching load, or load the DB All-Years DS preset.',
          });
          return;
        }

        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const docMime = lowerMime || (lowerName.endsWith('.pdf') ? 'application/pdf' : 'image/png');
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: docMime,
                  data: contentBase64,
                },
              },
              {
                text:
                  'Extract every faculty-subject teaching load row from this academic teaching load sheet. ' +
                  'If a row spans combined divisions like "SY A & B", "TY A & B", or "A & B", split it into separate rows (e.g. "SY-DS-A" and "SY-DS-B", or "TY-DS-A" and "TY-DS-B") with equal TH/PR split so total hours are preserved. ' +
                  'Use standardized class names such as FY-DS, SY-DS-A, SY-DS-B, TY-DS-A, TY-DS-B, TY-DS, BTech-DS, or SY-AIDS based on the subject label. ' +
                  'Always set practicalBlockDuration to 2 (practicals are 2 continuous hours), and set requiredLabType to "COMPUTING" whenever prLoad > 0.',
              },
            ],
          },
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  srNo: { type: Type.INTEGER },
                  facultyName: { type: Type.STRING },
                  subjectName: { type: Type.STRING },
                  className: { type: Type.STRING },
                  thLoad: { type: Type.INTEGER },
                  prLoad: { type: Type.INTEGER },
                  practicalBlockDuration: { type: Type.INTEGER },
                  requiredLabType: { type: Type.STRING },
                },
                required: ['facultyName', 'subjectName', 'className', 'thLoad', 'prLoad'],
              },
            },
          },
        });

        const rawJson = (response.text ?? '[]').trim();
        const extracted = JSON.parse(rawJson) as Array<Omit<TeachingLoadRow, 'id'>>;
        const rows: TeachingLoadRow[] = extracted
          .filter((r) => (r.thLoad ?? 0) > 0 || (r.prLoad ?? 0) > 0)
          .map((r, idx) => ({
            id: `pdf-${idx + 1}`,
            srNo: r.srNo,
            facultyName: r.facultyName.trim(),
            subjectName: r.subjectName.trim(),
            className: r.className.trim() || 'SY-DS-A',
            thLoad: Math.max(0, Math.floor(r.thLoad || 0)),
            prLoad: Math.max(0, Math.floor(r.prLoad || 0)),
            practicalBlockDuration: Math.max(2, Math.floor(r.practicalBlockDuration || 2)),
            requiredLabType: r.prLoad > 0 ? r.requiredLabType || 'COMPUTING' : undefined,
          }));

        if (rows.length === 0) {
          res.status(422).json({ error: 'No teaching load rows could be extracted from the uploaded file.' });
          return;
        }
        res.json({ rows, source: 'PDF_EXTRACTION' });
        return;
      }

      res.status(400).json({
        error: 'Unsupported file format. Please upload a SQL (.sql), PDF, image, CSV, TSV, or JSON teaching load file.',
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to parse uploaded teaching load.',
      });
    }
  });

  app.post('/api/timetable/feasibility', (req, res) => {
    try {
      const { problem, options } = (req.body ?? {}) as {
        problem?: SolverProblemInput;
        options?: SolverOptions;
      };
      if (!problem) {
        res.status(400).json({
          validInput: false,
          feasible: false,
          diagnostics: [{ code: 'MISSING_BODY', severity: 'ERROR', message: 'Missing problem payload.' }],
          summary: { totalVariables: 0, fixedVariables: 0, totalRequiredPeriods: 0, selectedClassCount: 0 },
        });
        return;
      }
      const built = buildProblemContext(problem, options);
      const result = runPreGenerationFeasibilityCheck(built.validInput, built.diagnostics, built.context);
      res.json(result);
    } catch (err) {
      res.status(500).json({
        validInput: false,
        feasible: false,
        diagnostics: [
          {
            code: 'FEASIBILITY_CHECK_ERROR',
            severity: 'ERROR',
            message: err instanceof Error ? err.message : 'Unexpected feasibility check error.',
          },
        ],
        summary: { totalVariables: 0, fixedVariables: 0, totalRequiredPeriods: 0, selectedClassCount: 0 },
      });
    }
  });

  app.post('/api/timetable/solve', (req, res) => {
    try {
      const { problem, options } = (req.body ?? {}) as {
        problem?: SolverProblemInput;
        options?: SolverOptions;
      };
      if (!problem) {
        res.status(400).json({
          status: 'INVALID_INPUT',
          assignments: [],
          diagnostics: [{ code: 'MISSING_BODY', severity: 'ERROR', message: 'Missing problem payload.' }],
          stats: {
            nodesExplored: 0,
            backtracks: 0,
            forwardPrunings: 0,
            undoOperations: 0,
            cacheHits: 0,
            cacheWrites: 0,
            elapsedMs: 0,
            variableCount: 0,
            assignedCount: 0,
            averageInitialDomainSize: 0,
          },
        });
        return;
      }
      const result = solveTimetable(problem, options);
      res.json(result);
    } catch (err) {
      res.status(500).json({
        status: 'ERROR',
        assignments: [],
        diagnostics: [
          {
            code: 'SOLVE_ENDPOINT_ERROR',
            severity: 'ERROR',
            message: err instanceof Error ? err.message : 'Unexpected server error.',
          },
        ],
        stats: {
          nodesExplored: 0,
          backtracks: 0,
          forwardPrunings: 0,
          undoOperations: 0,
          cacheHits: 0,
          cacheWrites: 0,
          elapsedMs: 0,
          variableCount: 0,
          assignedCount: 0,
          averageInitialDomainSize: 0,
        },
      });
    }
  });

  app.post('/api/timetable/jobs', (req, res) => {
    pruneOldJobs();
    const { problem, options } = (req.body ?? {}) as {
      problem?: SolverProblemInput;
      options?: Omit<SolverOptions, 'signal' | 'onProgress'>;
    };
    if (!problem) {
      res.status(400).json({ error: 'Missing problem payload.' });
      return;
    }

    const jobId = `job-${Date.now()}-${jobSeq++}`;
    const controller = new AbortController();
    const job: SolverJob = {
      id: jobId,
      status: 'RUNNING',
      progress: {
        nodesExplored: 0,
        backtracks: 0,
        assignedCount: 0,
        totalVariables: 0,
        cacheHits: 0,
        elapsedMs: 0,
      },
      controller,
      createdAt: Date.now(),
    };
    jobs.set(jobId, job);

    solveTimetableAsync(problem, {
      ...options,
      signal: controller.signal,
      progressIntervalMs: 100,
      onProgress: (progress) => {
        job.progress = progress;
      },
    })
      .then((result) => {
        job.status = result.status;
        job.result = result;
        job.progress = {
          nodesExplored: result.stats.nodesExplored,
          backtracks: result.stats.backtracks,
          assignedCount: result.stats.assignedCount,
          totalVariables: result.stats.variableCount,
          cacheHits: result.stats.cacheHits,
          elapsedMs: result.stats.elapsedMs,
        };
      })
      .catch((err) => {
        job.status = 'ERROR';
        job.result = {
          status: 'ERROR',
          assignments: [],
          diagnostics: [
            {
              code: 'ASYNC_JOB_ERROR',
              severity: 'ERROR',
              message: err instanceof Error ? err.message : 'Unexpected async solver failure.',
            },
          ],
          stats: {
            nodesExplored: job.progress.nodesExplored,
            backtracks: job.progress.backtracks,
            forwardPrunings: 0,
            undoOperations: 0,
            cacheHits: job.progress.cacheHits,
            cacheWrites: 0,
            elapsedMs: job.progress.elapsedMs,
            variableCount: job.progress.totalVariables,
            assignedCount: job.progress.assignedCount,
            averageInitialDomainSize: 0,
          },
        };
      });

    res.status(202).json({ jobId });
  });

  app.get('/api/timetable/jobs/:jobId', (req, res) => {
    const job = jobs.get(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Solver job not found.' });
      return;
    }
    res.json({
      jobId: job.id,
      status: job.status,
      progress: job.progress,
      result: job.result ?? null,
    });
  });

  app.post('/api/timetable/jobs/:jobId/cancel', (req, res) => {
    const job = jobs.get(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Solver job not found.' });
      return;
    }
    job.controller.abort();
    res.json({ jobId: job.id, cancelling: true });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Timetable CSP server listening on http://localhost:${port}`);
  });
}

startServer();
