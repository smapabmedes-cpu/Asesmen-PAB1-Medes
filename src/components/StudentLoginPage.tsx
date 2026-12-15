import type { User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  GraduationCap,
  KeyRound,
  Lock,
  LogOut,
  Monitor,
  Play,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { lookupStudentByNisn, startOrResumeStudentExam } from '../services/firestoreCbt';
import type {
  ActiveStudentExamPayload,
  SchoolSettings,
  Student,
  StudentAnswerValue,
} from '../types/cbt';
import { resolveSchoolLogoSrc } from '../utils/formatters';

interface StudentLoginPageProps {
  school: SchoolSettings;
  firebaseUser: User | null;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onStartExam: (sessionToken: string, exam: ActiveStudentExamPayload) => void;
  onOpenPanelAuth: () => void;
}

export const StudentLoginPage: React.FC<StudentLoginPageProps> = ({
  school,
  firebaseUser,
  onGoogleSignIn,
  onGoogleSignOut,
  onStartExam,
  onOpenPanelAuth,
}) => {
  const [nisn, setNisn] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [lookupStudent, setLookupStudent] = useState<Student | null>(null);
  const [participantNumber, setParticipantNumber] = useState<string>('');
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  const [authBusy, setAuthBusy] = useState(false);
  const [submitLoading, setSubmitLoading] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [pendingExam, setPendingExam] = useState<{
    sessionToken: string;
    exam: ActiveStudentExamPayload;
  } | null>(null);

  const isSignedIn = Boolean(firebaseUser && firebaseUser.emailVerified);

  useEffect(() => {
    const trimmed = nisn.trim();
    if (!isSignedIn || trimmed.length < 4) {
      setLookupStudent(null);
      setParticipantNumber('');
      setLookupError(null);
      return;
    }

    const timer = setTimeout(async () => {
      setLookupLoading(true);
      setLookupError(null);
      try {
        const res = await lookupStudentByNisn(trimmed, school.participant_no_template);
        if (!res) {
          setLookupStudent(null);
          setParticipantNumber('');
          setLookupError('NISN tidak terdaftar pada database sekolah.');
        } else {
          setLookupStudent(res.student);
          setParticipantNumber(res.participant_number);
          setLookupError(null);
        }
      } catch (err) {
        setLookupError(
          err instanceof Error
            ? err.message
            : 'Gagal memeriksa NISN ke Cloud Firestore.'
        );
      } finally {
        setLookupLoading(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [nisn, isSignedIn, school.participant_no_template]);

  const handleSwitchAccount = async () => {
    setAuthBusy(true);
    setSubmitError(null);
    try {
      await onGoogleSignOut();
      await onGoogleSignIn();
    } catch {
      // User closed popup
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLoginGoogleClick = async () => {
    setAuthBusy(true);
    setSubmitError(null);
    try {
      await onGoogleSignIn();
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? `Gagal login Google: ${err.message}`
          : 'Popup login Google dibatalkan atau diblokir browser.'
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    if (!firebaseUser || !firebaseUser.emailVerified) {
      setSubmitError('Silakan masuk dengan akun Google terlebih dahulu.');
      return;
    }
    if (!nisn.trim() || !tokenInput.trim()) {
      setSubmitError('Masukkan NISN dan Token Mata Pelajaran terlebih dahulu.');
      return;
    }

    setSubmitLoading(true);
    try {
      const exam = await startOrResumeStudentExam(
        firebaseUser,
        nisn.trim(),
        tokenInput.trim().toUpperCase(),
        school
      );

      // Instant localStorage recovery merge
      const localKey = `cbt_session_${exam.session_id}`;
      try {
        const savedRaw = localStorage.getItem(localKey);
        if (savedRaw) {
          const saved = JSON.parse(savedRaw) as {
            answers?: Record<string, StudentAnswerValue>;
            doubtful?: Record<string, boolean>;
            audio_plays?: Record<string, number>;
            remaining_seconds?: number;
          };
          exam.answers = { ...(exam.answers || {}), ...(saved.answers || {}) };
          exam.doubtful = { ...(exam.doubtful || {}), ...(saved.doubtful || {}) };
          exam.audio_plays = { ...(exam.audio_plays || {}), ...(saved.audio_plays || {}) };
          if (typeof saved.remaining_seconds === 'number' && saved.remaining_seconds > 0) {
            exam.remaining_seconds = Math.min(exam.remaining_seconds, saved.remaining_seconds);
          }
        }
      } catch {
        // Ignore corrupted cache
      }

      setPendingExam({ sessionToken: exam.session_id, exam });
    } catch (err) {
      let msg = err instanceof Error ? err.message : 'Gagal memulai sesi ujian di Cloud Firestore.';
      if (msg.startsWith('{') && msg.includes('Missing or insufficient permissions')) {
        try {
          const parsed = JSON.parse(msg) as { path?: string; operationType?: string };
          if (parsed.path && parsed.path.startsWith('exam_sessions/')) {
            msg =
              'Sesi ujian untuk NISN ini sudah terhubung dengan akun Google lain. Masuk kembali menggunakan akun Google yang pertama kali dipakai, atau minta Admin/Proktor mereset sesi peserta.';
          } else {
            msg =
              'Akses data ujian ditolak oleh aturan keamanan server. Pastikan akun Google sudah terverifikasi dan paket ujian aktif.';
          }
        } catch {
          // Keep original message
        }
      }
      setSubmitError(msg);
    } finally {
      setSubmitLoading(false);
    }
  };

  const handleEnterFullscreenAndStart = async () => {
    if (!pendingExam) return;
    try {
      if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Proceed smoothly if fullscreen blocked in iframe
    }
    onStartExam(pendingExam.sessionToken, pendingExam.exam);
  };

  const logoSrc = resolveSchoolLogoSrc(school.logo_url);

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
      {/* Clean White Top Header matching reference screenshot */}
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3">
        <div className="mx-auto max-w-7xl flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={logoSrc}
              alt={school.school_name}
              referrerPolicy="no-referrer"
              className="h-12 w-12 rounded-lg border border-slate-200 bg-white object-contain p-0.5 shrink-0"
            />
            <div className="min-w-0">
              <div className="font-display text-sm sm:text-base font-bold uppercase tracking-tight text-slate-900 truncate">
                {school.school_name}
              </div>
              <div className="text-xs text-slate-500 truncate">
                CBT — Sistem Asesmen Berbasis Komputer
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {firebaseUser?.email && (
              <span className="hidden md:inline text-xs font-medium text-slate-600">
                {firebaseUser.email}
              </span>
            )}
            <button
              type="button"
              onClick={onOpenPanelAuth}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Lock className="h-4 w-4 text-slate-500" />
              Panel Admin / Guru
            </button>
            {firebaseUser && (
              <button
                type="button"
                disabled={authBusy}
                onClick={handleSwitchAccount}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                <LogOut className="h-4 w-4 text-slate-500" />
                Ganti Akun
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Split Portal Content */}
      <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-6 py-8 sm:py-10 flex items-center justify-center">
        {!pendingExam ? (
          <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* LEFT DARK NAVY PORTAL PANEL */}
            <div className="lg:col-span-5 flex flex-col justify-between rounded-2xl bg-[#0B162C] text-white p-7 sm:p-9">
              <div>
                <p className="text-xs font-bold uppercase tracking-widest text-[#3B82F6]">
                  Portal Peserta Ujian
                </p>
                <h1 className="mt-2.5 font-display text-2xl sm:text-3xl font-bold leading-tight text-white text-balance">
                  {school.portal_title}
                </h1>
                <p className="mt-3 text-sm leading-relaxed text-slate-300">
                  Masukkan NISN untuk memuat data peserta secara otomatis, periksa kesesuaian identitas, lalu masukkan Token Mata Pelajaran yang diberikan oleh pengawas ruang.
                </p>

                <div className="my-7 border-t border-slate-700/80" />

                <div className="space-y-5">
                  <div className="flex items-start gap-3.5">
                    <Monitor className="mt-0.5 h-5 w-5 text-[#3B82F6] shrink-0" />
                    <div>
                      <h2 className="text-sm font-semibold text-white">Mode Layar Penuh Terawasi</h2>
                      <p className="mt-1 text-xs leading-relaxed text-slate-400">
                        Ujian berjalan pada layar penuh. Berpindah tab, membuka pintasan terlarang, atau keluar layar penuh tercatat sebagai pelanggaran.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3.5">
                    <Clock className="mt-0.5 h-5 w-5 text-[#3B82F6] shrink-0" />
                    <div>
                      <h2 className="text-sm font-semibold text-white">Sinkronisasi Waktu &amp; Pengawas</h2>
                      <p className="mt-1 text-xs leading-relaxed text-slate-400">
                        Jawaban tersimpan otomatis setiap 20 detik ke Cloud Firestore, sisa waktu berjalan sesuai jadwal paket, dan terhubung langsung dengan panel pengawas ruang.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3.5">
                    <ShieldCheck className="mt-0.5 h-5 w-5 text-[#3B82F6] shrink-0" />
                    <div>
                      <h2 className="text-sm font-semibold text-white">Integritas Pengerjaan (Maks. 3 Pelanggaran)</h2>
                      <p className="mt-1 text-xs leading-relaxed text-slate-400">
                        Batas pelanggaran maksimal adalah 3 kali sebelum naskah ujian dikunci dan dikumpulkan secara otomatis.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-8 border-t border-slate-700/80 pt-5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-400 uppercase tracking-wide">{school.school_name}</span>
                <button
                  type="button"
                  onClick={onOpenPanelAuth}
                  className="font-semibold text-[#3B82F6] hover:text-blue-300 transition-colors"
                >
                  Akses Panel Admin / Guru
                </button>
              </div>
            </div>

            {/* RIGHT WHITE FORM CARD */}
            <div className="lg:col-span-7 flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-7 sm:p-9">
              <div>
                <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
                  Konfirmasi Data Peserta
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  Pastikan NISN, kelas, jurusan, dan token sesuai dengan kartu ujian.
                </p>

                {!isSignedIn ? (
                  <div className="mt-6 rounded-xl border border-blue-200 bg-blue-50/70 p-6 space-y-4">
                    <div className="space-y-1.5">
                      <h3 className="font-display text-base font-bold text-slate-900">
                        Masuk Akun Google Terlebih Dahulu
                      </h3>
                      <p className="text-xs leading-relaxed text-slate-600">
                        Demi keamanan dan pemulihan sesi otomatis di Cloud Firestore, silakan masuk dengan akun Google sekolah/pribadi (atau akun Belajar.id) sebelum memasukkan NISN.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={handleLoginGoogleClick}
                      className="w-full inline-flex items-center justify-center gap-2.5 rounded-lg bg-[#1D4ED8] px-5 py-3 text-sm font-semibold text-white hover:bg-[#1e40af] disabled:opacity-60 transition-colors"
                    >
                      <UserIcon className="h-4 w-4" />
                      {authBusy ? 'Membuka Login Google...' : 'Masuk dengan Akun Google'}
                    </button>
                    {submitError && (
                      <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                        <span>{submitError}</span>
                      </div>
                    )}
                  </div>
                ) : (
                  <form onSubmit={handleLoginSubmit} className="mt-6 space-y-4">
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3.5 py-2 text-xs text-emerald-900">
                      <span className="truncate">
                        Akun Google aktif: <strong className="font-mono">{firebaseUser?.email}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={handleSwitchAccount}
                        className="font-semibold text-[#1D4ED8] hover:underline shrink-0"
                      >
                        Ganti
                      </button>
                    </div>

                    {/* NISN */}
                    <div>
                      <label htmlFor="nisn-input" className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                        <GraduationCap className="h-4 w-4 text-slate-500" />
                        <span>NISN Peserta</span>
                      </label>
                      <input
                        id="nisn-input"
                        type="text"
                        inputMode="numeric"
                        value={nisn}
                        onChange={(e) => setNisn(e.target.value)}
                        placeholder="Ketik NISN Anda (contoh: 0081234501)..."
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                        required
                      />
                      {lookupLoading && (
                        <p className="mt-1 text-xs text-slate-500">Memuat data peserta dari Firestore...</p>
                      )}
                      {lookupError && (
                        <p className="mt-1 flex items-center gap-1.5 text-xs font-medium text-red-600">
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                          {lookupError}
                        </p>
                      )}
                      {lookupStudent && (
                        <p className="mt-1 text-xs font-medium text-emerald-700">
                          ✓ Terverifikasi · No. Peserta: <span className="font-mono">{participantNumber}</span> · {lookupStudent.room} ({lookupStudent.status})
                        </p>
                      )}
                    </div>

                    {/* Nama Lengkap (auto-populated) */}
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                        <UserIcon className="h-4 w-4 text-slate-500" />
                        <span>Nama Lengkap</span>
                      </label>
                      <input
                        type="text"
                        readOnly
                        value={lookupStudent?.full_name || ''}
                        placeholder="Terisi otomatis setelah memasukkan NISN"
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:outline-none"
                      />
                    </div>

                    {/* Kelas & Jurusan (2 columns) */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700">Kelas</label>
                        <input
                          type="text"
                          readOnly
                          value={lookupStudent?.class_name || ''}
                          placeholder="Contoh: X TKJ 1"
                          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700">Jurusan</label>
                        <input
                          type="text"
                          readOnly
                          value={lookupStudent?.major || ''}
                          placeholder="Contoh: TKJ / OTO"
                          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Token Mata Pelajaran */}
                    <div>
                      <label htmlFor="token-input" className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                        <KeyRound className="h-4 w-4 text-slate-500" />
                        <span>Token Mata Pelajaran</span>
                      </label>
                      <input
                        id="token-input"
                        type="text"
                        value={tokenInput}
                        onChange={(e) => setTokenInput(e.target.value.toUpperCase())}
                        placeholder="Masukkan Token dari Guru Mapel (contoh: ANBK26)"
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-sm uppercase tracking-wider text-slate-900 placeholder:font-sans placeholder:normal-case placeholder:tracking-normal placeholder:text-slate-400 focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                        required
                      />
                    </div>

                    {submitError && (
                      <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 min-w-0 overflow-hidden">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                        <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">{submitError}</span>
                      </div>
                    )}

                    <div className="pt-2">
                      <button
                        type="submit"
                        disabled={submitLoading}
                        className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-3 text-sm font-semibold text-white hover:bg-[#1e40af] disabled:opacity-60 transition-colors"
                      >
                        <Play className="h-4 w-4 fill-current" />
                        {submitLoading ? 'Memverifikasi Sesi...' : 'Mulai Ujian'}
                      </button>
                    </div>
                  </form>
                )}
              </div>

              <div className="mt-8 border-t border-slate-100 pt-4 flex items-center justify-between text-xs text-slate-400">
                <span>Uji Coba: NISN 0081234501 · Token {school.default_token}</span>
                <span>CBT Assessment System</span>
              </div>
            </div>
          </div>
        ) : (
          /* Pre-Exam Fullscreen Confirmation Modal Card */
          <div className="mx-auto w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-7 sm:p-8">
            <div className="flex items-center gap-3 border-b border-slate-200 pb-4">
              <ShieldCheck className="h-7 w-7 text-[#1D4ED8] shrink-0" />
              <div>
                <h1 className="font-display text-xl font-bold text-slate-900">
                  Konfirmasi Akhir &amp; Masuk Layar Penuh
                </h1>
                <p className="text-xs text-slate-500">
                  Periksa paket mata pelajaran dan waktu sebelum timer ujian dimulai.
                </p>
              </div>
            </div>

            <dl className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div className="rounded-lg bg-slate-50 p-3.5 border border-slate-200">
                <dt className="text-xs text-slate-500">Nama Peserta</dt>
                <dd className="mt-0.5 font-semibold text-slate-900">{pendingExam.exam.student.full_name}</dd>
              </div>
              <div className="rounded-lg bg-slate-50 p-3.5 border border-slate-200">
                <dt className="text-xs text-slate-500">NISN / Nomor Peserta</dt>
                <dd className="mt-0.5 font-mono font-semibold text-slate-900">
                  {pendingExam.exam.student.nisn} · {pendingExam.exam.participant_number}
                </dd>
              </div>
              <div className="rounded-lg bg-slate-50 p-3.5 border border-slate-200">
                <dt className="text-xs text-slate-500">Mata Pelajaran</dt>
                <dd className="mt-0.5 font-semibold text-slate-900">{pendingExam.exam.exam_package.subject}</dd>
              </div>
              <div className="rounded-lg bg-slate-50 p-3.5 border border-slate-200">
                <dt className="text-xs text-slate-500">Jumlah Soal &amp; Sisa Waktu</dt>
                <dd className="mt-0.5 font-mono font-semibold text-[#1D4ED8]">
                  {pendingExam.exam.questions.length} Soal · {Math.ceil(pendingExam.exam.remaining_seconds / 60)} Menit
                </dd>
              </div>
            </dl>

            <div className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs leading-relaxed text-amber-950">
              <p className="font-semibold">Perhatian Sistem Anti-Kecurangan:</p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4">
                <li>Ujian berjalan dalam mode <strong>Layar Penuh (Fullscreen)</strong>.</li>
                <li>Keluar layar penuh atau berpindah tab tercatat sebagai pelanggaran (maksimal <strong>3 kali</strong> sebelum diskualifikasi otomatis).</li>
              </ul>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setPendingExam(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Kembali
              </button>
              <button
                type="button"
                onClick={handleEnterFullscreenAndStart}
                className="inline-flex items-center gap-2 rounded-lg bg-[#16A34A] px-6 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 transition-colors"
              >
                <CheckCircle2 className="h-4 w-4" />
                Mulai Mengerjakan Sekarang
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
