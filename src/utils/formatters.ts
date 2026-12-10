import type { ExamSessionRecord } from '../types/cbt';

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

export function isSafeDisplayUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('/api/uploads/') || trimmed.startsWith('/src/assets/')) {
    return !trimmed.includes('..');
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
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
  authToken: string,
  filename = 'Rekap_Nilai_CBT.xlsx'
) {
  const res = await fetch('/api/results/export-excel', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${authToken}`,
    },
    body: JSON.stringify({ sessions }),
  });
  if (!res.ok) return;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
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

export async function readJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T> {
  const ct = res.headers.get('content-type') || '';
  if (!ct.toLowerCase().includes('application/json')) {
    throw new Error(
      `Server API tidak mengembalikan JSON (HTTP ${res.status}). Pastikan layanan backend /api aktif.`
    );
  }
  return (await res.json()) as T;
}

