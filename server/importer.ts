import mammoth from 'mammoth';
import { readSheet } from 'read-excel-file/node';
import writeXlsxFile from 'write-excel-file/node';
import type {
  ExamSessionRecord,
  ImportedQuestionDraft,
  QuestionType,
} from '../src/types/cbt.ts';

function normalizeQuestionType(raw: string | undefined): QuestionType {
  const val = (raw || 'PG_BIASA').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (val === 'PG_KOMPLEKS' || val === 'KOMPLEKS' || val === 'PGK') return 'PG_KOMPLEKS';
  if (val === 'BENAR_SALAH' || val === 'BS' || val === 'TRUE_FALSE') return 'BENAR_SALAH';
  if (val === 'MENJODOHKAN' || val === 'MATCHING' || val === 'JODOH') return 'MENJODOHKAN';
  return 'PG_BIASA';
}

function parseCsvLines(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',' || ch === ';') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c.length > 0)) rows.push(row);
  }
  return rows;
}

async function readSpreadsheetRows(buffer: Buffer, isCsv: boolean): Promise<Array<Record<string, string>>> {
  let matrix: unknown[][];
  if (isCsv) {
    matrix = parseCsvLines(buffer.toString('utf8'));
  } else {
    matrix = await readSheet(buffer);
  }

  if (matrix.length < 2) return [];
  const headers = matrix[0].map((h) => String(h ?? '').trim());
  const rows: Array<Record<string, string>> = [];

  for (let i = 1; i < matrix.length; i++) {
    const cells = matrix[i];
    const obj: Record<string, string> = {};
    let hasAny = false;
    headers.forEach((h, colIdx) => {
      if (!h) return;
      const val = cells[colIdx] !== null && cells[colIdx] !== undefined ? String(cells[colIdx]).trim() : '';
      if (val) hasAny = true;
      obj[h] = val;
    });
    if (hasAny) rows.push(obj);
  }

  return rows;
}

export async function parseQuestionsFromSpreadsheet(
  buffer: Buffer,
  isCsv = false
): Promise<ImportedQuestionDraft[]> {
  const rows = await readSpreadsheetRows(buffer, isCsv);

  return rows.map((row) => {
    const getCol = (...names: string[]) => {
      for (const key of Object.keys(row)) {
        const norm = key.trim().toLowerCase().replace(/[\s_-]+/g, '');
        for (const n of names) {
          if (norm === n.toLowerCase().replace(/[\s_-]+/g, '')) {
            return String(row[key] ?? '').trim();
          }
        }
      }
      return '';
    };

    const qType = normalizeQuestionType(getCol('Tipe', 'TipeSoal', 'Type', 'Jenis'));
    const prompt = getCol('Pertanyaan', 'Soal', 'Prompt', 'Question');
    const optA = getCol('OpsiA', 'Opsi_A', 'A', 'PilihanA');
    const optB = getCol('OpsiB', 'Opsi_B', 'B', 'PilihanB');
    const optC = getCol('OpsiC', 'Opsi_C', 'C', 'PilihanC');
    const optD = getCol('OpsiD', 'Opsi_D', 'D', 'PilihanD');
    const optE = getCol('OpsiE', 'Opsi_E', 'E', 'PilihanE');
    const kunci = getCol('Kunci', 'Jawaban', 'Key', 'KunciJawaban');
    const bobotRaw = parseFloat(getCol('Bobot', 'Weight', 'Skor') || '1');
    const weight = Number.isFinite(bobotRaw) && bobotRaw > 0 ? bobotRaw : 1;
    const maxPlaysRaw = parseInt(getCol('AudioMaxPutar', 'Audio_Max_Putar', 'MaxPutar') || '2', 10);
    const audio_max_plays = Number.isFinite(maxPlaysRaw) && maxPlaysRaw > 0 ? maxPlaysRaw : 2;

    const rawOpts = [
      { key: 'A', text: optA },
      { key: 'B', text: optB },
      { key: 'C', text: optC },
      { key: 'D', text: optD },
      { key: 'E', text: optE },
    ].filter((o) => o.text.length > 0);

    if (!prompt) {
      return {
        question_type: qType,
        prompt: '(Kosong)',
        options: { items: [] },
        answer_key: { correct: 'A' },
        weight,
        audio_max_plays,
        valid: false,
        error: 'Kolom Pertanyaan wajib diisi.',
      };
    }

    if (qType === 'PG_BIASA') {
      const correct = kunci.toUpperCase().replace(/[^A-E]/g, '').slice(0, 1);
      if (rawOpts.length < 2) {
        return {
          question_type: qType,
          prompt,
          options: { items: rawOpts },
          answer_key: { correct: 'A' },
          weight,
          audio_max_plays,
          valid: false,
          error: 'Minimal harus ada 2 opsi jawaban (A dan B).',
        };
      }
      if (!correct || !rawOpts.some((o) => o.key === correct)) {
        return {
          question_type: qType,
          prompt,
          options: { items: rawOpts },
          answer_key: { correct: rawOpts[0].key },
          weight,
          audio_max_plays,
          valid: false,
          error: 'Kunci jawaban PG Biasa tidak valid (isi A-E sesuai opsi).',
        };
      }
      return {
        question_type: qType,
        prompt,
        options: { items: rawOpts },
        answer_key: { correct },
        weight,
        audio_max_plays,
        valid: true,
      };
    }

    if (qType === 'PG_KOMPLEKS') {
      const correctArr = kunci
        .toUpperCase()
        .split(/[,;\s]+/)
        .map((s) => s.trim())
        .filter((s) => ['A', 'B', 'C', 'D', 'E'].includes(s) && rawOpts.some((o) => o.key === s));
      const uniqueCorrect = [...new Set(correctArr)];
      if (rawOpts.length < 2 || uniqueCorrect.length === 0) {
        return {
          question_type: qType,
          prompt,
          options: { items: rawOpts },
          answer_key: { correct: [] },
          weight,
          audio_max_plays,
          valid: false,
          error: 'PG Kompleks membutuhkan minimal 2 opsi dan kunci misal "A,C".',
        };
      }
      return {
        question_type: qType,
        prompt,
        options: { items: rawOpts },
        answer_key: { correct: uniqueCorrect },
        weight,
        audio_max_plays,
        valid: true,
      };
    }

    if (qType === 'BENAR_SALAH') {
      const statements = rawOpts.map((o, idx) => ({ id: `s${idx + 1}`, text: o.text }));
      const keyTokens = kunci
        .toUpperCase()
        .split(/[,;\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => (s === 'B' || s === 'BENAR' || s === 'TRUE' ? 'BENAR' : s === 'S' || s === 'SALAH' || s === 'FALSE' ? 'SALAH' : ''));

      const correctMap: Record<string, 'BENAR' | 'SALAH'> = {};
      let hasInvalid = statements.length === 0;
      statements.forEach((st, idx) => {
        const val = keyTokens[idx];
        if (val === 'BENAR' || val === 'SALAH') {
          correctMap[st.id] = val;
        } else {
          hasInvalid = true;
        }
      });

      return {
        question_type: qType,
        prompt,
        options: { statements },
        answer_key: { correct: correctMap },
        weight,
        audio_max_plays,
        valid: !hasInvalid,
        error: hasInvalid
          ? 'Benar/Salah membutuhkan pernyataan di Opsi_A..E dan Kunci misal "B,S,B".'
          : undefined,
      };
    }

    const premises: Array<{ id: string; text: string }> = [];
    const matches: Array<{ id: string; text: string }> = [];
    const correctMap: Record<string, string> = {};
    let pairError = false;

    rawOpts.forEach((o, idx) => {
      const parts = o.text.split('|').map((p) => p.trim());
      if (parts.length >= 2 && parts[0] && parts[1]) {
        const pid = `p${idx + 1}`;
        const mid = `m${idx + 1}`;
        premises.push({ id: pid, text: parts[0] });
        matches.push({ id: mid, text: parts[1] });
        correctMap[pid] = mid;
      } else {
        pairError = true;
      }
    });

    if (premises.length < 2 || pairError) {
      return {
        question_type: qType,
        prompt,
        options: { premises, matches },
        answer_key: { correct: correctMap },
        weight,
        audio_max_plays,
        valid: false,
        error: 'Menjodohkan membutuhkan minimal 2 pasangan format "Premis | Pasangan" pada Opsi_A..E.',
      };
    }

    return {
      question_type: qType,
      prompt,
      options: { premises, matches },
      answer_key: { correct: correctMap },
      weight,
      audio_max_plays,
      valid: true,
    };
  });
}

export async function parseQuestionsFromDocx(buffer: Buffer): Promise<ImportedQuestionDraft[]> {
  const result = await mammoth.extractRawText({ buffer });
  const rawText = result.value || '';
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const blocks: string[][] = [];
  let current: string[] = [];

  for (const line of lines) {
    if (/^(\d+[.)]|\[SOAL\])\s+/i.test(line)) {
      if (current.length > 0) blocks.push(current);
      current = [line.replace(/^(\d+[.)]|\[SOAL\])\s+/i, '').trim()];
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) blocks.push(current);

  const drafts: ImportedQuestionDraft[] = [];

  for (const block of blocks) {
    let qType: QuestionType = 'PG_BIASA';
    let kunciRaw = '';
    let weight = 1;
    const promptLines: string[] = [];
    const optItems: Array<{ key: string; text: string }> = [];

    for (const line of block) {
      const tipeMatch = line.match(/^Tipe\s*:\s*(.+)$/i);
      if (tipeMatch) {
        qType = normalizeQuestionType(tipeMatch[1]);
        continue;
      }
      const kunciMatch = line.match(/^Kunci\s*:\s*(.+)$/i);
      if (kunciMatch) {
        kunciRaw = kunciMatch[1].trim();
        continue;
      }
      const bobotMatch = line.match(/^Bobot\s*:\s*([\d.,]+)$/i);
      if (bobotMatch) {
        const w = parseFloat(bobotMatch[1].replace(',', '.'));
        if (Number.isFinite(w) && w > 0) weight = w;
        continue;
      }
      const optMatch = line.match(/^([A-E])[.)]\s+(.+)$/i);
      if (optMatch) {
        optItems.push({ key: optMatch[1].toUpperCase(), text: optMatch[2].trim() });
        continue;
      }
      if (optItems.length === 0) {
        promptLines.push(line);
      } else {
        optItems[optItems.length - 1].text += ` ${line}`;
      }
    }

    const prompt = promptLines.join('\n').trim();
    if (!prompt) continue;

    if (qType === 'PG_BIASA') {
      const correct = kunciRaw.toUpperCase().replace(/[^A-E]/g, '').slice(0, 1);
      const valid = optItems.length >= 2 && Boolean(correct) && optItems.some((o) => o.key === correct);
      drafts.push({
        question_type: qType,
        prompt,
        options: { items: optItems },
        answer_key: { correct: correct || 'A' },
        weight,
        audio_max_plays: 2,
        valid,
        error: valid ? undefined : 'Pastikan opsi A-E dan baris "Kunci: X" tersedia.',
      });
    } else if (qType === 'PG_KOMPLEKS') {
      const correct = [...new Set(kunciRaw.toUpperCase().split(/[,;\s]+/).filter((k) => ['A', 'B', 'C', 'D', 'E'].includes(k)))];
      const valid = optItems.length >= 2 && correct.length > 0;
      drafts.push({
        question_type: qType,
        prompt,
        options: { items: optItems },
        answer_key: { correct },
        weight,
        audio_max_plays: 2,
        valid,
        error: valid ? undefined : 'Pastikan opsi A-E dan "Kunci: A,C" tersedia.',
      });
    } else if (qType === 'BENAR_SALAH') {
      const statements = optItems.map((o, idx) => ({ id: `s${idx + 1}`, text: o.text }));
      const tokens = kunciRaw.toUpperCase().split(/[,;\s]+/).filter(Boolean);
      const correctMap: Record<string, 'BENAR' | 'SALAH'> = {};
      let valid = statements.length >= 1;
      statements.forEach((st, idx) => {
        const t = tokens[idx];
        if (t === 'B' || t === 'BENAR') correctMap[st.id] = 'BENAR';
        else if (t === 'S' || t === 'SALAH') correctMap[st.id] = 'SALAH';
        else valid = false;
      });
      drafts.push({
        question_type: qType,
        prompt,
        options: { statements },
        answer_key: { correct: correctMap },
        weight,
        audio_max_plays: 2,
        valid,
        error: valid ? undefined : 'Format Benar/Salah: pernyataan di A., B., ... dan Kunci: B,S,...',
      });
    } else {
      const premises: Array<{ id: string; text: string }> = [];
      const matches: Array<{ id: string; text: string }> = [];
      const correctMap: Record<string, string> = {};
      let valid = optItems.length >= 2;
      optItems.forEach((o, idx) => {
        const parts = o.text.split('|').map((p) => p.trim());
        if (parts.length >= 2 && parts[0] && parts[1]) {
          premises.push({ id: `p${idx + 1}`, text: parts[0] });
          matches.push({ id: `m${idx + 1}`, text: parts[1] });
          correctMap[`p${idx + 1}`] = `m${idx + 1}`;
        } else {
          valid = false;
        }
      });
      drafts.push({
        question_type: qType,
        prompt,
        options: { premises, matches },
        answer_key: { correct: correctMap },
        weight,
        audio_max_plays: 2,
        valid,
        error: valid ? undefined : 'Format Menjodohkan: A. Premis | Pasangan',
      });
    }
  }

  return drafts;
}

export interface ImportedStudentDraft {
  nisn: string;
  full_name: string;
  grade_level: string;
  major: string;
  class_name: string;
  room: string;
  session_shift: string;
}

export async function parseStudentsFromSpreadsheet(
  buffer: Buffer,
  isCsv = false
): Promise<ImportedStudentDraft[]> {
  const rows = await readSpreadsheetRows(buffer, isCsv);

  const out: ImportedStudentDraft[] = [];
  for (const row of rows) {
    const getCol = (...names: string[]) => {
      for (const key of Object.keys(row)) {
        const norm = key.trim().toLowerCase().replace(/[\s_-]+/g, '');
        for (const n of names) {
          if (norm === n.toLowerCase().replace(/[\s_-]+/g, '')) {
            return String(row[key] ?? '').trim();
          }
        }
      }
      return '';
    };

    const nisn = getCol('NISN', 'NoInduk', 'IdPeserta');
    const full_name = getCol('Nama', 'NamaLengkap', 'Name', 'NamaSiswa');
    if (!nisn || !full_name) continue;

    const grade_level = getCol('Tingkat', 'Grade', 'Jenjang') || 'X';
    const major = getCol('Jurusan', 'Major', 'KompetensiKeahlian') || 'UMUM';
    const class_name = getCol('Kelas', 'Class', 'Rombel') || `${grade_level} ${major} 1`;
    const room = getCol('Ruang', 'Room', 'RuangUjian') || 'Ruang CBT 01';
    const session_shift = getCol('Sesi', 'Session', 'Shift') || 'Sesi 1';

    out.push({ nisn, full_name, grade_level, major, class_name, room, session_shift });
  }
  return out;
}

export async function buildQuestionTemplateWorkbook(): Promise<Buffer> {
  const rows = [
    [
      { value: 'Tipe', fontWeight: 'bold' as const },
      { value: 'Pertanyaan', fontWeight: 'bold' as const },
      { value: 'Opsi_A', fontWeight: 'bold' as const },
      { value: 'Opsi_B', fontWeight: 'bold' as const },
      { value: 'Opsi_C', fontWeight: 'bold' as const },
      { value: 'Opsi_D', fontWeight: 'bold' as const },
      { value: 'Opsi_E', fontWeight: 'bold' as const },
      { value: 'Kunci', fontWeight: 'bold' as const },
      { value: 'Bobot', fontWeight: 'bold' as const },
      { value: 'Audio_Max_Putar', fontWeight: 'bold' as const },
    ],
    [
      { value: 'PG_BIASA' },
      { value: 'Jika $2x + 4 = 10$, maka nilai $x$ adalah...' },
      { value: '$2$' },
      { value: '$3$' },
      { value: '$4$' },
      { value: '$5$' },
      { value: '$6$' },
      { value: 'B' },
      { value: 2 },
      { value: 2 },
    ],
    [
      { value: 'PG_KOMPLEKS' },
      { value: 'Manakah bilangan prima di bawah ini? (Pilih lebih dari satu)' },
      { value: '$2$' },
      { value: '$4$' },
      { value: '$5$' },
      { value: '$9$' },
      { value: '$11$' },
      { value: 'A,C,E' },
      { value: 3 },
      { value: 2 },
    ],
    [
      { value: 'BENAR_SALAH' },
      { value: 'Evaluasi pernyataan berikut mengenai segitiga siku-siku:' },
      { value: 'Jumlah sudut dalam segitiga adalah $180^\\circ$.' },
      { value: 'Teorema Pythagoras berlaku untuk semua segitiga sembarang.' },
      { value: 'Sisi miring merupakan sisi terpanjang pada segitiga siku-siku.' },
      { value: '' },
      { value: '' },
      { value: 'B,S,B' },
      { value: 3 },
      { value: 2 },
    ],
    [
      { value: 'MENJODOHKAN' },
      { value: 'Pasangkan besaran dengan satuan SI yang tepat:' },
      { value: 'Massa | Kilogram (kg)' },
      { value: 'Waktu | Sekon (s)' },
      { value: 'Arus Listrik | Ampere (A)' },
      { value: '' },
      { value: '' },
      { value: 'AUTO' },
      { value: 4 },
      { value: 2 },
    ],
  ];

  return await writeXlsxFile(rows, { sheet: 'Template_Soal_CBT' }).toBuffer();
}

export async function buildResultsExcelWorkbook(sessions: ExamSessionRecord[]): Promise<Buffer> {
  const header = [
    { value: 'No', fontWeight: 'bold' as const },
    { value: 'NISN', fontWeight: 'bold' as const },
    { value: 'Nama Peserta', fontWeight: 'bold' as const },
    { value: 'Kelas', fontWeight: 'bold' as const },
    { value: 'Jurusan', fontWeight: 'bold' as const },
    { value: 'Ruang', fontWeight: 'bold' as const },
    { value: 'Mata Pelajaran', fontWeight: 'bold' as const },
    { value: 'Status', fontWeight: 'bold' as const },
    { value: 'Pelanggaran', fontWeight: 'bold' as const },
    { value: 'Benar', fontWeight: 'bold' as const },
    { value: 'Total Soal', fontWeight: 'bold' as const },
    { value: 'Nilai Akhir', fontWeight: 'bold' as const },
  ];

  const dataRows = sessions.map((s, idx) => [
    { value: idx + 1 },
    { value: s.nisn },
    { value: s.student_name },
    { value: s.class_name },
    { value: s.major },
    { value: s.room },
    { value: s.subject || '-' },
    {
      value:
        s.status === 'COMPLETED'
          ? 'Selesai'
          : s.status === 'DISQUALIFIED'
            ? 'Diskualifikasi'
            : s.status === 'FORCE_FINISHED'
              ? 'Paksa Selesai'
              : 'Sedang Ujian',
    },
    { value: s.violations },
    { value: s.correct_count ?? 0 },
    { value: s.total_questions ?? 0 },
    { value: s.score ?? 0 },
  ]);

  return await writeXlsxFile([header, ...dataRows], { sheet: 'Rekap Nilai' }).toBuffer();
}

export interface ImportedTeacherDraft {
  nip: string;
  name_with_title: string;
  subject: string;
  pin: string;
  allow_image_upload: boolean;
}

export async function parseTeachersFromSpreadsheet(
  buffer: Buffer,
  isCsv = false
): Promise<ImportedTeacherDraft[]> {
  const rows = await readSpreadsheetRows(buffer, isCsv);
  const out: ImportedTeacherDraft[] = [];

  for (const row of rows) {
    const getCol = (...names: string[]) => {
      for (const key of Object.keys(row)) {
        const norm = key.trim().toLowerCase().replace(/[\s_-]+/g, '');
        for (const n of names) {
          if (norm === n.toLowerCase().replace(/[\s_-]+/g, '')) {
            return String(row[key] ?? '').trim();
          }
        }
      }
      return '';
    };

    const nip = getCol('NIP', 'KodeGuru', 'Kode');
    const name_with_title = getCol('Nama', 'NamaGuru', 'NamaLengkapGelar', 'NamaLengkap');
    const subject = getCol('Mapel', 'MataPelajaran', 'Subject');
    const pin = getCol('PIN', 'PINLogin', 'PINLoginGuru');
    const allowRaw = getCol('IzinGambar', 'IzinSisipGambar', 'AllowImage').toLowerCase();
    const allow_image_upload = ['1', 'ya', 'yes', 'true', 'aktif'].includes(allowRaw);

    if (!nip || !name_with_title || !subject || pin.length < 4) continue;
    out.push({ nip, name_with_title, subject, pin, allow_image_upload });
  }
  return out;
}

export async function buildTeachersExcelWorkbook(
  teachers: Array<{
    nip: string;
    name_with_title: string;
    subject: string;
    allow_image_upload: boolean;
  }>
): Promise<Buffer> {
  const header = [
    { value: 'No', fontWeight: 'bold' as const },
    { value: 'NIP / Kode Guru', fontWeight: 'bold' as const },
    { value: 'Nama Lengkap & Gelar', fontWeight: 'bold' as const },
    { value: 'Mata Pelajaran', fontWeight: 'bold' as const },
    { value: 'Izin Sisip Gambar', fontWeight: 'bold' as const },
  ];

  const rows = teachers.map((t, idx) => [
    { value: idx + 1 },
    { value: t.nip },
    { value: t.name_with_title },
    { value: t.subject },
    { value: t.allow_image_upload ? 'Aktif' : 'Nonaktif' },
  ]);

  return await writeXlsxFile([header, ...rows], { sheet: 'Daftar Guru' }).toBuffer();
}

