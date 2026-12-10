import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { offsetWibDateTimeLocal } from './security.ts';

function resolveWritableDataDir(): string {
  if (process.env.CBT_DATA_DIR?.trim()) {
    return path.resolve(process.env.CBT_DATA_DIR.trim());
  }
  if (process.env.VERCEL) {
    return '/tmp/cbt-data';
  }
  const localDir = path.resolve(process.cwd(), 'data');
  try {
    fs.mkdirSync(localDir, { recursive: true });
    fs.accessSync(localDir, fs.constants.W_OK);
    return localDir;
  } catch {
    return '/tmp/cbt-data';
  }
}

const DATA_DIR = resolveWritableDataDir();
const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

export { DATA_DIR, UPLOADS_DIR };

const dbPath = path.resolve(DATA_DIR, 'cbt.sqlite');
export const db = new Database(dbPath);

// Enable WAL mode for high concurrency across hundreds of simultaneous student requests
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS school_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      school_name TEXT NOT NULL,
      header_subtitle TEXT NOT NULL,
      portal_title TEXT NOT NULL,
      logo_url TEXT NOT NULL,
      participant_no_template TEXT NOT NULL,
      default_token TEXT NOT NULL,
      default_duration INTEGER NOT NULL DEFAULT 90,
      show_score_to_student INTEGER NOT NULL DEFAULT 1,
      admin_pin_hash TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS teachers (
      id TEXT PRIMARY KEY,
      nip TEXT NOT NULL,
      name_with_title TEXT NOT NULL,
      subject TEXT NOT NULL,
      pin_hash TEXT NOT NULL,
      allow_image_upload INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS students (
      id TEXT PRIMARY KEY,
      nisn TEXT UNIQUE NOT NULL,
      full_name TEXT NOT NULL,
      grade_level TEXT NOT NULL,
      major TEXT NOT NULL,
      class_name TEXT NOT NULL,
      room TEXT NOT NULL DEFAULT 'Belum Diatur',
      session_shift TEXT NOT NULL DEFAULT 'Sesi 1',
      status TEXT NOT NULL DEFAULT 'AKTIF' CHECK (status IN ('AKTIF', 'NONAKTIF')),
      seat_order INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exam_packages (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      subject TEXT NOT NULL,
      target_grade TEXT NOT NULL,
      target_major TEXT NOT NULL,
      token TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 90,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      randomize_questions INTEGER NOT NULL DEFAULT 1,
      randomize_options INTEGER NOT NULL DEFAULT 1,
      teacher_id TEXT REFERENCES teachers(id) ON DELETE SET NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS questions (
      id TEXT PRIMARY KEY,
      package_id TEXT NOT NULL REFERENCES exam_packages(id) ON DELETE CASCADE,
      teacher_id TEXT REFERENCES teachers(id) ON DELETE SET NULL,
      question_type TEXT NOT NULL CHECK (question_type IN ('PG_BIASA', 'PG_KOMPLEKS', 'BENAR_SALAH', 'MENJODOHKAN')),
      prompt TEXT NOT NULL,
      image_url TEXT,
      audio_url TEXT,
      audio_max_plays INTEGER NOT NULL DEFAULT 2,
      options_json TEXT NOT NULL,
      answer_key_json TEXT NOT NULL,
      weight REAL NOT NULL DEFAULT 1.0,
      order_index INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exam_sessions (
      id TEXT PRIMARY KEY,
      package_id TEXT NOT NULL REFERENCES exam_packages(id) ON DELETE CASCADE,
      student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
      nisn TEXT NOT NULL,
      student_name TEXT NOT NULL,
      class_name TEXT NOT NULL,
      major TEXT NOT NULL,
      room TEXT NOT NULL,
      question_order_json TEXT NOT NULL,
      option_order_json TEXT NOT NULL,
      answers_json TEXT NOT NULL DEFAULT '{}',
      doubtful_json TEXT NOT NULL DEFAULT '{}',
      audio_plays_json TEXT NOT NULL DEFAULT '{}',
      violations INTEGER NOT NULL DEFAULT 0,
      violation_logs_json TEXT NOT NULL DEFAULT '[]',
      warning_message TEXT,
      warning_seq INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'IN_PROGRESS' CHECK (status IN ('IN_PROGRESS', 'COMPLETED', 'DISQUALIFIED', 'FORCE_FINISHED')),
      remaining_seconds INTEGER NOT NULL,
      started_at TEXT NOT NULL,
      last_sync_at TEXT NOT NULL,
      finished_at TEXT,
      score REAL,
      max_score REAL,
      correct_count INTEGER,
      total_questions INTEGER,
      UNIQUE(package_id, student_id)
    );

    CREATE INDEX IF NOT EXISTS idx_students_nisn ON students(nisn);
    CREATE INDEX IF NOT EXISTS idx_questions_pkg ON questions(package_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_pkg ON exam_sessions(package_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_status ON exam_sessions(status);
  `);

  const nowIso = new Date().toISOString();

  // Seed initial school settings if not present
  const existingSettings = db.prepare('SELECT id FROM school_settings WHERE id = 1').get();
  if (!existingSettings) {
    db.prepare(`
      INSERT INTO school_settings (
        id, school_name, header_subtitle, portal_title, logo_url,
        participant_no_template, default_token, default_duration,
        show_score_to_student, admin_pin_hash, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      1,
      'SMA / SMK Negeri 1 Nusantara',
      'Asesmen Nasional & Evaluasi Belajar Berbasis Komputer',
      'Sistem Asesmen Sekolah SMA/SMK',
      '/src/assets/images/school_emblem_logo_1796796355286.jpg',
      '{KELAS}-{JURUSAN}-{NO4}',
      'ANBK26',
      90,
      1,
      null,
      nowIso
    );
  }

  // Seed sample students and an AKM exam package only if database is completely fresh
  const studentCount = (db.prepare('SELECT COUNT(*) as c FROM students').get() as { c: number }).c;
  const packageCount = (db.prepare('SELECT COUNT(*) as c FROM exam_packages').get() as { c: number }).c;

  if (studentCount === 0 && packageCount === 0) {
    seedSampleDemoData();
  }
}

export function seedSampleDemoData(): { studentsAdded: number; packagesAdded: number } {
  const nowIso = new Date().toISOString();
  const seedStudents = [
    { nisn: '0081234501', name: 'Ahmad Fauzan Pratama', grade: 'X', major: 'TKJ', cls: 'X TKJ 1', room: 'Ruang CBT 01', shift: 'Sesi 1', seat: 1 },
    { nisn: '0081234502', name: 'Siti Nurhaliza Putri', grade: 'X', major: 'TKJ', cls: 'X TKJ 1', room: 'Ruang CBT 01', shift: 'Sesi 1', seat: 2 },
    { nisn: '0081234503', name: 'Bagas Aditya Nugroho', grade: 'X', major: 'OTO', cls: 'X OTO 1', room: 'Ruang CBT 01', shift: 'Sesi 1', seat: 3 },
    { nisn: '0081234504', name: 'Dewi Anggraini Kusuma', grade: 'XI', major: 'IPA', cls: 'XI IPA 1', room: 'Ruang CBT 02', shift: 'Sesi 1', seat: 4 },
    { nisn: '0081234505', name: 'Rizky Ramadhan Hidayat', grade: 'XI', major: 'IPA', cls: 'XI IPA 2', room: 'Ruang CBT 02', shift: 'Sesi 2', seat: 5 },
    { nisn: '0081234506', name: 'Nadia Permata Sari', grade: 'XII', major: 'RPL', cls: 'XII RPL 1', room: 'Ruang CBT 02', shift: 'Sesi 2', seat: 6 },
  ];

  const insertStudent = db.prepare(`
    INSERT OR IGNORE INTO students (id, nisn, full_name, grade_level, major, class_name, room, session_shift, status, seat_order, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'AKTIF', ?, ?)
  `);

  let studentsAdded = 0;
  for (const s of seedStudents) {
    const info = insertStudent.run(crypto.randomUUID(), s.nisn, s.name, s.grade, s.major, s.cls, s.room, s.shift, s.seat, nowIso);
    studentsAdded += info.changes;
  }

  let packagesAdded = 0;
  const existingPkg = db.prepare('SELECT id FROM exam_packages WHERE code = ?').get('PKT-2026-001');
  if (!existingPkg) {
    const pkgId = crypto.randomUUID();
    const startWib = offsetWibDateTimeLocal(-1);
    const endWib = offsetWibDateTimeLocal(30);

    db.prepare(`
      INSERT INTO exam_packages (
        id, code, title, subject, target_grade, target_major, token,
        duration_minutes, start_time, end_time, randomize_questions,
        randomize_options, teacher_id, is_active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      pkgId,
      'PKT-2026-001',
      'Asesmen Kompetensi Minimum (AKM) — Literasi & Numerasi',
      'AKM Literasi & Numerasi',
      'SEMUA',
      'SEMUA',
      'ANBK26',
      90,
      startWib,
      endWib,
      1,
      1,
      null,
      1,
      nowIso
    );
    packagesAdded = 1;

    const insertQ = db.prepare(`
      INSERT INTO questions (
        id, package_id, teacher_id, question_type, prompt, image_url, audio_url,
        audio_max_plays, options_json, answer_key_json, weight, order_index, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // 1. PG Biasa dengan LaTeX
    insertQ.run(
      crypto.randomUUID(),
      pkgId,
      null,
      'PG_BIASA',
      'Sebuah fungsi kuadrat dimodelkan untuk lintasan peluru uji laboratorium dengan persamaan:\n\n$$f(x) = -2x^2 + 12x - 10$$\n\nNilai maksimum yang dicapai oleh $f(x)$ pada selang bilangan real adalah...',
      null,
      null,
      2,
      JSON.stringify({
        items: [
          { key: 'A', text: '$4$' },
          { key: 'B', text: '$6$' },
          { key: 'C', text: '$8$' },
          { key: 'D', text: '$10$' },
          { key: 'E', text: '$12$' },
        ],
      }),
      JSON.stringify({ correct: 'C' }),
      2,
      1,
      nowIso
    );

    // 2. PG Kompleks
    insertQ.run(
      crypto.randomUUID(),
      pkgId,
      null,
      'PG_KOMPLEKS',
      'Perhatikan penerapan energi terbarukan di lingkungan sekolah SMA/SMK.\n\nBerdasarkan prinsip fisika dasar dan efisiensi energi, manakah pernyataan berikut yang **BENAR**? *(Pilih lebih dari satu jawaban)*',
      null,
      null,
      2,
      JSON.stringify({
        items: [
          { key: 'A', text: 'Panel surya mengonversi energi foton cahaya matahari menjadi energi listrik arus searah (DC).' },
          { key: 'B', text: 'Inverter digunakan untuk mengubah tegangan DC dari panel surya menjadi AC agar kompatibel dengan perangkat laboratorium.' },
          { key: 'C', text: 'Efisiensi panel surya mencapai $100\\%$ apabila dipasang pada sudut kemiringan $90^\\circ$.' },
          { key: 'D', text: 'Daya listrik keluaran memenuhi hubungan $P = V \\times I$.' },
          { key: 'E', text: 'Energi kinetik angin tidak dapat dimanfaatkan karena tidak menghasilkan fluks magnetik.' },
        ],
      }),
      JSON.stringify({ correct: ['A', 'B', 'D'] }),
      3,
      2,
      nowIso
    );

    // 3. Benar / Salah (Tabel Pernyataan)
    insertQ.run(
      crypto.randomUUID(),
      pkgId,
      null,
      'BENAR_SALAH',
      'Seorang peneliti menganalisis data pertumbuhan penduduk dan konsumsi air bersih di sebuah kota industri. Diketahui rasio kebutuhan air bersih adalah $120\\text{ liter/orang/hari}$.\n\nTentukan **Benar** atau **Salah** untuk setiap pernyataan berikut pada tabel:',
      null,
      null,
      2,
      JSON.stringify({
        statements: [
          { id: 's1', text: 'Kebutuhan air bersih untuk $500$ penduduk selama $1$ hari adalah $60.000$ liter.' },
          { id: 's2', text: 'Jika kapasitas tangki cadangan sebesar $30\\text{ m}^3$ ($1\\text{ m}^3 = 1.000$ liter), tangki cukup untuk $300$ orang selama $1$ hari.' },
          { id: 's3', text: 'Dalam $1$ minggu ($7$ hari), $100$ orang memerlukan total $84\\text{ m}^3$ air bersih.' },
        ],
      }),
      JSON.stringify({
        correct: { s1: 'BENAR', s2: 'SALAH', s3: 'BENAR' },
      }),
      3,
      3,
      nowIso
    );

    // 4. Menjodohkan (Matching)
    insertQ.run(
      crypto.randomUUID(),
      pkgId,
      null,
      'MENJODOHKAN',
      'Pasangkan besaran fisika beserta rumus atau satuannya yang sesuai pada kolom sebelah kanan:',
      null,
      null,
      2,
      JSON.stringify({
        premises: [
          { id: 'p1', text: 'Gaya Newton ($F$)' },
          { id: 'p2', text: 'Energi Kinetik ($E_k$)' },
          { id: 'p3', text: 'Hukum Ohm ($V$)' },
          { id: 'p4', text: 'Tekanan Hidrostatis ($P_h$)' },
        ],
        matches: [
          { id: 'm1', text: '$m \\cdot a$' },
          { id: 'm2', text: '$\\frac{1}{2} m v^2$' },
          { id: 'm3', text: '$I \\cdot R$' },
          { id: 'm4', text: '$\\rho \\cdot g \\cdot h$' },
        ],
      }),
      JSON.stringify({
        correct: { p1: 'm1', p2: 'm2', p3: 'm3', p4: 'm4' },
      }),
      4,
      4,
      nowIso
    );

    // 5. PG Biasa (Literasi Teks & Analisis Kritis)
    insertQ.run(
      crypto.randomUUID(),
      pkgId,
      null,
      'PG_BIASA',
      'Bacalah kutipan teks berikut dengan saksama:\n\n"Transformasi digital di sekolah kejuruan tidak hanya bertumpu pada ketersediaan perangkat keras di laboratorium komputer, melainkan juga pada budaya literasi data, keamanan siber peserta didik, dan integrasi evaluasi berbasis komputer yang transparan."\n\nGagasan utama yang paling tepat dari kutipan tersebut adalah...',
      null,
      null,
      2,
      JSON.stringify({
        items: [
          { key: 'A', text: 'Sekolah kejuruan hanya membutuhkan penambahan komputer baru di laboratorium.' },
          { key: 'B', text: 'Keberhasilan transformasi digital bergantung pada perangkat sekaligus budaya literasi dan keamanan siber.' },
          { key: 'C', text: 'Evaluasi berbasis komputer tidak memerlukan pengawasan keamanan siber.' },
          { key: 'D', text: 'Perangkat keras laboratorium merupakan faktor tunggal dalam literasi data.' },
          { key: 'E', text: 'Budaya literasi data hanya relevan bagi guru mata pelajaran informatika.' },
        ],
      }),
      JSON.stringify({ correct: 'B' }),
      2,
      5,
      nowIso
    );
  }
  return { studentsAdded, packagesAdded };
}
