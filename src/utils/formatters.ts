import type { ExamSessionRecord } from '../types/cbt';
import { downloadResultsExcel } from './clientImporter';

export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) {
    return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  }
  return `${pad(mins)}:${pad(secs)}`;
}

export function formatWibDateTime(str: string | null | undefined): string {
  if (!str) return '-';
  const clean = str.trim();
  const normalized =
    /[Zz]$/.test(clean) || /[+-]\d{2}:\d{2}$/.test(clean)
      ? clean
      : `${clean.replace(' ', 'T')}${clean.length === 16 ? ':00' : ''}+07:00`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return str;
  return (
    new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d) + ' WIB'
  );
}

export const DEFAULT_SCHOOL_LOGO_URL = '/src/assets/images/school_emblem_logo_1796796355286.jpg';

const SAFE_DATA_IMAGE_REGEX = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

export function isSafeDisplayUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('/src/assets/') || trimmed.startsWith('/assets/')) {
    return !trimmed.includes('..');
  }
  if (SAFE_DATA_IMAGE_REGEX.test(trimmed)) {
    return trimmed.length <= 200000;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function resolveSchoolLogoSrc(url: string | null | undefined): string {
  return isSafeDisplayUrl(url) ? (url as string).trim() : DEFAULT_SCHOOL_LOGO_URL;
}

async function compressImageWithCandidates(
  file: File,
  candidates: Array<{ maxDim: number; mime: 'image/png' | 'image/webp' | 'image/jpeg'; quality?: number }>
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Berkas harus berupa gambar (PNG, JPG, WebP, GIF, atau SVG).');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('Ukuran berkas gambar maksimal 10 MB.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membaca berkas gambar. Pastikan file tidak rusak.'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width || 256;
    const srcH = img.naturalHeight || img.height || 256;

    for (const c of candidates) {
      const scale = Math.min(1, c.maxDim / Math.max(srcW, srcH));
      const targetW = Math.max(1, Math.round(srcW * scale));
      const targetH = Math.max(1, Math.round(srcH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Browser tidak mendukung pemrosesan gambar kanvas.');
      }
      if (c.mime === 'image/jpeg') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
      } else {
        ctx.clearRect(0, 0, targetW, targetH);
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const dataUrl =
        c.quality !== undefined ? canvas.toDataURL(c.mime, c.quality) : canvas.toDataURL(c.mime);
      if (SAFE_DATA_IMAGE_REGEX.test(dataUrl) && dataUrl.length <= 180000) {
        return dataUrl;
      }
    }

    throw new Error('Ukuran gambar masih terlalu besar setelah dikompresi. Gunakan gambar lain yang lebih ringan.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function compressLogoFileToDataUrl(file: File): Promise<string> {
  return compressImageWithCandidates(file, [
    { maxDim: 256, mime: 'image/webp', quality: 0.9 },
    { maxDim: 256, mime: 'image/png' },
    { maxDim: 220, mime: 'image/webp', quality: 0.82 },
    { maxDim: 180, mime: 'image/webp', quality: 0.75 },
    { maxDim: 160, mime: 'image/jpeg', quality: 0.78 },
  ]);
}

export async function compressQuestionImageFileToDataUrl(file: File): Promise<string> {
  return compressImageWithCandidates(file, [
    { maxDim: 800, mime: 'image/webp', quality: 0.86 },
    { maxDim: 720, mime: 'image/webp', quality: 0.78 },
    { maxDim: 640, mime: 'image/jpeg', quality: 0.82 },
    { maxDim: 560, mime: 'image/webp', quality: 0.72 },
    { maxDim: 480, mime: 'image/jpeg', quality: 0.74 },
  ]);
}

export function formatParticipantNumberClient(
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

export async function exportResultsToExcel(
  sessions: ExamSessionRecord[],
  _authToken: string,
  filename = 'Rekap_Nilai_CBT.xlsx'
) {
  await downloadResultsExcel(sessions, filename);
}

export function exportResultsToCsv(sessions: ExamSessionRecord[], filename = 'Rekap_Nilai_CBT.csv') {
  const headers = ['No', 'NISN', 'Nama_Peserta', 'Kelas', 'Jurusan', 'Ruang', 'Mapel', 'Status', 'Pelanggaran', 'Benar', 'Total_Soal', 'Nilai_Akhir'];
  const lines = [headers.join(',')];
  sessions.forEach((s, idx) => {
    const vals = [
      idx + 1,
      `"${s.nisn}"`,
      `"${s.student_name.replace(/"/g, '""')}"`,
      `"${s.class_name}"`,
      `"${s.major}"`,
      `"${s.room}"`,
      `"${(s.subject || '').replace(/"/g, '""')}"`,
      s.status,
      s.violations,
      s.correct_count ?? 0,
      s.total_questions ?? 0,
      s.score ?? 0,
    ];
    lines.push(vals.join(','));
  });
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

