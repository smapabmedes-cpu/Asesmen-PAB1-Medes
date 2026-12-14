import mammoth from 'mammoth';
import { readSheet } from 'read-excel-file/browser';
import writeXlsxFile from 'write-excel-file/browser';
import type {
  ExamSessionRecord,
  ImportedQuestionDraft,
  QuestionType,
} from '../types/cbt';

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

async function readSpreadsheetFileRows(file: File): Promise<Array<Record<string, string>>> {
  const isCsv = file.name.toLowerCase().endsWith('.csv');
  let matrix: unknown[][];
  if (isCsv) {
    const text = await file.text();
    matrix = parseCsvLines(text);
  } else {
    matrix = await readSheet(file);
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

function getColumnValue(row: Record<string, string>, ...names: string[]): string {
  for (const key of Object.keys(row)) {
    const norm = key.trim().toLowerCase().replace(/[\s_-]+/g, '');
    for (const n of names) {
      if (norm === n.toLowerCase().replace(/[\s_-]+/g, '')) {
        return String(row[key] ?? '').trim();
      }
    }
  }
  return '';
}

export async function parseQuestionsFromFile(file: File): Promise<ImportedQuestionDraft[]> {
  if (file.name.toLowerCase().endsWith('.docx')) {
    const arrayBuffer = await file.arrayBuffer();
    const result = await mammoth.extractRawText({ arrayBuffer });
    const rawText = result.value || '';
    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    const blocks: string[][] = [];
    let current: string[] = [];
    let started = false;

    for (const line of lines) {
      if (/^(\d+[.)]|\[SOAL\])\s+/i.test(line)) {
        if (started && current.length > 0) blocks.push(current);
        current = [line.replace(/^(\d+[.)]|\[SOAL\])\s+/i, '').trim()];
        started = true;
      } else if (started) {
        current.push(line);
      }
    }
    if (started && current.length > 0) blocks.push(current);

    // Fallback for unnumbered Word documents (e.g., question text followed directly by A..E options)
    if (blocks.length === 0 && lines.length > 0) {
      let unnumbered: string[] = [];
      let optionCount = 0;
      let sawTrailingMeta = false;
      for (const line of lines) {
        const isOpt = /^([A-E])[.)]\s+(.+)$/i.test(line);
        const isMeta = /^(Tipe|Kunci|Bobot)\s*:/i.test(line);
        if (isOpt) {
          optionCount++;
          sawTrailingMeta = false;
          unnumbered.push(line);
        } else if (isMeta) {
          sawTrailingMeta = true;
          unnumbered.push(line);
        } else {
          if (optionCount >= 2 || sawTrailingMeta) {
            if (unnumbered.length > 0) blocks.push(unnumbered);
            unnumbered = [line];
            optionCount = 0;
            sawTrailingMeta = false;
          } else {
            unnumbered.push(line);
          }
        }
      }
      if (unnumbered.length > 0) blocks.push(unnumbered);
    }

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
        if (optItems.length === 0) promptLines.push(line);
        else optItems[optItems.length - 1].text += ` ${line}`;
      }

      const prompt = promptLines.join('\n').trim();
      if (!prompt) continue;

      if (qType === 'PG_BIASA') {
        const explicit = kunciRaw.toUpperCase().replace(/[^A-E]/g, '').slice(0, 1);
        const hasValidExplicit = Boolean(explicit && optItems.some((o) => o.key === explicit));
        const valid = optItems.length >= 2;
        drafts.push({
          question_type: qType,
          prompt,
          options: { items: optItems },
          answer_key: { correct: hasValidExplicit ? explicit : optItems[0]?.key || 'A' },
          weight,
          audio_max_plays: 2,
          valid,
          key_configured: hasValidExplicit,
          error: valid ? undefined : 'Pastikan minimal tersedia 2 pilihan jawaban (A, B, ...).',
        });
      } else if (qType === 'PG_KOMPLEKS') {
        const explicit = [
          ...new Set(
            kunciRaw
              .toUpperCase()
              .split(/[,;\s]+/)
              .filter((k) => ['A', 'B', 'C', 'D', 'E'].includes(k) && optItems.some((o) => o.key === k))
          ),
        ];
        const valid = optItems.length >= 2;
        drafts.push({
          question_type: qType,
          prompt,
          options: { items: optItems },
          answer_key: { correct: explicit.length > 0 ? explicit : [optItems[0]?.key || 'A'] },
          weight,
          audio_max_plays: 2,
          valid,
          key_configured: explicit.length > 0,
          error: valid ? undefined : 'Pastikan minimal tersedia 2 pilihan jawaban (A, B, ...).',
        });
      } else if (qType === 'BENAR_SALAH') {
        const statements = optItems.map((o, idx) => ({ id: `s${idx + 1}`, text: o.text }));
        const tokens = kunciRaw.toUpperCase().split(/[,;\s]+/).filter(Boolean);
        const correctMap: Record<string, 'BENAR' | 'SALAH'> = {};
        let hasAllExplicit = statements.length >= 1;
        statements.forEach((st, idx) => {
          const t = tokens[idx];
          if (t === 'B' || t === 'BENAR') correctMap[st.id] = 'BENAR';
          else if (t === 'S' || t === 'SALAH') correctMap[st.id] = 'SALAH';
          else {
            correctMap[st.id] = 'BENAR';
            hasAllExplicit = false;
          }
        });
        const valid = statements.length >= 1;
        drafts.push({
          question_type: qType,
          prompt,
          options: { statements },
          answer_key: { correct: correctMap },
          weight,
          audio_max_plays: 2,
          valid,
          key_configured: hasAllExplicit,
          error: valid ? undefined : 'Minimal harus ada 1 pernyataan (A., B., ...).',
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
          key_configured: true,
          error: valid ? undefined : 'Format Menjodohkan: A. Premis | Pasangan',
        });
      }
    }
    return drafts;
  }

  const rows = await readSpreadsheetFileRows(file);
  return rows.map((row) => {
    const qType = normalizeQuestionType(getColumnValue(row, 'Tipe', 'TipeSoal', 'Type', 'Jenis'));
    const prompt = getColumnValue(row, 'Pertanyaan', 'Soal', 'Prompt', 'Question');
    const optA = getColumnValue(row, 'OpsiA', 'Opsi_A', 'A', 'PilihanA');
    const optB = getColumnValue(row, 'OpsiB', 'Opsi_B', 'B', 'PilihanB');
    const optC = getColumnValue(row, 'OpsiC', 'Opsi_C', 'C', 'PilihanC');
    const optD = getColumnValue(row, 'OpsiD', 'Opsi_D', 'D', 'PilihanD');
    const optE = getColumnValue(row, 'OpsiE', 'Opsi_E', 'E', 'PilihanE');
    const kunci = getColumnValue(row, 'Kunci', 'Jawaban', 'Key', 'KunciJawaban');
    const bobotRaw = parseFloat(getColumnValue(row, 'Bobot', 'Weight', 'Skor') || '1');
    const weight = Number.isFinite(bobotRaw) && bobotRaw > 0 ? bobotRaw : 1;
    const maxPlaysRaw = parseInt(getColumnValue(row, 'AudioMaxPutar', 'Audio_Max_Putar', 'MaxPutar') || '2', 10);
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
      if (rawOpts.length < 2 || !correct || !rawOpts.some((o) => o.key === correct)) {
        return {
          question_type: qType,
          prompt,
          options: { items: rawOpts },
          answer_key: { correct: rawOpts[0]?.key || 'A' },
          weight,
          audio_max_plays,
          valid: false,
          error: 'Minimal 2 opsi dan kunci jawaban A-E yang sesuai.',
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
      const correctArr = [
        ...new Set(
          kunci
            .toUpperCase()
            .split(/[,;\s]+/)
            .map((s) => s.trim())
            .filter((s) => ['A', 'B', 'C', 'D', 'E'].includes(s) && rawOpts.some((o) => o.key === s))
        ),
      ];
      if (rawOpts.length < 2 || correctArr.length === 0) {
        return {
          question_type: qType,
          prompt,
          options: { items: rawOpts },
          answer_key: { correct: [] },
          weight,
          audio_max_plays,
          valid: false,
          error: 'PG Kompleks butuh minimal 2 opsi dan kunci misal "A,C".',
        };
      }
      return {
        question_type: qType,
        prompt,
        options: { items: rawOpts },
        answer_key: { correct: correctArr },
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
        if (val === 'BENAR' || val === 'SALAH') correctMap[st.id] = val;
        else hasInvalid = true;
      });
      return {
        question_type: qType,
        prompt,
        options: { statements },
        answer_key: { correct: correctMap },
        weight,
        audio_max_plays,
        valid: !hasInvalid,
        error: hasInvalid ? 'Benar/Salah butuh pernyataan di Opsi_A..E dan Kunci "B,S,B".' : undefined,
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
    return {
      question_type: qType,
      prompt,
      options: { premises, matches },
      answer_key: { correct: correctMap },
      weight,
      audio_max_plays,
      valid: premises.length >= 2 && !pairError,
      error: premises.length < 2 || pairError ? 'Format Menjodohkan: "Premis | Pasangan".' : undefined,
    };
  });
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

export async function parseStudentsFromFile(file: File): Promise<ImportedStudentDraft[]> {
  const rows = await readSpreadsheetFileRows(file);
  const out: ImportedStudentDraft[] = [];
  for (const row of rows) {
    const nisn = getColumnValue(row, 'NISN', 'NoInduk', 'IdPeserta').replace(/[^a-zA-Z0-9_-]/g, '');
    const full_name = getColumnValue(row, 'Nama', 'NamaLengkap', 'Name', 'NamaSiswa');
    if (!nisn || nisn.length < 4 || !full_name) continue;
    const grade_level = (getColumnValue(row, 'Tingkat', 'Grade', 'Jenjang') || 'X').toUpperCase();
    const major = (getColumnValue(row, 'Jurusan', 'Major', 'KompetensiKeahlian') || 'UMUM').toUpperCase();
    const class_name = getColumnValue(row, 'Kelas', 'Class', 'Rombel') || `${grade_level} ${major} 1`;
    const room = getColumnValue(row, 'Ruang', 'Room', 'RuangUjian') || 'Ruang CBT 01';
    const session_shift = getColumnValue(row, 'Sesi', 'Session', 'Shift') || 'Sesi 1';
    out.push({ nisn, full_name, grade_level, major, class_name, room, session_shift });
  }
  return out;
}

export interface ImportedTeacherDraft {
  nip: string;
  name_with_title: string;
  subject: string;
  email: string;
  pin_code: string;
  allow_image_upload: boolean;
}

export async function parseTeachersFromFile(file: File): Promise<ImportedTeacherDraft[]> {
  const rows = await readSpreadsheetFileRows(file);
  const out: ImportedTeacherDraft[] = [];
  for (const row of rows) {
    const nip = getColumnValue(row, 'NIP', 'KodeGuru', 'Kode');
    const name_with_title = getColumnValue(row, 'Nama', 'NamaGuru', 'NamaLengkapGelar', 'NamaLengkap');
    const subject = getColumnValue(row, 'Mapel', 'MataPelajaran', 'Subject');
    const email = getColumnValue(row, 'Email', 'EmailGoogle', 'GoogleEmail').toLowerCase();
    const pin_code = getColumnValue(row, 'PIN', 'PINLogin', 'PINLoginGuru') || '123456';
    const allowRaw = getColumnValue(row, 'IzinGambar', 'IzinSisipGambar', 'AllowImage').toLowerCase();
    const allow_image_upload = ['1', 'ya', 'yes', 'true', 'aktif'].includes(allowRaw);
    if (!nip || !name_with_title || !subject) continue;
    out.push({ nip, name_with_title, subject, email, pin_code, allow_image_upload });
  }
  return out;
}

export async function downloadQuestionTemplateExcel(): Promise<void> {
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

  await writeXlsxFile(rows, {
    sheet: 'Template_Soal_CBT',
  }).toFile('Template_Import_Soal_CBT_ANBK.xlsx');
}

export async function downloadResultsExcel(
  sessions: ExamSessionRecord[],
  filename = 'Rekap_Nilai_CBT.xlsx'
): Promise<void> {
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

  await writeXlsxFile([header, ...dataRows], {
    sheet: 'Rekap Nilai',
  }).toFile(filename);
}

export async function downloadTeachersExcel(
  teachers: Array<{
    nip: string;
    name_with_title: string;
    subject: string;
    email?: string;
    pin_code?: string;
    allow_image_upload: boolean;
  }>
): Promise<void> {
  const header = [
    { value: 'No', fontWeight: 'bold' as const },
    { value: 'NIP / Kode Guru', fontWeight: 'bold' as const },
    { value: 'Nama Lengkap & Gelar', fontWeight: 'bold' as const },
    { value: 'Mata Pelajaran', fontWeight: 'bold' as const },
    { value: 'Email Google Guru', fontWeight: 'bold' as const },
    { value: 'PIN Login', fontWeight: 'bold' as const },
    { value: 'Izin Sisip Gambar', fontWeight: 'bold' as const },
  ];

  const rows = teachers.map((t, idx) => [
    { value: idx + 1 },
    { value: t.nip },
    { value: t.name_with_title },
    { value: t.subject },
    { value: t.email || '-' },
    { value: t.pin_code || '-' },
    { value: t.allow_image_upload ? 'Aktif' : 'Nonaktif' },
  ]);

  await writeXlsxFile([header, ...rows], {
    sheet: 'Daftar Guru',
  }).toFile('Daftar_Guru_CBT.xlsx');
}

function escapeXmlText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32Bytes(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStoredZip(entries: Array<{ name: string; content: string }>): Blob {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = encoder.encode(entry.content);
    const crc = crc32Bytes(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, dataBytes);
    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  let centralSize = 0;
  for (const part of centralParts) centralSize += part.length;

  const endRecord = new Uint8Array(22);
  const ev = new DataView(endRecord.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const blobParts: BlobPart[] = [
    ...localParts.map((u) => new Uint8Array(u)),
    ...centralParts.map((u) => new Uint8Array(u)),
    new Uint8Array(endRecord),
  ];

  return new Blob(blobParts, {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

export async function downloadQuestionTemplateDocx(): Promise<void> {
  const paragraphs: Array<{ text: string; bold?: boolean }> = [
    { text: 'TEMPLATE NASKAH SOAL WORD (.DOCX) — CBT SEKOLAH', bold: true },
    {
      text: 'Petunjuk: Cukup tuliskan nomor soal, naskah pertanyaan, dan pilihan jawaban (A–E). Kunci jawaban dan bobot nilai dapat langsung diatur setelah file diunggah.',
    },
    { text: '' },
    {
      text: '1. Komponen mesin yang berfungsi mengubah gerakan naik turun piston menjadi gerakan berputar adalah ....',
      bold: true,
    },
    { text: 'A. Katup' },
    { text: 'B. Poros nok' },
    { text: 'C. Poros engkol' },
    { text: 'D. Busi' },
    { text: 'E. Radiator' },
    { text: '' },
    {
      text: '2. Jika diketahui persamaan linear $2x + 4 = 10$, maka nilai $x$ adalah ....',
      bold: true,
    },
    { text: 'A. $2$' },
    { text: 'B. $3$' },
    { text: 'C. $4$' },
    { text: 'D. $5$' },
    { text: 'E. $6$' },
    { text: '' },
    {
      text: '3. Manakah besaran pokok berikut beserta satuannya dalam Sistem Internasional (SI) yang paling tepat?',
      bold: true,
    },
    { text: 'A. Massa (kg), Panjang (m), Waktu (s)' },
    { text: 'B. Kecepatan (m/s), Gaya (N), Energi (J)' },
    { text: 'C. Tekanan (Pa), Volume (m^3), Massa Jenis (kg/m^3)' },
    { text: 'D. Usaha (J), Daya (W), Momentum (kg.m/s)' },
    { text: 'E. Percepatan (m/s^2), Muatan Listrik (C), Hambatan (Ohm)' },
  ];

  const bodyXml = paragraphs
    .map((p) => {
      if (!p.text) return '<w:p/>';
      const rPr = p.bold ? '<w:rPr><w:b/></w:rPr>' : '';
      return `<w:p><w:r>${rPr}<w:t xml:space="preserve">${escapeXmlText(p.text)}</w:t></w:r></w:p>`;
    })
    .join('');

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>';

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>';

  const docRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>';

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${bodyXml}<w:sectPr/></w:body></w:document>`;

  const blob = buildStoredZip([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'word/_rels/document.xml.rels', content: docRelsXml },
    { name: 'word/document.xml', content: documentXml },
  ]);

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'Template_Import_Soal_CBT_ANBK.docx';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
