import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { db, initDatabase, seedSampleDemoData, UPLOADS_DIR } from './server/db.ts';
import {
  buildQuestionTemplateWorkbook,
  buildResultsExcelWorkbook,
  buildTeachersExcelWorkbook,
  parseQuestionsFromDocx,
  parseQuestionsFromSpreadsheet,
  parseStudentsFromSpreadsheet,
  parseTeachersFromSpreadsheet,
} from './server/importer.ts';
import { buildItemAnalysis, gradeSessionAnswers, type DbQuestionRow, type DbSessionRow } from './server/scoring.ts';
import {
  deterministicShuffle,
  formatWibReadable,
  generateRandomToken,
  getNowWibDateTimeLocal,
  hashPin,
  isSafeMediaUrl,
  parseWibToEpochMs,
  signAuthToken,
  verifyAuthToken,
  verifyPin,
  type PanelTokenPayload,
  type StudentTokenPayload,
} from './server/security.ts';
import type {
  ExamSessionRecord,
  QuestionAnswerKey,
  QuestionOptionsPayload,
  QuestionType,
  StudentAnswerValue,
  StudentQuestionView,
} from './src/types/cbt.ts';

initDatabase();

const app = express();
app.use(express.json({ limit: '5mb' }));

// File upload configuration (strict MIME allowlist + memory buffer for doc parsing)
const uploadMemory = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15MB
});

const ALLOWED_MEDIA_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/mp4',
  'audio/aac',
]);

// Real-time SSE connections for proctoring
const studentSseClients = new Map<string, Set<Response>>();
const adminSseClients = new Set<Response>();

function pushStudentEvent(sessionId: string, event: string, data: unknown) {
  const clients = studentSseClients.get(sessionId);
  if (!clients) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) {
    try {
      res.write(payload);
    } catch {
      clients.delete(res);
    }
  }
}

function broadcastAdminUpdate(reason: string, packageId?: string) {
  const payload = `event: monitor_update\ndata: ${JSON.stringify({ reason, packageId, ts: Date.now() })}\n\n`;
  for (const res of adminSseClients) {
    try {
      res.write(payload);
    } catch {
      adminSseClients.delete(res);
    }
  }
}

// Express Auth Request augmentation
interface AuthedRequest extends Request {
  panelAuth?: PanelTokenPayload;
  studentAuth?: StudentTokenPayload;
}

function extractBearer(req: Request): string | null {
  const h = req.headers.authorization;
  if (h && h.startsWith('Bearer ')) return h.slice(7).trim();
  const qToken = typeof req.query.token === 'string' ? req.query.token : null;
  return qToken;
}

function requirePanelAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const raw = extractBearer(req);
  const parsed = raw ? verifyAuthToken(raw) : null;
  if (!parsed || (parsed.role !== 'ADMIN' && parsed.role !== 'TEACHER')) {
    res.status(401).json({ error: 'Sesi autentikasi panel tidak valid atau telah berakhir.' });
    return;
  }
  req.panelAuth = parsed;
  next();
}

function requireAdminAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  requirePanelAuth(req, res, () => {
    if (req.panelAuth?.role !== 'ADMIN') {
      res.status(403).json({ error: 'Akses ditolak. Hanya Admin Sekolah yang diizinkan.' });
      return;
    }
    next();
  });
}

function requireStudentAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const raw = extractBearer(req);
  const parsed = raw ? verifyAuthToken(raw) : null;
  if (!parsed || parsed.role !== 'STUDENT') {
    res.status(401).json({ error: 'Sesi ujian peserta tidak valid.' });
    return;
  }
  req.studentAuth = parsed;
  next();
}

function formatParticipantNumber(
  template: string,
  student: {
    seat_order: number;
    class_name: string;
    grade_level: string;
    major: string;
    nisn: string;
    room: string;
  }
): string {
  const noStr = String(student.seat_order || 1);
  const no4 = noStr.padStart(4, '0');
  const cleanClass = (student.class_name || '').replace(/\s+/g, '');
  const cleanMajor = (student.major || '').replace(/\s+/g, '');
  const cleanRoom = (student.room || '').replace(/\s+/g, '');
  return (template || '{KELAS}-{JURUSAN}-{NO4}')
    .replace(/\{NO4\}/g, no4)
    .replace(/\{NO\}/g, noStr)
    .replace(/\{KELAS\}/g, cleanClass || student.grade_level)
    .replace(/\{TINGKAT\}/g, student.grade_level)
    .replace(/\{JURUSAN\}/g, cleanMajor)
    .replace(/\{NISN\}/g, student.nisn)
    .replace(/\{RUANG\}/g, cleanRoom);
}

// Safe static serving of uploaded media with path confinement check
app.get('/api/uploads/:filename', (req, res) => {
  const filename = path.basename(req.params.filename || '');
  if (!filename || !/^[a-zA-Z0-9_.-]+$/.test(filename)) {
    res.status(400).json({ error: 'Nama file tidak valid.' });
    return;
  }
  const resolved = path.resolve(UPLOADS_DIR, filename);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    res.status(403).json({ error: 'Akses file ditolak.' });
    return;
  }
  if (!fs.existsSync(resolved)) {
    res.status(404).json({ error: 'Berkas tidak ditemukan.' });
    return;
  }
  res.sendFile(resolved);
});

// ================= PUBLIC / SCHOOL INFO & STUDENT LOGIN =================

app.get('/api/public/school', (_req, res) => {
  const row = db.prepare('SELECT * FROM school_settings WHERE id = 1').get() as Record<string, unknown>;
  const envPinConfigured = Boolean(process.env.ADMIN_PIN && process.env.ADMIN_PIN.trim().length > 0);
  res.json({
    school_name: row.school_name,
    header_subtitle: row.header_subtitle,
    portal_title: row.portal_title,
    logo_url: row.logo_url,
    participant_no_template: row.participant_no_template,
    default_token: row.default_token,
    default_duration: row.default_duration,
    show_score_to_student: Boolean(row.show_score_to_student),
    admin_pin_configured: Boolean(row.admin_pin_hash) || envPinConfigured,
    admin_env_override: envPinConfigured,
    server_wib_now: getNowWibDateTimeLocal(),
  });
});

// Lookup student by NISN (auto-populates Name, Class, Major on student login screen)
app.get('/api/student/lookup', (req, res) => {
  const nisn = String(req.query.nisn || '').trim();
  if (!nisn) {
    res.status(400).json({ error: 'NISN wajib diisi.' });
    return;
  }
  const student = db
    .prepare(
      'SELECT id, nisn, full_name, grade_level, major, class_name, room, session_shift, status, seat_order FROM students WHERE nisn = ?'
    )
    .get(nisn) as Record<string, unknown> | undefined;

  if (!student) {
    res.status(404).json({ error: 'NISN tidak terdaftar dalam basis data peserta.' });
    return;
  }

  const settings = db
    .prepare('SELECT participant_no_template FROM school_settings WHERE id = 1')
    .get() as { participant_no_template: string };

  res.json({
    student,
    participant_number: formatParticipantNumber(settings.participant_no_template, {
      seat_order: Number(student.seat_order),
      class_name: String(student.class_name),
      grade_level: String(student.grade_level),
      major: String(student.major),
      nisn: String(student.nisn),
      room: String(student.room),
    }),
  });
});

// Student Login & Session Start / Instant Recovery
app.post('/api/student/login', (req, res) => {
  const nisn = String(req.body?.nisn || '').trim();
  const tokenInput = String(req.body?.token || '').trim().toUpperCase();

  if (!nisn || !tokenInput) {
    res.status(400).json({ error: 'NISN dan Token Ujian wajib diisi.' });
    return;
  }

  const student = db.prepare('SELECT * FROM students WHERE nisn = ?').get(nisn) as
    | {
        id: string;
        nisn: string;
        full_name: string;
        grade_level: string;
        major: string;
        class_name: string;
        room: string;
        session_shift: string;
        status: string;
        seat_order: number;
        created_at: string;
      }
    | undefined;

  if (!student) {
    res.status(404).json({ error: 'NISN tidak ditemukan. Periksa kembali nomor NISN Anda.' });
    return;
  }

  if (student.status !== 'AKTIF') {
    res.status(403).json({
      error: 'Akses ujian Anda berstatus NONAKTIF / diblokir oleh Admin Sekolah. Hubungi proktor ruang.',
    });
    return;
  }

  // Find active exam package matching token
  const packages = db
    .prepare('SELECT * FROM exam_packages WHERE UPPER(token) = ? AND is_active = 1')
    .all(tokenInput) as Array<{
    id: string;
    code: string;
    title: string;
    subject: string;
    target_grade: string;
    target_major: string;
    token: string;
    duration_minutes: number;
    start_time: string;
    end_time: string;
    randomize_questions: number;
    randomize_options: number;
  }>;

  if (packages.length === 0) {
    res.status(401).json({ error: 'Token Ujian tidak valid atau paket ujian belum diaktifkan.' });
    return;
  }

  // Filter package by student's grade & major
  const matchedPkg = packages.find((pkg) => {
    const gradeOk =
      pkg.target_grade === 'SEMUA' ||
      pkg.target_grade.split(',').map((s) => s.trim().toUpperCase()).includes(student.grade_level.toUpperCase());
    const majorOk =
      pkg.target_major === 'SEMUA' ||
      pkg.target_major.split(',').map((s) => s.trim().toUpperCase()).includes(student.major.toUpperCase());
    return gradeOk && majorOk;
  });

  if (!matchedPkg) {
    res.status(403).json({
      error: `Token ini ditujukan untuk jenjang/jurusan lain (Anda tercatat di ${student.class_name}).`,
    });
    return;
  }

  // Check WIB schedule range
  const nowMs = Date.now();
  const startMs = parseWibToEpochMs(matchedPkg.start_time);
  const endMs = parseWibToEpochMs(matchedPkg.end_time);

  // Check if student already has an existing session for this package
  const existingSession = db
    .prepare('SELECT * FROM exam_sessions WHERE package_id = ? AND student_id = ?')
    .get(matchedPkg.id, student.id) as
    | {
        id: string;
        question_order_json: string;
        option_order_json: string;
        answers_json: string;
        doubtful_json: string;
        audio_plays_json: string;
        violations: number;
        warning_message: string | null;
        warning_seq: number;
        status: string;
        remaining_seconds: number;
        started_at: string;
        last_sync_at: string;
        score: number | null;
        correct_count: number | null;
        total_questions: number | null;
      }
    | undefined;

  if (existingSession && existingSession.status !== 'IN_PROGRESS') {
    res.status(403).json({
      error:
        existingSession.status === 'DISQUALIFIED'
          ? 'Sesi ujian Anda telah dihentikan otomatis karena pelanggaran tata tertib (3/3).'
          : 'Anda sudah menyelesaikan paket ujian ini. Pengumpulan ganda tidak diperbolehkan.',
    });
    return;
  }

  if (!Number.isNaN(startMs) && nowMs < startMs) {
    res.status(403).json({
      error: `Jadwal ujian belum dimulai. Mulai: ${formatWibReadable(matchedPkg.start_time)}.`,
    });
    return;
  }
  if (!Number.isNaN(endMs) && nowMs > endMs && !existingSession) {
    res.status(403).json({
      error: `Jadwal ujian telah berakhir pada ${formatWibReadable(matchedPkg.end_time)}.`,
    });
    return;
  }

  const allQuestions = db
    .prepare('SELECT * FROM questions WHERE package_id = ? ORDER BY order_index ASC, created_at ASC')
    .all(matchedPkg.id) as Array<DbQuestionRow & { image_url: string | null; audio_url: string | null; audio_max_plays: number }>;

  if (allQuestions.length === 0) {
    res.status(400).json({ error: 'Paket ujian ini belum memiliki soal. Hubungi proktor atau guru.' });
    return;
  }

  let sessionId: string;
  let questionOrder: string[];
  let optionOrderMap: Record<string, string[]>;
  let answers: Record<string, StudentAnswerValue> = {};
  let doubtful: Record<string, boolean> = {};
  let audioPlays: Record<string, number> = {};
  let violations = 0;
  let warningMessage: string | null = null;
  let warningSeq = 0;
  let remainingSeconds = matchedPkg.duration_minutes * 60;

  if (existingSession) {
    // Instant Session Recovery!
    sessionId = existingSession.id;
    questionOrder = JSON.parse(existingSession.question_order_json);
    optionOrderMap = JSON.parse(existingSession.option_order_json);
    answers = JSON.parse(existingSession.answers_json || '{}');
    doubtful = JSON.parse(existingSession.doubtful_json || '{}');
    audioPlays = JSON.parse(existingSession.audio_plays_json || '{}');
    violations = existingSession.violations;
    warningMessage = existingSession.warning_message;
    warningSeq = existingSession.warning_seq;

    // Also clamp against schedule end time if needed
    remainingSeconds = Math.max(1, existingSession.remaining_seconds);
    if (!Number.isNaN(endMs)) {
      const secsUntilEnd = Math.max(0, Math.floor((endMs - nowMs) / 1000));
      if (secsUntilEnd > 0) {
        remainingSeconds = Math.min(remainingSeconds, secsUntilEnd);
      }
    }
  } else {
    sessionId = crypto.randomUUID();
    const seedBase = `${student.nisn}:${matchedPkg.id}`;

    const orderedQs = matchedPkg.randomize_questions
      ? deterministicShuffle(allQuestions, `${seedBase}:questions`)
      : allQuestions;
    questionOrder = orderedQs.map((q) => q.id);

    optionOrderMap = {};
    for (const q of allQuestions) {
      const opts = JSON.parse(q.options_json) as QuestionOptionsPayload;
      if (q.question_type === 'PG_BIASA' || q.question_type === 'PG_KOMPLEKS') {
        const items = (opts as { items: Array<{ key: string; text: string }> }).items || [];
        const keys = items.map((i) => i.key);
        optionOrderMap[q.id] = matchedPkg.randomize_options
          ? deterministicShuffle(keys, `${seedBase}:opt:${q.id}`)
          : keys;
      } else if (q.question_type === 'MENJODOHKAN') {
        const matches = (opts as { matches: Array<{ id: string; text: string }> }).matches || [];
        const ids = matches.map((m) => m.id);
        optionOrderMap[q.id] = matchedPkg.randomize_options
          ? deterministicShuffle(ids, `${seedBase}:match:${q.id}`)
          : ids;
      }
    }

    if (!Number.isNaN(endMs)) {
      const secsUntilEnd = Math.max(60, Math.floor((endMs - nowMs) / 1000));
      remainingSeconds = Math.min(remainingSeconds, secsUntilEnd);
    }

    const nowIso = new Date().toISOString();
    db.prepare(`
      INSERT INTO exam_sessions (
        id, package_id, student_id, nisn, student_name, class_name, major, room,
        question_order_json, option_order_json, answers_json, doubtful_json,
        audio_plays_json, violations, violation_logs_json, status,
        remaining_seconds, started_at, last_sync_at, total_questions
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', '{}', '{}', 0, '[]', 'IN_PROGRESS', ?, ?, ?, ?)
    `).run(
      sessionId,
      matchedPkg.id,
      student.id,
      student.nisn,
      student.full_name,
      student.class_name,
      student.major,
      student.room,
      JSON.stringify(questionOrder),
      JSON.stringify(optionOrderMap),
      remainingSeconds,
      nowIso,
      nowIso,
      allQuestions.length
    );

    broadcastAdminUpdate('session_started', matchedPkg.id);
  }

  // Build StudentQuestionView list (WITHOUT answer keys!)
  const qById = new Map(allQuestions.map((q) => [q.id, q]));
  const studentQuestions: StudentQuestionView[] = [];
  const visualLabels = ['A', 'B', 'C', 'D', 'E'];

  for (const qId of questionOrder) {
    const q = qById.get(qId);
    if (!q) continue;
    const rawOpts = JSON.parse(q.options_json) as QuestionOptionsPayload;

    if (q.question_type === 'PG_BIASA' || q.question_type === 'PG_KOMPLEKS') {
      const items = (rawOpts as { items: Array<{ key: string; text: string }> }).items || [];
      const orderKeys = optionOrderMap[q.id] || items.map((i) => i.key);
      const itemMap = new Map(items.map((i) => [i.key, i.text]));
      const visualOptionMap = orderKeys
        .map((origKey, idx) => ({
          visualLabel: visualLabels[idx] || origKey,
          originalKey: origKey,
          text: itemMap.get(origKey) || '',
        }))
        .filter((v) => v.text.length > 0);

      studentQuestions.push({
        id: q.id,
        question_type: q.question_type,
        prompt: q.prompt,
        image_url: q.image_url,
        audio_url: q.audio_url,
        audio_max_plays: q.audio_max_plays || 2,
        options: rawOpts,
        visual_option_map: visualOptionMap,
        weight: q.weight,
      });
    } else if (q.question_type === 'MENJODOHKAN') {
      const mOpts = rawOpts as { premises: Array<{ id: string; text: string }>; matches: Array<{ id: string; text: string }> };
      const orderIds = optionOrderMap[q.id] || mOpts.matches.map((m) => m.id);
      const mMap = new Map(mOpts.matches.map((m) => [m.id, m]));
      const orderedMatches = orderIds.map((id) => mMap.get(id)!).filter(Boolean);

      studentQuestions.push({
        id: q.id,
        question_type: q.question_type,
        prompt: q.prompt,
        image_url: q.image_url,
        audio_url: q.audio_url,
        audio_max_plays: q.audio_max_plays || 2,
        options: { premises: mOpts.premises, matches: orderedMatches },
        weight: q.weight,
      });
    } else {
      studentQuestions.push({
        id: q.id,
        question_type: q.question_type,
        prompt: q.prompt,
        image_url: q.image_url,
        audio_url: q.audio_url,
        audio_max_plays: q.audio_max_plays || 2,
        options: rawOpts,
        weight: q.weight,
      });
    }
  }

  const settings = db.prepare('SELECT * FROM school_settings WHERE id = 1').get() as Record<string, unknown>;

  const studentToken = signAuthToken({
    role: 'STUDENT',
    sessionId,
    nisn: student.nisn,
    packageId: matchedPkg.id,
  });

  res.json({
    session_token: studentToken,
    exam: {
      session_id: sessionId,
      student,
      participant_number: formatParticipantNumber(String(settings.participant_no_template), student),
      exam_package: {
        id: matchedPkg.id,
        code: matchedPkg.code,
        title: matchedPkg.title,
        subject: matchedPkg.subject,
        duration_minutes: matchedPkg.duration_minutes,
        end_time: matchedPkg.end_time,
      },
      school: {
        school_name: String(settings.school_name),
        header_subtitle: String(settings.header_subtitle),
        logo_url: String(settings.logo_url),
        show_score_to_student: Boolean(settings.show_score_to_student),
      },
      questions: studentQuestions,
      answers,
      doubtful,
      audio_plays: audioPlays,
      violations,
      warning_message: warningMessage,
      warning_seq: warningSeq,
      status: 'IN_PROGRESS',
      remaining_seconds: remainingSeconds,
      score: null,
      correct_count: null,
      total_questions: studentQuestions.length,
    },
  });
});

// ================= STUDENT ACTIVE EXAM ENDPOINTS =================

// SSE stream for student proctor alerts & forced finish
app.get('/api/exam/events', requireStudentAuth, (req: AuthedRequest, res) => {
  const sessionId = req.studentAuth!.sessionId;
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  if (!studentSseClients.has(sessionId)) {
    studentSseClients.set(sessionId, new Set());
  }
  studentSseClients.get(sessionId)!.add(res);

  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeat);
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(heartbeat);
    studentSseClients.get(sessionId)?.delete(res);
  });
});

// 20-second Auto-Save & Sync
app.post('/api/exam/sync', requireStudentAuth, (req: AuthedRequest, res) => {
  const sessionId = req.studentAuth!.sessionId;
  const session = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(sessionId) as
    | {
        id: string;
        package_id: string;
        status: string;
        remaining_seconds: number;
        warning_message: string | null;
        warning_seq: number;
        score: number | null;
        correct_count: number | null;
        total_questions: number | null;
      }
    | undefined;

  if (!session) {
    res.status(404).json({ error: 'Sesi tidak ditemukan.' });
    return;
  }

  if (session.status !== 'IN_PROGRESS') {
    res.json({
      status: session.status,
      warning_message: session.warning_message,
      warning_seq: session.warning_seq,
      score: session.score,
      correct_count: session.correct_count,
      total_questions: session.total_questions,
    });
    return;
  }

  const answers = req.body?.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
  const doubtful = req.body?.doubtful && typeof req.body.doubtful === 'object' ? req.body.doubtful : {};
  const audioPlays = req.body?.audio_plays && typeof req.body.audio_plays === 'object' ? req.body.audio_plays : {};
  const clientRemaining = Number(req.body?.remaining_seconds);
  const nextRemaining = Number.isFinite(clientRemaining)
    ? Math.max(0, Math.min(session.remaining_seconds + 15, Math.floor(clientRemaining)))
    : session.remaining_seconds;

  db.prepare(`
    UPDATE exam_sessions
    SET answers_json = ?, doubtful_json = ?, audio_plays_json = ?, remaining_seconds = ?, last_sync_at = ?
    WHERE id = ? AND status = 'IN_PROGRESS'
  `).run(
    JSON.stringify(answers),
    JSON.stringify(doubtful),
    JSON.stringify(audioPlays),
    nextRemaining,
    new Date().toISOString(),
    sessionId
  );

  res.json({
    ok: true,
    status: 'IN_PROGRESS',
    warning_message: session.warning_message,
    warning_seq: session.warning_seq,
    remaining_seconds: nextRemaining,
    synced_at: new Date().toISOString(),
  });
});

// Persist audio play count immediately so refresh cannot bypass audio limit
app.post('/api/exam/audio-play', requireStudentAuth, (req: AuthedRequest, res) => {
  const sessionId = req.studentAuth!.sessionId;
  const questionId = String(req.body?.question_id || '').trim();
  if (!questionId) {
    res.status(400).json({ error: 'ID soal wajib diisi.' });
    return;
  }

  const session = db
    .prepare('SELECT audio_plays_json, status FROM exam_sessions WHERE id = ?')
    .get(sessionId) as { audio_plays_json: string; status: string } | undefined;

  if (!session || session.status !== 'IN_PROGRESS') {
    res.status(400).json({ error: 'Sesi tidak aktif.' });
    return;
  }

  const question = db
    .prepare('SELECT audio_max_plays FROM questions WHERE id = ?')
    .get(questionId) as { audio_max_plays: number } | undefined;

  const maxPlays = question?.audio_max_plays || 2;
  const map = JSON.parse(session.audio_plays_json || '{}') as Record<string, number>;
  const current = Number(map[questionId] || 0);

  if (current >= maxPlays) {
    res.status(403).json({ error: 'Batas pemutaran audio telah tercapai.', count: current, max: maxPlays });
    return;
  }

  map[questionId] = current + 1;
  db.prepare('UPDATE exam_sessions SET audio_plays_json = ?, last_sync_at = ? WHERE id = ?').run(
    JSON.stringify(map),
    new Date().toISOString(),
    sessionId
  );

  res.json({ count: map[questionId], max: maxPlays });
});

// Record anti-cheat violation & auto-disqualify at 3/3
app.post('/api/exam/violation', requireStudentAuth, (req: AuthedRequest, res) => {
  const sessionId = req.studentAuth!.sessionId;
  const reason = String(req.body?.reason || 'Terindikasi meninggalkan halaman ujian').slice(0, 200);

  const session = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(sessionId) as
    | {
        id: string;
        package_id: string;
        status: string;
        violations: number;
        violation_logs_json: string;
        answers_json: string;
      }
    | undefined;

  if (!session || session.status !== 'IN_PROGRESS') {
    res.json({ status: session?.status || 'COMPLETED', violations: session?.violations || 0 });
    return;
  }

  // Merge any answers sent along with violation report
  const mergedAnswers =
    req.body?.answers && typeof req.body.answers === 'object'
      ? req.body.answers
      : JSON.parse(session.answers_json || '{}');

  const logs = JSON.parse(session.violation_logs_json || '[]') as Array<{ timestamp: string; reason: string }>;
  logs.push({ timestamp: new Date().toISOString(), reason });
  const nextViolations = session.violations + 1;

  if (nextViolations >= 3) {
    const questions = db
      .prepare('SELECT * FROM questions WHERE package_id = ?')
      .all(session.package_id) as DbQuestionRow[];
    const graded = gradeSessionAnswers(questions, mergedAnswers);
    const nowIso = new Date().toISOString();

    db.prepare(`
      UPDATE exam_sessions
      SET violations = ?, violation_logs_json = ?, answers_json = ?,
          status = 'DISQUALIFIED', finished_at = ?, last_sync_at = ?,
          score = ?, max_score = ?, correct_count = ?, total_questions = ?
      WHERE id = ?
    `).run(
      nextViolations,
      JSON.stringify(logs),
      JSON.stringify(mergedAnswers),
      nowIso,
      nowIso,
      graded.score,
      graded.maxScore,
      graded.correctCount,
      graded.totalQuestions,
      sessionId
    );

    broadcastAdminUpdate('disqualified', session.package_id);
    res.json({
      violations: nextViolations,
      status: 'DISQUALIFIED',
      ...graded,
    });
    return;
  }

  db.prepare(`
    UPDATE exam_sessions
    SET violations = ?, violation_logs_json = ?, answers_json = ?, last_sync_at = ?
    WHERE id = ?
  `).run(nextViolations, JSON.stringify(logs), JSON.stringify(mergedAnswers), new Date().toISOString(), sessionId);

  broadcastAdminUpdate('violation', session.package_id);
  res.json({ violations: nextViolations, status: 'IN_PROGRESS' });
});

// Submit Exam
app.post('/api/exam/submit', requireStudentAuth, (req: AuthedRequest, res) => {
  const sessionId = req.studentAuth!.sessionId;
  const session = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(sessionId) as
    | {
        id: string;
        package_id: string;
        status: string;
        answers_json: string;
        score: number | null;
        correct_count: number | null;
        total_questions: number | null;
      }
    | undefined;

  if (!session) {
    res.status(404).json({ error: 'Sesi tidak ditemukan.' });
    return;
  }

  if (session.status !== 'IN_PROGRESS') {
    res.json({
      status: session.status,
      score: session.score,
      correct_count: session.correct_count,
      total_questions: session.total_questions,
    });
    return;
  }

  const answers =
    req.body?.answers && typeof req.body.answers === 'object'
      ? req.body.answers
      : JSON.parse(session.answers_json || '{}');
  const doubtful = req.body?.doubtful && typeof req.body.doubtful === 'object' ? req.body.doubtful : {};
  const audioPlays = req.body?.audio_plays && typeof req.body.audio_plays === 'object' ? req.body.audio_plays : {};

  const questions = db
    .prepare('SELECT * FROM questions WHERE package_id = ?')
    .all(session.package_id) as DbQuestionRow[];
  const graded = gradeSessionAnswers(questions, answers);
  const nowIso = new Date().toISOString();

  db.prepare(`
    UPDATE exam_sessions
    SET answers_json = ?, doubtful_json = ?, audio_plays_json = ?,
        status = 'COMPLETED', remaining_seconds = 0,
        finished_at = ?, last_sync_at = ?,
        score = ?, max_score = ?, correct_count = ?, total_questions = ?
    WHERE id = ?
  `).run(
    JSON.stringify(answers),
    JSON.stringify(doubtful),
    JSON.stringify(audioPlays),
    nowIso,
    nowIso,
    graded.score,
    graded.maxScore,
    graded.correctCount,
    graded.totalQuestions,
    sessionId
  );

  broadcastAdminUpdate('submitted', session.package_id);
  res.json({
    status: 'COMPLETED',
    score: graded.score,
    max_score: graded.maxScore,
    correct_count: graded.correctCount,
    total_questions: graded.totalQuestions,
  });
});

// ================= PANEL AUTHENTICATION (PIN-BASED RBAC) =================

// One-time Admin PIN Claim (when ADMIN_PIN env is unset and DB has no admin_pin_hash yet)
app.post('/api/auth/claim-admin-pin', (req, res) => {
  const envPin = process.env.ADMIN_PIN?.trim();
  if (envPin) {
    res.status(400).json({ error: 'PIN Admin dikunci oleh konfigurasi lingkungan server.' });
    return;
  }

  const pin = String(req.body?.pin || '').trim();
  if (pin.length < 4 || pin.length > 32) {
    res.status(400).json({ error: 'PIN Admin harus terdiri dari 4 hingga 32 karakter.' });
    return;
  }

  const row = db.prepare('SELECT admin_pin_hash FROM school_settings WHERE id = 1').get() as {
    admin_pin_hash: string | null;
  };
  if (row.admin_pin_hash) {
    res.status(409).json({ error: 'PIN Admin sudah pernah ditetapkan.' });
    return;
  }

  const hashed = hashPin(pin);
  const updated = db
    .prepare('UPDATE school_settings SET admin_pin_hash = ?, updated_at = ? WHERE id = 1 AND admin_pin_hash IS NULL')
    .run(hashed, new Date().toISOString());

  if (updated.changes === 0) {
    res.status(409).json({ error: 'PIN Admin sudah pernah ditetapkan.' });
    return;
  }

  const token = signAuthToken({ role: 'ADMIN' });
  res.json({ token, role: 'ADMIN' });
});

app.post('/api/auth/login', (req, res) => {
  const mode = req.body?.mode === 'TEACHER' ? 'TEACHER' : 'ADMIN';
  const pin = String(req.body?.pin || '').trim();

  if (!pin) {
    res.status(400).json({ error: 'PIN Keamanan wajib diisi.' });
    return;
  }

  if (mode === 'ADMIN') {
    const envPin = process.env.ADMIN_PIN?.trim();
    if (envPin) {
      const a = Buffer.from(pin);
      const b = Buffer.from(envPin);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(401).json({ error: 'PIN Admin tidak sesuai.' });
        return;
      }
      const token = signAuthToken({ role: 'ADMIN' });
      res.json({ token, role: 'ADMIN' });
      return;
    }

    const row = db.prepare('SELECT admin_pin_hash FROM school_settings WHERE id = 1').get() as {
      admin_pin_hash: string | null;
    };
    if (!row.admin_pin_hash) {
      res.status(400).json({ error: 'PIN Admin belum dibuat. Silakan tetapkan PIN Admin terlebih dahulu.' });
      return;
    }
    if (!verifyPin(pin, row.admin_pin_hash)) {
      res.status(401).json({ error: 'PIN Admin salah. Periksa kembali.' });
      return;
    }
    const token = signAuthToken({ role: 'ADMIN' });
    res.json({ token, role: 'ADMIN' });
    return;
  }

  // TEACHER PIN Login: look up matching teacher (optionally narrowed by NIP/teacherId)
  const teacherId = req.body?.teacherId ? String(req.body.teacherId) : null;
  const teachers = teacherId
    ? (db.prepare('SELECT * FROM teachers WHERE id = ?').all(teacherId) as Array<{
        id: string;
        name_with_title: string;
        subject: string;
        pin_hash: string;
        allow_image_upload: number;
      }>)
    : (db.prepare('SELECT * FROM teachers').all() as Array<{
        id: string;
        name_with_title: string;
        subject: string;
        pin_hash: string;
        allow_image_upload: number;
      }>);

  const matched = teachers.find((t) => verifyPin(pin, t.pin_hash));
  if (!matched) {
    res.status(401).json({ error: 'PIN Guru tidak valid atau akun guru belum terdaftar.' });
    return;
  }

  const token = signAuthToken({ role: 'TEACHER', teacherId: matched.id });
  res.json({
    token,
    role: 'TEACHER',
    teacherId: matched.id,
    teacherName: matched.name_with_title,
    subject: matched.subject,
    allowImageUpload: Boolean(matched.allow_image_upload),
  });
});

// Public teacher list (only safe display names & subjects for dropdown selection on login)
app.get('/api/auth/teachers-public', (_req, res) => {
  const rows = db
    .prepare('SELECT id, name_with_title, subject FROM teachers ORDER BY name_with_title ASC')
    .all();
  res.json(rows);
});

// ================= UPLOAD ENDPOINT (ADMIN OR ALLOWED TEACHER) =================

app.post('/api/media/upload', requirePanelAuth, uploadMemory.single('file'), (req: AuthedRequest, res) => {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'Tidak ada berkas yang diunggah.' });
    return;
  }

  if (!ALLOWED_MEDIA_MIMES.has(file.mimetype)) {
    res.status(400).json({ error: 'Format berkas tidak didukung. Gunakan gambar (PNG/JPG/WebP) atau audio (MP3/WAV/OGG).' });
    return;
  }

  const isImage = file.mimetype.startsWith('image/');
  if (isImage && req.panelAuth!.role === 'TEACHER') {
    const teacher = db
      .prepare('SELECT allow_image_upload FROM teachers WHERE id = ?')
      .get(req.panelAuth!.teacherId) as { allow_image_upload: number } | undefined;
    if (!teacher || !teacher.allow_image_upload) {
      res.status(403).json({
        error: 'Izin Sisip Gambar dinonaktifkan untuk akun Anda. Hubungi Admin Sekolah untuk mengaktifkannya.',
      });
      return;
    }
  }

  const extMap: Record<string, string> = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'audio/mpeg': '.mp3',
    'audio/mp3': '.mp3',
    'audio/wav': '.wav',
    'audio/x-wav': '.wav',
    'audio/ogg': '.ogg',
    'audio/mp4': '.m4a',
    'audio/aac': '.aac',
  };
  const ext = extMap[file.mimetype] || '.bin';
  const filename = `${crypto.randomUUID()}${ext}`;
  const targetPath = path.resolve(UPLOADS_DIR, filename);

  if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
    res.status(403).json({ error: 'Jalur penyimpanan tidak valid.' });
    return;
  }

  fs.writeFileSync(targetPath, file.buffer);
  res.json({ url: `/api/uploads/${filename}`, kind: isImage ? 'image' : 'audio' });
});

// ================= ADMIN SCHOOL SETTINGS =================

app.put('/api/admin/settings', requireAdminAuth, (req, res) => {
  const b = req.body || {};
  const schoolName = String(b.school_name || '').trim();
  const headerSubtitle = String(b.header_subtitle || '').trim();
  const portalTitle = String(b.portal_title || '').trim();
  const logoUrl = String(b.logo_url || '').trim();
  const template = String(b.participant_no_template || '{KELAS}-{JURUSAN}-{NO4}').trim();
  const defaultToken = String(b.default_token || 'ANBK26').trim().toUpperCase();
  const defaultDuration = Math.max(10, Math.min(360, Number(b.default_duration) || 90));
  const showScore = b.show_score_to_student ? 1 : 0;

  if (!schoolName || !portalTitle) {
    res.status(400).json({ error: 'Nama Sekolah dan Judul Portal wajib diisi.' });
    return;
  }
  if (logoUrl && !isSafeMediaUrl(logoUrl)) {
    res.status(400).json({ error: 'URL Logo harus menggunakan protokol HTTP/HTTPS yang valid.' });
    return;
  }

  db.prepare(`
    UPDATE school_settings
    SET school_name = ?, header_subtitle = ?, portal_title = ?, logo_url = ?,
        participant_no_template = ?, default_token = ?, default_duration = ?,
        show_score_to_student = ?, updated_at = ?
    WHERE id = 1
  `).run(
    schoolName,
    headerSubtitle,
    portalTitle,
    logoUrl || '/src/assets/images/school_emblem_logo_1796796355286.jpg',
    template,
    defaultToken,
    defaultDuration,
    showScore,
    new Date().toISOString()
  );

  // Optionally update Admin PIN if requested
  if (b.new_admin_pin && String(b.new_admin_pin).trim().length >= 4 && !process.env.ADMIN_PIN?.trim()) {
    const newHash = hashPin(String(b.new_admin_pin).trim());
    db.prepare('UPDATE school_settings SET admin_pin_hash = ? WHERE id = 1').run(newHash);
  }

  res.json({ ok: true });
});

app.post('/api/admin/seed-demo', requireAdminAuth, (_req, res) => {
  const result = seedSampleDemoData();
  res.json(result);
});

// ================= ADMIN TEACHERS CRUD =================

app.get('/api/admin/teachers', requireAdminAuth, (_req, res) => {
  const rows = db
    .prepare('SELECT id, nip, name_with_title, subject, allow_image_upload, created_at FROM teachers ORDER BY name_with_title ASC')
    .all() as Array<{
    id: string;
    nip: string;
    name_with_title: string;
    subject: string;
    allow_image_upload: number;
    created_at: string;
  }>;
  res.json(rows.map((r) => ({ ...r, allow_image_upload: Boolean(r.allow_image_upload) })));
});

app.post('/api/admin/teachers', requireAdminAuth, (req, res) => {
  const nip = String(req.body?.nip || '').trim();
  const nameWithTitle = String(req.body?.name_with_title || '').trim();
  const subject = String(req.body?.subject || '').trim();
  const pin = String(req.body?.pin || '').trim();
  const allowImage = req.body?.allow_image_upload ? 1 : 0;

  if (!nip || !nameWithTitle || !subject || pin.length < 4) {
    res.status(400).json({ error: 'NIP, Nama & Gelar, Mapel, dan PIN minimal 4 karakter wajib diisi.' });
    return;
  }

  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO teachers (id, nip, name_with_title, subject, pin_hash, allow_image_upload, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, nip, nameWithTitle, subject, hashPin(pin), allowImage, new Date().toISOString());

  res.status(201).json({ id });
});

app.put('/api/admin/teachers/:id', requireAdminAuth, (req, res) => {
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM teachers WHERE id = ?').get(id) as
    | { id: string; nip: string; name_with_title: string; subject: string; pin_hash: string; allow_image_upload: number }
    | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Data guru tidak ditemukan.' });
    return;
  }

  const nip = req.body?.nip !== undefined ? String(req.body.nip).trim() : existing.nip;
  const name = req.body?.name_with_title !== undefined ? String(req.body.name_with_title).trim() : existing.name_with_title;
  const subject = req.body?.subject !== undefined ? String(req.body.subject).trim() : existing.subject;
  const allowImage =
    req.body?.allow_image_upload !== undefined ? (req.body.allow_image_upload ? 1 : 0) : existing.allow_image_upload;
  const pinHash =
    req.body?.pin && String(req.body.pin).trim().length >= 4
      ? hashPin(String(req.body.pin).trim())
      : existing.pin_hash;

  db.prepare(`
    UPDATE teachers SET nip = ?, name_with_title = ?, subject = ?, pin_hash = ?, allow_image_upload = ? WHERE id = ?
  `).run(nip, name, subject, pinHash, allowImage, id);

  res.json({ ok: true });
});

app.delete('/api/admin/teachers/:id', requireAdminAuth, (req, res) => {
  db.prepare('DELETE FROM teachers WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/admin/teachers/import', requireAdminAuth, uploadMemory.single('file'), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Berkas Excel atau CSV wajib diunggah.' });
    return;
  }
  const ext = path.extname(req.file.originalname || '').toLowerCase();
  const drafts = await parseTeachersFromSpreadsheet(req.file.buffer, ext === '.csv');
  if (drafts.length === 0) {
    res.status(400).json({
      error: 'Tidak ada baris guru valid (pastikan ada kolom NIP/Kode, Nama, Mapel, dan PIN minimal 4 karakter).',
    });
    return;
  }

  const stmt = db.prepare(`
    INSERT INTO teachers (id, nip, name_with_title, subject, pin_hash, allow_image_upload, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const nowIso = new Date().toISOString();
  const tx = db.transaction(() => {
    for (const d of drafts) {
      stmt.run(
        crypto.randomUUID(),
        d.nip,
        d.name_with_title,
        d.subject,
        hashPin(d.pin),
        d.allow_image_upload ? 1 : 0,
        nowIso
      );
    }
  });
  tx();

  res.json({ imported: drafts.length });
});

app.post('/api/admin/teachers/import-rows', requireAdminAuth, (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  const validRows = rows.filter(
    (r: Record<string, unknown>) =>
      String(r.nip || '').trim() &&
      String(r.name_with_title || '').trim() &&
      String(r.subject || '').trim() &&
      String(r.pin || '').trim().length >= 4
  );

  if (validRows.length === 0) {
    res.status(400).json({ error: 'Tidak ada baris guru valid untuk disimpan.' });
    return;
  }

  const stmt = db.prepare(`
    INSERT INTO teachers (id, nip, name_with_title, subject, pin_hash, allow_image_upload, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const nowIso = new Date().toISOString();
  const tx = db.transaction(() => {
    for (const r of validRows) {
      stmt.run(
        crypto.randomUUID(),
        String(r.nip).trim(),
        String(r.name_with_title).trim(),
        String(r.subject).trim(),
        hashPin(String(r.pin).trim()),
        r.allow_image_upload ? 1 : 0,
        nowIso
      );
    }
  });
  tx();

  res.json({ imported: validRows.length });
});

app.get('/api/admin/teachers/export-excel', requireAdminAuth, async (_req, res) => {
  const rows = db
    .prepare('SELECT nip, name_with_title, subject, allow_image_upload FROM teachers ORDER BY name_with_title ASC')
    .all() as Array<{
    nip: string;
    name_with_title: string;
    subject: string;
    allow_image_upload: number;
  }>;
  const buf = await buildTeachersExcelWorkbook(
    rows.map((r) => ({ ...r, allow_image_upload: Boolean(r.allow_image_upload) }))
  );
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="Daftar_Guru_CBT.xlsx"');
  res.send(buf);
});

// ================= ADMIN STUDENTS & CROSS-MAJOR ROOMS =================

app.get('/api/admin/students', requireAdminAuth, (_req, res) => {
  const rows = db
    .prepare('SELECT * FROM students ORDER BY room ASC, seat_order ASC, full_name ASC')
    .all();
  res.json(rows);
});

app.post('/api/admin/students', requireAdminAuth, (req, res) => {
  const nisn = String(req.body?.nisn || '').trim();
  const fullName = String(req.body?.full_name || '').trim();
  const gradeLevel = String(req.body?.grade_level || 'X').trim().toUpperCase();
  const major = String(req.body?.major || 'UMUM').trim().toUpperCase();
  const className = String(req.body?.class_name || `${gradeLevel} ${major} 1`).trim();
  const room = String(req.body?.room || 'Ruang CBT 01').trim();
  const sessionShift = String(req.body?.session_shift || 'Sesi 1').trim();
  const status = req.body?.status === 'NONAKTIF' ? 'NONAKTIF' : 'AKTIF';

  if (!nisn || !fullName) {
    res.status(400).json({ error: 'NISN dan Nama Lengkap siswa wajib diisi.' });
    return;
  }

  const maxSeat = (db.prepare('SELECT COALESCE(MAX(seat_order), 0) as m FROM students').get() as { m: number }).m;
  const id = crypto.randomUUID();
  try {
    db.prepare(`
      INSERT INTO students (id, nisn, full_name, grade_level, major, class_name, room, session_shift, status, seat_order, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, nisn, fullName, gradeLevel, major, className, room, sessionShift, status, maxSeat + 1, new Date().toISOString());
    res.status(201).json({ id });
  } catch {
    res.status(409).json({ error: `NISN ${nisn} sudah terdaftar.` });
  }
});

app.post('/api/admin/students/import', requireAdminAuth, uploadMemory.single('file'), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'File Excel atau CSV wajib diunggah.' });
    return;
  }
  const ext = path.extname(req.file.originalname || '').toLowerCase();
  const drafts = await parseStudentsFromSpreadsheet(req.file.buffer, ext === '.csv');
  if (drafts.length === 0) {
    res.status(400).json({ error: 'Tidak ditemukan baris data siswa yang valid (pastikan ada kolom NISN dan Nama).' });
    return;
  }

  let maxSeat = (db.prepare('SELECT COALESCE(MAX(seat_order), 0) as m FROM students').get() as { m: number }).m;
  const stmt = db.prepare(`
    INSERT INTO students (id, nisn, full_name, grade_level, major, class_name, room, session_shift, status, seat_order, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'AKTIF', ?, ?)
    ON CONFLICT(nisn) DO UPDATE SET
      full_name = excluded.full_name,
      grade_level = excluded.grade_level,
      major = excluded.major,
      class_name = excluded.class_name,
      room = excluded.room,
      session_shift = excluded.session_shift
  `);

  const nowIso = new Date().toISOString();
  const tx = db.transaction(() => {
    for (const d of drafts) {
      maxSeat++;
      stmt.run(
        crypto.randomUUID(),
        d.nisn,
        d.full_name,
        d.grade_level.toUpperCase(),
        d.major.toUpperCase(),
        d.class_name,
        d.room,
        d.session_shift,
        maxSeat,
        nowIso
      );
    }
  });
  tx();

  res.json({ imported: drafts.length });
});

app.patch('/api/admin/students/:id/status', requireAdminAuth, (req, res) => {
  const status = req.body?.status === 'NONAKTIF' ? 'NONAKTIF' : 'AKTIF';
  db.prepare('UPDATE students SET status = ? WHERE id = ?').run(status, req.params.id);
  res.json({ ok: true, status });
});

// Cross-major room assignment (combine multiple majors into 1 room)
app.post('/api/admin/students/assign-room', requireAdminAuth, (req, res) => {
  const studentIds = Array.isArray(req.body?.student_ids) ? req.body.student_ids : [];
  const room = String(req.body?.room || '').trim();
  const sessionShift = req.body?.session_shift ? String(req.body.session_shift).trim() : null;

  if (studentIds.length === 0 || !room) {
    res.status(400).json({ error: 'Pilih minimal 1 siswa dan isi nama ruang ujian.' });
    return;
  }

  const stmt = sessionShift
    ? db.prepare('UPDATE students SET room = ?, session_shift = ? WHERE id = ?')
    : db.prepare('UPDATE students SET room = ? WHERE id = ?');

  const tx = db.transaction(() => {
    for (const sid of studentIds) {
      if (sessionShift) stmt.run(room, sessionShift, String(sid));
      else stmt.run(room, String(sid));
    }
  });
  tx();

  res.json({ updated: studentIds.length, room });
});

app.delete('/api/admin/students/:id', requireAdminAuth, (req, res) => {
  db.prepare('DELETE FROM students WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ================= EXAM PACKAGES (ISOLATED FOR TEACHER, FULL FOR ADMIN) =================

app.get('/api/packages', requirePanelAuth, (req: AuthedRequest, res) => {
  const isTeacher = req.panelAuth!.role === 'TEACHER';
  const rows = isTeacher
    ? db
        .prepare(`
          SELECT p.*, t.name_with_title as teacher_name,
            (SELECT COUNT(*) FROM questions q WHERE q.package_id = p.id) as question_count
          FROM exam_packages p
          LEFT JOIN teachers t ON t.id = p.teacher_id
          WHERE p.teacher_id = ?
          ORDER BY p.created_at DESC
        `)
        .all(req.panelAuth!.teacherId)
    : db
        .prepare(`
          SELECT p.*, t.name_with_title as teacher_name,
            (SELECT COUNT(*) FROM questions q WHERE q.package_id = p.id) as question_count
          FROM exam_packages p
          LEFT JOIN teachers t ON t.id = p.teacher_id
          ORDER BY p.created_at DESC
        `)
        .all();

  const formatted = (rows as Array<Record<string, unknown>>).map((r) => ({
    ...r,
    randomize_questions: Boolean(r.randomize_questions),
    randomize_options: Boolean(r.randomize_options),
    is_active: Boolean(r.is_active),
  }));
  res.json(formatted);
});

app.post('/api/packages', requirePanelAuth, (req: AuthedRequest, res) => {
  const b = req.body || {};
  const title = String(b.title || '').trim();
  const subject = String(b.subject || '').trim();
  if (!title || !subject) {
    res.status(400).json({ error: 'Judul Naskah dan Mata Pelajaran wajib diisi.' });
    return;
  }

  const isTeacher = req.panelAuth!.role === 'TEACHER';
  const teacherId = isTeacher ? req.panelAuth!.teacherId! : (b.teacher_id ? String(b.teacher_id) : null);

  const pkgCount = (db.prepare('SELECT COUNT(*) as c FROM exam_packages').get() as { c: number }).c;
  const code = `PKT-${new Date().getFullYear()}-${String(pkgCount + 1).padStart(3, '0')}-${generateRandomToken(2)}`;
  const id = crypto.randomUUID();

  db.prepare(`
    INSERT INTO exam_packages (
      id, code, title, subject, target_grade, target_major, token,
      duration_minutes, start_time, end_time, randomize_questions,
      randomize_options, teacher_id, is_active, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    code,
    title,
    subject,
    String(b.target_grade || 'SEMUA').toUpperCase(),
    String(b.target_major || 'SEMUA').toUpperCase(),
    String(b.token || generateRandomToken(6)).trim().toUpperCase(),
    Math.max(5, Math.min(360, Number(b.duration_minutes) || 90)),
    String(b.start_time || getNowWibDateTimeLocal()),
    String(b.end_time || getNowWibDateTimeLocal()),
    b.randomize_questions !== false ? 1 : 0,
    b.randomize_options !== false ? 1 : 0,
    teacherId,
    b.is_active !== false ? 1 : 0,
    new Date().toISOString()
  );

  res.status(201).json({ id, code });
});

app.put('/api/packages/:id', requirePanelAuth, (req: AuthedRequest, res) => {
  const { id } = req.params;
  const existing = db.prepare('SELECT * FROM exam_packages WHERE id = ?').get(id) as
    | { teacher_id: string | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
    return;
  }
  if (req.panelAuth!.role === 'TEACHER' && existing.teacher_id !== req.panelAuth!.teacherId) {
    res.status(403).json({ error: 'Anda tidak memiliki akses ke paket ujian milik guru lain.' });
    return;
  }

  const b = req.body || {};
  db.prepare(`
    UPDATE exam_packages
    SET title = ?, subject = ?, target_grade = ?, target_major = ?, token = ?,
        duration_minutes = ?, start_time = ?, end_time = ?,
        randomize_questions = ?, randomize_options = ?, is_active = ?
    WHERE id = ?
  `).run(
    String(b.title || '').trim(),
    String(b.subject || '').trim(),
    String(b.target_grade || 'SEMUA').toUpperCase(),
    String(b.target_major || 'SEMUA').toUpperCase(),
    String(b.token || generateRandomToken(6)).trim().toUpperCase(),
    Math.max(5, Math.min(360, Number(b.duration_minutes) || 90)),
    String(b.start_time || ''),
    String(b.end_time || ''),
    b.randomize_questions ? 1 : 0,
    b.randomize_options ? 1 : 0,
    b.is_active ? 1 : 0,
    id
  );

  res.json({ ok: true });
});

app.delete('/api/packages/:id', requirePanelAuth, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT teacher_id FROM exam_packages WHERE id = ?').get(req.params.id) as
    | { teacher_id: string | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Paket ujian tidak ditemukan.' });
    return;
  }
  if (req.panelAuth!.role === 'TEACHER' && existing.teacher_id !== req.panelAuth!.teacherId) {
    res.status(403).json({ error: 'Akses ditolak.' });
    return;
  }
  db.prepare('DELETE FROM exam_packages WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ================= QUESTIONS BANK & BULK IMPORT =================

function verifyPackageOwnership(pkgId: string, auth: PanelTokenPayload): boolean {
  if (auth.role === 'ADMIN') return true;
  const pkg = db.prepare('SELECT teacher_id FROM exam_packages WHERE id = ?').get(pkgId) as
    | { teacher_id: string | null }
    | undefined;
  return Boolean(pkg && pkg.teacher_id === auth.teacherId);
}

app.get('/api/packages/:packageId/questions', requirePanelAuth, (req: AuthedRequest, res) => {
  if (!verifyPackageOwnership(req.params.packageId, req.panelAuth!)) {
    res.status(403).json({ error: 'Akses ditolak untuk paket ujian ini.' });
    return;
  }
  const rows = db
    .prepare('SELECT * FROM questions WHERE package_id = ? ORDER BY order_index ASC, created_at ASC')
    .all(req.params.packageId) as Array<Record<string, unknown>>;

  res.json(
    rows.map((r) => ({
      id: r.id,
      package_id: r.package_id,
      teacher_id: r.teacher_id,
      question_type: r.question_type,
      prompt: r.prompt,
      image_url: r.image_url,
      audio_url: r.audio_url,
      audio_max_plays: r.audio_max_plays,
      options: JSON.parse(String(r.options_json)),
      answer_key: JSON.parse(String(r.answer_key_json)),
      weight: r.weight,
      order_index: r.order_index,
      created_at: r.created_at,
    }))
  );
});

app.post('/api/packages/:packageId/questions', requirePanelAuth, (req: AuthedRequest, res) => {
  const pkgId = req.params.packageId;
  if (!verifyPackageOwnership(pkgId, req.panelAuth!)) {
    res.status(403).json({ error: 'Akses ditolak.' });
    return;
  }

  const b = req.body || {};
  const qType = String(b.question_type || 'PG_BIASA') as QuestionType;
  const prompt = String(b.prompt || '').trim();
  const imageUrl = b.image_url ? String(b.image_url).trim() : null;
  const audioUrl = b.audio_url ? String(b.audio_url).trim() : null;

  if (!prompt) {
    res.status(400).json({ error: 'Teks pertanyaan wajib diisi.' });
    return;
  }
  if ((imageUrl && !isSafeMediaUrl(imageUrl)) || (audioUrl && !isSafeMediaUrl(audioUrl))) {
    res.status(400).json({ error: 'URL media gambar/audio tidak valid.' });
    return;
  }
  if (imageUrl && req.panelAuth!.role === 'TEACHER') {
    const teacher = db
      .prepare('SELECT allow_image_upload FROM teachers WHERE id = ?')
      .get(req.panelAuth!.teacherId) as { allow_image_upload: number } | undefined;
    if (!teacher || !teacher.allow_image_upload) {
      res.status(403).json({ error: 'Izin Sisip Gambar Anda dinonaktifkan oleh Admin Sekolah.' });
      return;
    }
  }

  const maxOrder = (
    db.prepare('SELECT COALESCE(MAX(order_index), 0) as m FROM questions WHERE package_id = ?').get(pkgId) as {
      m: number;
    }
  ).m;

  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO questions (
      id, package_id, teacher_id, question_type, prompt, image_url, audio_url,
      audio_max_plays, options_json, answer_key_json, weight, order_index, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    pkgId,
    req.panelAuth!.role === 'TEACHER' ? req.panelAuth!.teacherId : null,
    qType,
    prompt,
    imageUrl,
    audioUrl,
    Math.max(1, Math.min(10, Number(b.audio_max_plays) || 2)),
    JSON.stringify(b.options || {}),
    JSON.stringify(b.answer_key || {}),
    Math.max(0.1, Number(b.weight) || 1),
    maxOrder + 1,
    new Date().toISOString()
  );

  res.status(201).json({ id });
});

app.put('/api/questions/:id', requirePanelAuth, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT * FROM questions WHERE id = ?').get(req.params.id) as
    | { id: string; package_id: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Soal tidak ditemukan.' });
    return;
  }
  if (!verifyPackageOwnership(existing.package_id, req.panelAuth!)) {
    res.status(403).json({ error: 'Akses ditolak.' });
    return;
  }

  const b = req.body || {};
  const imageUrl = b.image_url ? String(b.image_url).trim() : null;
  const audioUrl = b.audio_url ? String(b.audio_url).trim() : null;
  if ((imageUrl && !isSafeMediaUrl(imageUrl)) || (audioUrl && !isSafeMediaUrl(audioUrl))) {
    res.status(400).json({ error: 'URL media tidak valid.' });
    return;
  }
  if (imageUrl && req.panelAuth!.role === 'TEACHER') {
    const teacher = db
      .prepare('SELECT allow_image_upload FROM teachers WHERE id = ?')
      .get(req.panelAuth!.teacherId) as { allow_image_upload: number } | undefined;
    if (!teacher || !teacher.allow_image_upload) {
      res.status(403).json({ error: 'Izin Sisip Gambar Anda dinonaktifkan oleh Admin Sekolah.' });
      return;
    }
  }

  db.prepare(`
    UPDATE questions
    SET question_type = ?, prompt = ?, image_url = ?, audio_url = ?,
        audio_max_plays = ?, options_json = ?, answer_key_json = ?, weight = ?
    WHERE id = ?
  `).run(
    String(b.question_type || 'PG_BIASA'),
    String(b.prompt || '').trim(),
    imageUrl,
    audioUrl,
    Math.max(1, Math.min(10, Number(b.audio_max_plays) || 2)),
    JSON.stringify(b.options || {}),
    JSON.stringify(b.answer_key || {}),
    Math.max(0.1, Number(b.weight) || 1),
    req.params.id
  );

  res.json({ ok: true });
});

app.delete('/api/questions/:id', requirePanelAuth, (req: AuthedRequest, res) => {
  const existing = db.prepare('SELECT package_id FROM questions WHERE id = ?').get(req.params.id) as
    | { package_id: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Soal tidak ditemukan.' });
    return;
  }
  if (!verifyPackageOwnership(existing.package_id, req.panelAuth!)) {
    res.status(403).json({ error: 'Akses ditolak.' });
    return;
  }
  db.prepare('DELETE FROM questions WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// Mass update question weights in a package
app.post('/api/packages/:packageId/questions/bulk-weight', requirePanelAuth, (req: AuthedRequest, res) => {
  if (!verifyPackageOwnership(req.params.packageId, req.panelAuth!)) {
    res.status(403).json({ error: 'Akses ditolak.' });
    return;
  }
  const weight = Math.max(0.1, Number(req.body?.weight) || 1);
  db.prepare('UPDATE questions SET weight = ? WHERE package_id = ?').run(weight, req.params.packageId);
  res.json({ ok: true, weight });
});

// Parse uploaded .docx, .xlsx, or .csv into previewable question drafts
app.post('/api/questions/parse-import', requirePanelAuth, uploadMemory.single('file'), async (req, res) => {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'Berkas soal (.docx, .xlsx, atau .csv) wajib diunggah.' });
    return;
  }
  const ext = path.extname(file.originalname || '').toLowerCase();
  try {
    if (ext === '.docx') {
      const drafts = await parseQuestionsFromDocx(file.buffer);
      res.json({ drafts });
    } else if (ext === '.xlsx' || ext === '.xls' || ext === '.csv') {
      const drafts = await parseQuestionsFromSpreadsheet(file.buffer, ext === '.csv');
      res.json({ drafts });
    } else {
      res.status(400).json({ error: 'Format file harus .docx, .xlsx, atau .csv.' });
    }
  } catch (err) {
    res.status(400).json({
      error: `Gagal membaca isi berkas: ${err instanceof Error ? err.message : 'Format tidak valid.'}`,
    });
  }
});

// Commit confirmed imported drafts into package
app.post('/api/packages/:packageId/questions/bulk-create', requirePanelAuth, (req: AuthedRequest, res) => {
  const pkgId = req.params.packageId;
  if (!verifyPackageOwnership(pkgId, req.panelAuth!)) {
    res.status(403).json({ error: 'Akses ditolak.' });
    return;
  }
  const items = Array.isArray(req.body?.questions) ? req.body.questions : [];
  if (items.length === 0) {
    res.status(400).json({ error: 'Tidak ada soal untuk disimpan.' });
    return;
  }

  let maxOrder = (
    db.prepare('SELECT COALESCE(MAX(order_index), 0) as m FROM questions WHERE package_id = ?').get(pkgId) as {
      m: number;
    }
  ).m;

  const stmt = db.prepare(`
    INSERT INTO questions (
      id, package_id, teacher_id, question_type, prompt, image_url, audio_url,
      audio_max_plays, options_json, answer_key_json, weight, order_index, created_at
    ) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)
  `);

  const nowIso = new Date().toISOString();
  const teacherId = req.panelAuth!.role === 'TEACHER' ? req.panelAuth!.teacherId : null;

  const tx = db.transaction(() => {
    for (const item of items) {
      maxOrder++;
      stmt.run(
        crypto.randomUUID(),
        pkgId,
        teacherId,
        String(item.question_type || 'PG_BIASA'),
        String(item.prompt || '').trim(),
        Math.max(1, Number(item.audio_max_plays) || 2),
        JSON.stringify(item.options || {}),
        JSON.stringify(item.answer_key || {}),
        Math.max(0.1, Number(item.weight) || 1),
        maxOrder,
        nowIso
      );
    }
  });
  tx();

  res.status(201).json({ created: items.length });
});

// Download Excel template for bulk import
app.get('/api/questions/import-template', requirePanelAuth, async (_req, res) => {
  const buf = await buildQuestionTemplateWorkbook();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="Template_Import_Soal_CBT_ANBK.xlsx"');
  res.send(buf);
});

// Export filtered exam results to Excel (.xlsx)
app.post('/api/results/export-excel', requirePanelAuth, async (req, res) => {
  const sessions = Array.isArray(req.body?.sessions) ? req.body.sessions : [];
  const buf = await buildResultsExcelWorkbook(sessions);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="Rekap_Nilai_CBT.xlsx"');
  res.send(buf);
});

// ================= REAL-TIME MONITORING & PROCTOR ACTIONS =================

app.get('/api/admin/monitor/stream', requireAdminAuth, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  adminSseClients.add(res);

  const ping = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(ping);
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(ping);
    adminSseClients.delete(res);
  });
});

app.get('/api/admin/sessions', requirePanelAuth, (req: AuthedRequest, res) => {
  const packageId = req.query.packageId ? String(req.query.packageId) : null;
  const isTeacher = req.panelAuth!.role === 'TEACHER';

  let sql = `
    SELECT s.*, p.title as package_title, p.subject as subject, p.teacher_id as pkg_teacher_id
    FROM exam_sessions s
    JOIN exam_packages p ON p.id = s.package_id
  `;
  const params: unknown[] = [];
  const clauses: string[] = [];

  if (isTeacher) {
    clauses.push('p.teacher_id = ?');
    params.push(req.panelAuth!.teacherId);
  }
  if (packageId) {
    clauses.push('s.package_id = ?');
    params.push(packageId);
  }
  if (clauses.length > 0) {
    sql += ' WHERE ' + clauses.join(' AND ');
  }
  sql += ' ORDER BY s.last_sync_at DESC';

  const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  const formatted: ExamSessionRecord[] = rows.map((r) => ({
    id: String(r.id),
    package_id: String(r.package_id),
    package_title: String(r.package_title || ''),
    subject: String(r.subject || ''),
    student_id: String(r.student_id),
    nisn: String(r.nisn),
    student_name: String(r.student_name),
    class_name: String(r.class_name),
    major: String(r.major),
    room: String(r.room),
    answers: JSON.parse(String(r.answers_json || '{}')),
    doubtful: JSON.parse(String(r.doubtful_json || '{}')),
    audio_plays: JSON.parse(String(r.audio_plays_json || '{}')),
    violations: Number(r.violations || 0),
    violation_logs: JSON.parse(String(r.violation_logs_json || '[]')),
    warning_message: r.warning_message ? String(r.warning_message) : null,
    warning_seq: Number(r.warning_seq || 0),
    status: r.status as ExamSessionRecord['status'],
    remaining_seconds: Number(r.remaining_seconds || 0),
    started_at: String(r.started_at),
    last_sync_at: String(r.last_sync_at),
    finished_at: r.finished_at ? String(r.finished_at) : null,
    score: r.score !== null ? Number(r.score) : null,
    max_score: r.max_score !== null ? Number(r.max_score) : null,
    correct_count: r.correct_count !== null ? Number(r.correct_count) : null,
    total_questions: r.total_questions !== null ? Number(r.total_questions) : null,
  }));

  res.json(formatted);
});

// Send live warning pop-up + alarm to student
app.post('/api/admin/sessions/:id/warn', requireAdminAuth, (req, res) => {
  const message = String(req.body?.message || 'Peringatan Pengawas: Tetap fokus pada layar ujian dan patuhi tata tertib.').trim();
  const session = db.prepare('SELECT id, warning_seq, status FROM exam_sessions WHERE id = ?').get(req.params.id) as
    | { id: string; warning_seq: number; status: string }
    | undefined;

  if (!session) {
    res.status(404).json({ error: 'Sesi ujian tidak ditemukan.' });
    return;
  }

  const nextSeq = session.warning_seq + 1;
  db.prepare('UPDATE exam_sessions SET warning_message = ?, warning_seq = ? WHERE id = ?').run(
    message,
    nextSeq,
    session.id
  );

  pushStudentEvent(session.id, 'warning', { message, warning_seq: nextSeq });
  res.json({ ok: true, warning_seq: nextSeq });
});

// Force finish single student
app.post('/api/admin/sessions/:id/force-finish', requireAdminAuth, (req, res) => {
  const session = db.prepare('SELECT * FROM exam_sessions WHERE id = ?').get(req.params.id) as
    | { id: string; package_id: string; status: string; answers_json: string }
    | undefined;
  if (!session) {
    res.status(404).json({ error: 'Sesi tidak ditemukan.' });
    return;
  }

  const questions = db.prepare('SELECT * FROM questions WHERE package_id = ?').all(session.package_id) as DbQuestionRow[];
  const answers = JSON.parse(session.answers_json || '{}');
  const graded = gradeSessionAnswers(questions, answers);
  const nowIso = new Date().toISOString();

  db.prepare(`
    UPDATE exam_sessions
    SET status = 'FORCE_FINISHED', remaining_seconds = 0, finished_at = ?, last_sync_at = ?,
        score = ?, max_score = ?, correct_count = ?, total_questions = ?
    WHERE id = ?
  `).run(nowIso, nowIso, graded.score, graded.maxScore, graded.correctCount, graded.totalQuestions, session.id);

  pushStudentEvent(session.id, 'force_finish', { status: 'FORCE_FINISHED', ...graded });
  broadcastAdminUpdate('force_finish', session.package_id);
  res.json({ ok: true, ...graded });
});

// Force finish ALL active running exams simultaneously
app.post('/api/admin/sessions/force-finish-all', requireAdminAuth, (req, res) => {
  const packageId = req.body?.package_id ? String(req.body.package_id) : null;
  const activeSessions = packageId
    ? (db.prepare("SELECT * FROM exam_sessions WHERE status = 'IN_PROGRESS' AND package_id = ?").all(packageId) as Array<{
        id: string;
        package_id: string;
        answers_json: string;
      }>)
    : (db.prepare("SELECT * FROM exam_sessions WHERE status = 'IN_PROGRESS'").all() as Array<{
        id: string;
        package_id: string;
        answers_json: string;
      }>);

  const nowIso = new Date().toISOString();
  const questionsCache = new Map<string, DbQuestionRow[]>();

  const updateStmt = db.prepare(`
    UPDATE exam_sessions
    SET status = 'FORCE_FINISHED', remaining_seconds = 0, finished_at = ?, last_sync_at = ?,
        score = ?, max_score = ?, correct_count = ?, total_questions = ?
    WHERE id = ?
  `);

  const results: Array<{ id: string; graded: ReturnType<typeof gradeSessionAnswers> }> = [];
  const tx = db.transaction(() => {
    for (const s of activeSessions) {
      if (!questionsCache.has(s.package_id)) {
        questionsCache.set(
          s.package_id,
          db.prepare('SELECT * FROM questions WHERE package_id = ?').all(s.package_id) as DbQuestionRow[]
        );
      }
      const questions = questionsCache.get(s.package_id)!;
      const graded = gradeSessionAnswers(questions, JSON.parse(s.answers_json || '{}'));
      updateStmt.run(nowIso, nowIso, graded.score, graded.maxScore, graded.correctCount, graded.totalQuestions, s.id);
      results.push({ id: s.id, graded });
    }
  });
  tx();

  for (const r of results) {
    pushStudentEvent(r.id, 'force_finish', { status: 'FORCE_FINISHED', ...r.graded });
  }
  broadcastAdminUpdate('force_finish_all');
  res.json({ finished_count: results.length });
});

// Delete / Reset student exam result so student can retake
app.delete('/api/admin/sessions/:id', requirePanelAuth, (req: AuthedRequest, res) => {
  const session = db.prepare('SELECT package_id FROM exam_sessions WHERE id = ?').get(req.params.id) as
    | { package_id: string }
    | undefined;
  if (!session) {
    res.status(404).json({ error: 'Data hasil ujian tidak ditemukan.' });
    return;
  }
  if (!verifyPackageOwnership(session.package_id, req.panelAuth!)) {
    res.status(403).json({ error: 'Akses ditolak.' });
    return;
  }
  db.prepare('DELETE FROM exam_sessions WHERE id = ?').run(req.params.id);
  broadcastAdminUpdate('session_reset', session.package_id);
  res.json({ ok: true });
});

// ================= ITEM ANALYSIS (ANALISIS BUTIR SOAL OTOMATIS) =================

app.get('/api/packages/:packageId/item-analysis', requirePanelAuth, (req: AuthedRequest, res) => {
  const pkgId = req.params.packageId;
  if (!verifyPackageOwnership(pkgId, req.panelAuth!)) {
    res.status(403).json({ error: 'Akses ditolak.' });
    return;
  }

  const questions = db
    .prepare('SELECT id, question_type, prompt, options_json, answer_key_json, weight, order_index FROM questions WHERE package_id = ? ORDER BY order_index ASC, created_at ASC')
    .all(pkgId) as DbQuestionRow[];

  const sessions = db
    .prepare('SELECT id, answers_json, status FROM exam_sessions WHERE package_id = ?')
    .all(pkgId) as DbSessionRow[];

  const rows = buildItemAnalysis(questions, sessions);
  res.json({
    total_participants: sessions.filter((s) => s.status !== 'IN_PROGRESS').length,
    items: rows,
  });
});

// ================= VITE / STATIC FRONTEND BOOTSTRAP =================

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sistem Asesmen Sekolah SMA/SMK berjalan di http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Gagal menjalankan server:', err);
  process.exit(1);
});
