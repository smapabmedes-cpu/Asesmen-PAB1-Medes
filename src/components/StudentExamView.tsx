import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Grid,
  LogOut,
  Maximize2,
  ShieldAlert,
  Wifi,
  WifiOff,
  X,
  ZoomIn,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ActiveStudentExamPayload,
  ExamSessionStatus,
  StudentAnswerValue,
  StudentQuestionView,
} from '../types/cbt';
import { playProctorAlarmSound } from '../utils/audioAlert';
import { formatCountdown, isSafeDisplayUrl } from '../utils/formatters';
import { ExamQuestionAudioPlayer } from './ExamQuestionAudioPlayer';
import { MathRichText } from './MathRichText';

interface StudentExamViewProps {
  sessionToken: string;
  initialExam: ActiveStudentExamPayload;
  onExitToLogin: () => void;
}

export const StudentExamView: React.FC<StudentExamViewProps> = ({
  sessionToken,
  initialExam,
  onExitToLogin,
}) => {
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, StudentAnswerValue>>(initialExam.answers || {});
  const [doubtful, setDoubtful] = useState<Record<string, boolean>>(initialExam.doubtful || {});
  const [audioPlays, setAudioPlays] = useState<Record<string, number>>(initialExam.audio_plays || {});
  const [remainingSeconds, setRemainingSeconds] = useState<number>(initialExam.remaining_seconds);
  const [violations, setViolations] = useState<number>(initialExam.violations || 0);
  const [status, setStatus] = useState<ExamSessionStatus>(initialExam.status);
  const [finalResult, setFinalResult] = useState<{
    score: number | null;
    correct_count: number | null;
    total_questions: number | null;
  }>({
    score: initialExam.score,
    correct_count: initialExam.correct_count,
    total_questions: initialExam.total_questions,
  });

  // UI states
  const [fontScale, setFontScale] = useState<'sm' | 'md' | 'lg'>('md');
  const [isOnline, setIsOnline] = useState<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [lastSyncLabel, setLastSyncLabel] = useState<string>('Tersimpan');
  const [gridOpenMobile, setGridOpenMobile] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  // Double confirmation submit modal
  const [submitStep, setSubmitStep] = useState<0 | 1 | 2>(0);
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Proctor / Anti-cheat warning modals
  const [violationModal, setViolationModal] = useState<{ open: boolean; reason: string; count: number }>({
    open: false,
    reason: '',
    count: 0,
  });
  const [proctorAlert, setProctorAlert] = useState<{ open: boolean; message: string }>({
    open: false,
    message: '',
  });
  const lastWarningSeqRef = useRef<number>(initialExam.warning_seq || 0);

  // Refs to read latest state inside intervals/event listeners
  const answersRef = useRef(answers);
  const doubtfulRef = useRef(doubtful);
  const audioPlaysRef = useRef(audioPlays);
  const remainingRef = useRef(remainingSeconds);
  const statusRef = useRef(status);
  const lastViolationTsRef = useRef<number>(0);

  answersRef.current = answers;
  doubtfulRef.current = doubtful;
  audioPlaysRef.current = audioPlays;
  remainingRef.current = remainingSeconds;
  statusRef.current = status;

  const localKey = `cbt_session_${initialExam.session_id}`;

  // Real-time localStorage auto-save
  useEffect(() => {
    if (status !== 'IN_PROGRESS') return;
    try {
      localStorage.setItem(
        localKey,
        JSON.stringify({
          answers,
          doubtful,
          audio_plays: audioPlays,
          remaining_seconds: remainingSeconds,
          updated_at: Date.now(),
        })
      );
    } catch {
      // Ignore storage quota issues
    }
  }, [answers, doubtful, audioPlays, remainingSeconds, status, localKey]);

  // Sync to server helper
  const syncToServer = useCallback(async () => {
    if (statusRef.current !== 'IN_PROGRESS') return;
    try {
      const res = await fetch('/api/exam/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          answers: answersRef.current,
          doubtful: doubtfulRef.current,
          audio_plays: audioPlaysRef.current,
          remaining_seconds: remainingRef.current,
        }),
      });
      if (!res.ok) return;
      const data = await res.json();
      setLastSyncLabel(
        `Sinkron ${new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
      );
      if (data.status && data.status !== 'IN_PROGRESS') {
        setStatus(data.status);
        setFinalResult({
          score: data.score ?? null,
          correct_count: data.correct_count ?? null,
          total_questions: data.total_questions ?? null,
        });
      }
      if (typeof data.warning_seq === 'number' && data.warning_seq > lastWarningSeqRef.current && data.warning_message) {
        lastWarningSeqRef.current = data.warning_seq;
        playProctorAlarmSound(true);
        setProctorAlert({ open: true, message: data.warning_message });
      }
    } catch {
      // Offline - answers remain safe in localStorage
    }
  }, [sessionToken]);

  // Periodic 20-second sync
  useEffect(() => {
    if (status !== 'IN_PROGRESS') return;
    const id = setInterval(() => {
      syncToServer();
    }, 20000);
    return () => clearInterval(id);
  }, [status, syncToServer]);

  // Online / Offline listeners
  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      syncToServer();
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [syncToServer]);

  // Real-time SSE listener for admin proctor warnings & force finish
  useEffect(() => {
    if (status !== 'IN_PROGRESS') return;
    const es = new EventSource(`/api/exam/events?token=${encodeURIComponent(sessionToken)}`);

    es.addEventListener('warning', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as { message: string; warning_seq: number };
        if (data.warning_seq > lastWarningSeqRef.current) {
          lastWarningSeqRef.current = data.warning_seq;
        }
        playProctorAlarmSound(true);
        setProctorAlert({ open: true, message: data.message });
      } catch {
        // Ignore parse error
      }
    });

    es.addEventListener('force_finish', (ev) => {
      try {
        const data = JSON.parse((ev as MessageEvent).data) as {
          status: ExamSessionStatus;
          score: number;
          correct_count: number;
          total_questions: number;
        };
        playProctorAlarmSound(true);
        setStatus(data.status || 'FORCE_FINISHED');
        setFinalResult({
          score: data.score ?? null,
          correct_count: data.correct_count ?? null,
          total_questions: data.total_questions ?? null,
        });
        localStorage.removeItem(localKey);
      } catch {
        setStatus('FORCE_FINISHED');
      }
    });

    return () => es.close();
  }, [sessionToken, status, localKey]);

  // Submit final exam handler
  const handleFinalizeSubmit = useCallback(async () => {
    if (statusRef.current !== 'IN_PROGRESS' || submitting) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/exam/submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          answers: answersRef.current,
          doubtful: doubtfulRef.current,
          audio_plays: audioPlaysRef.current,
        }),
      });
      const data = await res.json();
      setStatus(data.status || 'COMPLETED');
      setFinalResult({
        score: data.score ?? null,
        correct_count: data.correct_count ?? null,
        total_questions: data.total_questions ?? null,
      });
      localStorage.removeItem(localKey);
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    } catch {
      // Retry note
    } finally {
      setSubmitting(false);
      setSubmitStep(0);
    }
  }, [sessionToken, submitting, localKey]);

  // Countdown Timer (1-second tick + auto-submit at 0)
  useEffect(() => {
    if (status !== 'IN_PROGRESS') return;
    const timer = setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          handleFinalizeSubmit();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [status, handleFinalizeSubmit]);

  // Anti-cheat trigger function (debounced 1500ms so simultaneous blur + visibilitychange counts once)
  const triggerViolation = useCallback(
    async (reason: string) => {
      if (statusRef.current !== 'IN_PROGRESS') return;
      const now = Date.now();
      if (now - lastViolationTsRef.current < 1500) return;
      lastViolationTsRef.current = now;

      playProctorAlarmSound(false);
      try {
        const res = await fetch('/api/exam/violation', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessionToken}`,
          },
          body: JSON.stringify({
            reason,
            answers: answersRef.current,
          }),
        });
        const data = await res.json();
        const nextCount = Number(data.violations || 0);
        setViolations(nextCount);
        if (data.status === 'DISQUALIFIED' || nextCount >= 3) {
          playProctorAlarmSound(true);
          setStatus('DISQUALIFIED');
          setFinalResult({
            score: data.score ?? null,
            correct_count: data.correct_count ?? null,
            total_questions: data.total_questions ?? null,
          });
          localStorage.removeItem(localKey);
          setViolationModal({ open: false, reason, count: nextCount });
        } else {
          setViolationModal({ open: true, reason, count: nextCount });
        }
      } catch {
        setViolations((v) => {
          const next = v + 1;
          setViolationModal({ open: true, reason, count: next });
          return next;
        });
      }
    },
    [sessionToken, localKey]
  );

  // Anti-cheat listeners (visibilitychange, blur, fullscreenchange, right-click, copy/paste, DevTools keys)
  useEffect(() => {
    if (status !== 'IN_PROGRESS') return;

    const onVisibility = () => {
      if (document.hidden) {
        triggerViolation('Berpindah tab atau meminimalkan jendela browser');
      }
    };
    const onBlur = () => {
      triggerViolation('Keluar dari fokus jendela ujian');
    };
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) {
        triggerViolation('Keluar dari mode Layar Penuh (Fullscreen)');
      }
    };
    const onContextMenu = (e: MouseEvent) => e.preventDefault();
    const onClipboard = (e: ClipboardEvent) => e.preventDefault();
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'F12' ||
        (e.ctrlKey && e.shiftKey && ['I', 'J', 'C'].includes(e.key.toUpperCase())) ||
        (e.ctrlKey && ['C', 'V', 'X', 'U', 'P'].includes(e.key.toUpperCase()))
      ) {
        e.preventDefault();
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('copy', onClipboard);
    document.addEventListener('cut', onClipboard);
    document.addEventListener('paste', onClipboard);
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('copy', onClipboard);
      document.removeEventListener('cut', onClipboard);
      document.removeEventListener('paste', onClipboard);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [status, triggerViolation]);

  const questions = initialExam.questions;
  const activeQ: StudentQuestionView | undefined = questions[currentIdx];

  const isQuestionAnswered = useCallback(
    (q: StudentQuestionView): boolean => {
      const val = answers[q.id];
      if (val === undefined || val === null) return false;
      if (q.question_type === 'PG_BIASA') return typeof val === 'string' && val.length > 0;
      if (q.question_type === 'PG_KOMPLEKS') return Array.isArray(val) && val.length > 0;
      if (q.question_type === 'BENAR_SALAH') {
        const statements = (q.options as { statements: Array<{ id: string }> }).statements || [];
        const map = (typeof val === 'object' && !Array.isArray(val) ? val : {}) as Record<string, string>;
        return statements.length > 0 && statements.every((s) => map[s.id] === 'BENAR' || map[s.id] === 'SALAH');
      }
      if (q.question_type === 'MENJODOHKAN') {
        const premises = (q.options as { premises: Array<{ id: string }> }).premises || [];
        const map = (typeof val === 'object' && !Array.isArray(val) ? val : {}) as Record<string, string>;
        return premises.length > 0 && premises.every((p) => Boolean(map[p.id]));
      }
      return false;
    },
    [answers]
  );

  const getVisualAnswerCode = (q: StudentQuestionView): string => {
    const val = answers[q.id];
    if (!val) return '';
    if (q.question_type === 'PG_BIASA' && typeof val === 'string') {
      const found = q.visual_option_map?.find((v) => v.originalKey === val);
      return found ? found.visualLabel : val;
    }
    if (q.question_type === 'PG_KOMPLEKS' && Array.isArray(val)) {
      return val.length > 0 ? `${val.length}✓` : '';
    }
    if (isQuestionAnswered(q)) return '✓';
    return '';
  };

  const summaryCounts = useMemo(() => {
    let answered = 0;
    let ragu = 0;
    for (const q of questions) {
      if (doubtful[q.id]) ragu++;
      if (isQuestionAnswered(q)) answered++;
    }
    return {
      answered,
      ragu,
      unanswered: questions.length - answered,
    };
  }, [questions, doubtful, isQuestionAnswered]);

  const handleRegisterAudioPlay = async (questionId: string): Promise<boolean> => {
    try {
      const res = await fetch('/api/exam/audio-play', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ question_id: questionId }),
      });
      if (!res.ok) return false;
      const data = await res.json();
      setAudioPlays((prev) => ({ ...prev, [questionId]: data.count }));
      return true;
    } catch {
      return false;
    }
  };

  const handleReturnFullscreen = async () => {
    setViolationModal((prev) => ({ ...prev, open: false }));
    try {
      if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Ignore if blocked
    }
  };

  // Completed / Disqualified / Force-finished view
  if (status !== 'IN_PROGRESS') {
    const isDisq = status === 'DISQUALIFIED';
    const isForced = status === 'FORCE_FINISHED';
    return (
      <div className="min-h-screen bg-[#F3F4F6] flex items-center justify-center p-4">
        <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-6 sm:p-8 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-slate-100">
            {isDisq ? (
              <ShieldAlert className="h-8 w-8 text-red-600" />
            ) : (
              <CheckCircle2 className="h-8 w-8 text-emerald-600" />
            )}
          </div>

          <h1 className="mt-4 font-display text-2xl font-bold text-slate-900">
            {isDisq
              ? 'Ujian Dihentikan — Diskualifikasi'
              : isForced
                ? 'Ujian Diakhiri Oleh Pengawas'
                : 'Ujian Berhasil Dikumpulkan'}
          </h1>

          <p className="mt-2 text-sm text-slate-600">
            {isDisq
              ? 'Anda telah mencapai batas maksimal 3 kali pelanggaran tata tertib. Seluruh jawaban terakhir Anda telah dikunci dan dikirim ke server.'
              : isForced
                ? 'Pengawas ruang telah mengakhiri sesi ujian secara serentak. Seluruh jawaban tersimpan telah diproses.'
                : 'Terima kasih telah menyelesaikan asesmen dengan jujur. Data jawaban Anda telah tersimpan aman.'}
          </p>

          <dl className="mt-6 grid grid-cols-2 gap-3 text-left text-sm">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <dt className="text-xs text-slate-500">Peserta</dt>
              <dd className="font-semibold text-slate-900">{initialExam.student.full_name}</dd>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <dt className="text-xs text-slate-500">Kelas / NISN</dt>
              <dd className="font-mono font-semibold text-slate-900">
                {initialExam.student.class_name} · {initialExam.student.nisn}
              </dd>
            </div>
            {initialExam.school.show_score_to_student && finalResult.score !== null && (
              <>
                <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
                  <dt className="text-xs text-[#1E3A8A]">Nilai Akhir</dt>
                  <dd className="font-mono text-2xl font-bold text-[#1E3A8A] tabular-nums">
                    {finalResult.score}
                  </dd>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <dt className="text-xs text-slate-500">Soal Benar Tepat</dt>
                  <dd className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                    {finalResult.correct_count ?? 0} / {finalResult.total_questions ?? questions.length}
                  </dd>
                </div>
              </>
            )}
          </dl>

          <button
            type="button"
            onClick={onExitToLogin}
            className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#1E3A8A] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#1e40af]"
          >
            <LogOut className="h-4 w-4" />
            Keluar ke Halaman Login
          </button>
        </div>
      </div>
    );
  }

  const fontClass =
    fontScale === 'sm'
      ? 'text-sm leading-relaxed'
      : fontScale === 'lg'
        ? 'text-lg leading-relaxed'
        : 'text-base leading-relaxed';

  const logoSrc = isSafeDisplayUrl(initialExam.school.logo_url)
    ? initialExam.school.logo_url
    : '/src/assets/images/school_emblem_logo_1796796355286.jpg';

  const isLastQuestion = currentIdx === questions.length - 1;
  const lowTime = remainingSeconds <= 300;

  return (
    <div className="min-h-screen flex flex-col bg-[#F3F4F6] text-slate-900 select-none">
      {/* OFFICIAL ANBK EXAM HEADER */}
      <header className="sticky top-0 z-30 bg-[#1E3A8A] text-white border-b border-blue-950 px-4 sm:px-6 py-2.5">
        <div className="mx-auto max-w-[1440px] flex flex-wrap items-center justify-between gap-3">
          {/* Left: Logo & School Name */}
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={logoSrc}
              alt={initialExam.school.school_name}
              referrerPolicy="no-referrer"
              className="h-9 w-9 rounded bg-white object-contain p-0.5 shrink-0"
            />
            <div className="min-w-0">
              <div className="font-display text-sm font-bold truncate">
                {initialExam.school.school_name}
              </div>
              <div className="text-[11px] text-blue-200 truncate">
                No. Peserta: <span className="font-mono">{initialExam.participant_number}</span>
              </div>
            </div>
          </div>

          {/* Center: Subject & Student Identity */}
          <div className="hidden md:block text-center min-w-0">
            <div className="font-display text-sm font-bold truncate">
              {initialExam.exam_package.subject}
            </div>
            <div className="text-xs text-blue-100 truncate">
              {initialExam.student.full_name} — {initialExam.student.class_name} ({initialExam.student.major})
            </div>
          </div>

          {/* Right: Connection Status, Violation Counter & Countdown Timer */}
          <div className="flex items-center gap-2.5 sm:gap-4 shrink-0">
            <div
              className="hidden sm:flex items-center gap-1.5 text-xs text-blue-100"
              title={lastSyncLabel}
            >
              {isOnline ? (
                <>
                  <Wifi className="h-4 w-4 text-emerald-300" />
                  <span>Online</span>
                </>
              ) : (
                <>
                  <WifiOff className="h-4 w-4 text-amber-300" />
                  <span className="text-amber-200">Offline</span>
                </>
              )}
            </div>

            <div
              className={`rounded-md px-2.5 py-1 text-xs font-semibold tabular-nums ${
                violations > 0 ? 'bg-red-600 text-white' : 'bg-blue-900/80 text-blue-100 border border-blue-700'
              }`}
            >
              Pelanggaran: {violations}/3
            </div>

            <div
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-mono text-sm sm:text-base font-bold tabular-nums ${
                lowTime ? 'bg-red-600 text-white' : 'bg-[#2563EB] text-white border border-blue-400/50'
              }`}
            >
              <Clock className="h-4 w-4" />
              <span>{formatCountdown(remainingSeconds)}</span>
            </div>
          </div>
        </div>
      </header>

      {/* MAIN EXAM WORKSPACE */}
      <div className="flex-1 mx-auto w-full max-w-[1440px] px-4 sm:px-6 py-5 flex flex-col lg:flex-row gap-6">
        {/* LEFT: QUESTION CANVAS */}
        <section className="flex-1 flex flex-col min-w-0">
          {/* Bar Kontrol Soal & Aksesibilitas */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-t-xl border border-b-0 border-slate-200 bg-white px-5 py-3">
            <div className="flex items-center gap-3 text-sm">
              <span className="font-display font-bold text-[#1E3A8A] tabular-nums">
                SOAL NO. {currentIdx + 1}
              </span>
              <span className="text-slate-400">/</span>
              <span className="text-xs font-medium text-slate-600 tabular-nums">
                dari {questions.length} soal
              </span>
              <span className="hidden sm:inline text-slate-300">·</span>
              <span className="hidden sm:inline text-xs font-medium text-slate-600">
                {activeQ && doubtful[activeQ.id]
                  ? 'Status: Ragu-ragu'
                  : activeQ && isQuestionAnswered(activeQ)
                    ? 'Status: Sudah Dijawab'
                    : 'Status: Belum Dijawab'}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5">
                <button
                  type="button"
                  onClick={() => setFontScale('sm')}
                  className={`px-2 py-1 text-xs font-semibold rounded ${
                    fontScale === 'sm' ? 'bg-[#1E3A8A] text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Perkecil ukuran huruf"
                >
                  A-
                </button>
                <button
                  type="button"
                  onClick={() => setFontScale('md')}
                  className={`px-2 py-1 text-xs font-semibold rounded ${
                    fontScale === 'md' ? 'bg-[#1E3A8A] text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Ukuran huruf normal"
                >
                  A
                </button>
                <button
                  type="button"
                  onClick={() => setFontScale('lg')}
                  className={`px-2 py-1 text-xs font-semibold rounded ${
                    fontScale === 'lg' ? 'bg-[#1E3A8A] text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                  title="Perbesar ukuran huruf"
                >
                  A+
                </button>
              </div>

              <button
                type="button"
                onClick={() => setGridOpenMobile(true)}
                className="lg:hidden inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                <Grid className="h-3.5 w-3.5" />
                Daftar Soal
              </button>
            </div>
          </div>

          {/* Question Body */}
          {activeQ && (
            <div className="flex-1 rounded-b-xl border border-slate-200 bg-white p-5 sm:p-7">
              <div className="mb-4 text-xs font-semibold text-slate-500">
                Tipe Soal:{' '}
                <span className="text-[#1E3A8A]">
                  {activeQ.question_type === 'PG_BIASA'
                    ? 'Pilihan Ganda'
                    : activeQ.question_type === 'PG_KOMPLEKS'
                      ? 'Pilihan Ganda Kompleks (Pilih lebih dari satu)'
                      : activeQ.question_type === 'BENAR_SALAH'
                        ? 'Benar / Salah (Tabel Pernyataan)'
                        : 'Menjodohkan'}
                </span>
              </div>

              {/* Audio Listening Player */}
              {activeQ.audio_url && (
                <ExamQuestionAudioPlayer
                  questionId={activeQ.id}
                  audioUrl={activeQ.audio_url}
                  maxPlays={activeQ.audio_max_plays}
                  playedCount={audioPlays[activeQ.id] || 0}
                  onRegisterPlay={handleRegisterAudioPlay}
                />
              )}

              {/* Supporting Image with Lightbox Zoom */}
              {activeQ.image_url && isSafeDisplayUrl(activeQ.image_url) && (
                <div className="mb-5">
                  <button
                    type="button"
                    onClick={() => setLightboxImage(activeQ.image_url)}
                    className="group relative inline-block overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-left"
                  >
                    <img
                      src={activeQ.image_url}
                      alt="Gambar pendukung soal"
                      referrerPolicy="no-referrer"
                      className="max-h-72 w-auto object-contain"
                    />
                    <span className="mt-1 flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 group-hover:text-[#1E3A8A]">
                      <ZoomIn className="h-3.5 w-3.5" />
                      Klik gambar untuk memperbesar
                    </span>
                  </button>
                </div>
              )}

              {/* Prompt Text with LaTeX */}
              <div className={`text-slate-900 ${fontClass}`}>
                <MathRichText text={activeQ.prompt} />
              </div>

              {/* ANSWER OPTIONS BY QUESTION TYPE */}
              <div className={`mt-6 ${fontClass}`}>
                {/* 1. PG BIASA */}
                {activeQ.question_type === 'PG_BIASA' && (
                  <div className="space-y-3">
                    {(activeQ.visual_option_map || []).map((opt) => {
                      const selected = answers[activeQ.id] === opt.originalKey;
                      return (
                        <button
                          key={opt.originalKey}
                          type="button"
                          onClick={() =>
                            setAnswers((prev) => ({ ...prev, [activeQ.id]: opt.originalKey }))
                          }
                          className={`w-full flex items-start gap-3.5 rounded-lg border p-3.5 text-left transition-colors ${
                            selected
                              ? 'border-[#1E3A8A] bg-blue-50/70'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <span
                            className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${
                              selected
                                ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                                : 'border-slate-400 bg-white text-slate-700'
                            }`}
                          >
                            {opt.visualLabel}
                          </span>
                          <span className="flex-1 text-slate-800">
                            <MathRichText text={opt.text} />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* 2. PG KOMPLEKS */}
                {activeQ.question_type === 'PG_KOMPLEKS' && (
                  <div className="space-y-3">
                    {(activeQ.visual_option_map || []).map((opt) => {
                      const currentArr = Array.isArray(answers[activeQ.id])
                        ? (answers[activeQ.id] as string[])
                        : [];
                      const checked = currentArr.includes(opt.originalKey);
                      const toggle = () => {
                        const next = checked
                          ? currentArr.filter((k) => k !== opt.originalKey)
                          : [...currentArr, opt.originalKey];
                        setAnswers((prev) => ({ ...prev, [activeQ.id]: next }));
                      };
                      return (
                        <button
                          key={opt.originalKey}
                          type="button"
                          onClick={toggle}
                          className={`w-full flex items-start gap-3.5 rounded-lg border p-3.5 text-left transition-colors ${
                            checked
                              ? 'border-[#1E3A8A] bg-blue-50/70'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <span
                            className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border ${
                              checked
                                ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                                : 'border-slate-400 bg-white text-transparent'
                            }`}
                          >
                            <Check className="h-4 w-4" />
                          </span>
                          <span className="font-semibold text-slate-500 text-sm mt-0.5">{opt.visualLabel}.</span>
                          <span className="flex-1 text-slate-800">
                            <MathRichText text={opt.text} />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* 3. BENAR / SALAH (TABEL PERNYATAAN) */}
                {activeQ.question_type === 'BENAR_SALAH' && (
                  <div className="overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-slate-100 text-xs font-semibold text-slate-700 border-b border-slate-200">
                        <tr>
                          <th className="py-3 px-4">Pernyataan</th>
                          <th className="py-3 px-4 text-center w-24">Benar</th>
                          <th className="py-3 px-4 text-center w-24">Salah</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {(
                          (activeQ.options as { statements: Array<{ id: string; text: string }> })
                            .statements || []
                        ).map((st) => {
                          const currentMap =
                            answers[activeQ.id] &&
                            typeof answers[activeQ.id] === 'object' &&
                            !Array.isArray(answers[activeQ.id])
                              ? (answers[activeQ.id] as Record<string, 'BENAR' | 'SALAH'>)
                              : {};
                          const val = currentMap[st.id];
                          const setVal = (choice: 'BENAR' | 'SALAH') => {
                            setAnswers((prev) => ({
                              ...prev,
                              [activeQ.id]: { ...currentMap, [st.id]: choice },
                            }));
                          };
                          return (
                            <tr key={st.id} className="hover:bg-slate-50">
                              <td className="py-3.5 px-4 text-slate-800">
                                <MathRichText text={st.text} />
                              </td>
                              <td className="py-3.5 px-4 text-center">
                                <input
                                  type="radio"
                                  name={`bs-${activeQ.id}-${st.id}`}
                                  checked={val === 'BENAR'}
                                  onChange={() => setVal('BENAR')}
                                  className="h-5 w-5 accent-[#1E3A8A] cursor-pointer"
                                  aria-label={`Benar untuk ${st.text}`}
                                />
                              </td>
                              <td className="py-3.5 px-4 text-center">
                                <input
                                  type="radio"
                                  name={`bs-${activeQ.id}-${st.id}`}
                                  checked={val === 'SALAH'}
                                  onChange={() => setVal('SALAH')}
                                  className="h-5 w-5 accent-[#1E3A8A] cursor-pointer"
                                  aria-label={`Salah untuk ${st.text}`}
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* 4. MENJODOHKAN (MATCHING) */}
                {activeQ.question_type === 'MENJODOHKAN' && (
                  <div className="space-y-4">
                    {(() => {
                      const opts = activeQ.options as {
                        premises: Array<{ id: string; text: string }>;
                        matches: Array<{ id: string; text: string }>;
                      };
                      const premises = opts.premises || [];
                      const matches = opts.matches || [];
                      const currentMap =
                        answers[activeQ.id] &&
                        typeof answers[activeQ.id] === 'object' &&
                        !Array.isArray(answers[activeQ.id])
                          ? (answers[activeQ.id] as Record<string, string>)
                          : {};

                      return (
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
                          {/* Left Premises with Pair Selector */}
                          <div className="md:col-span-7 space-y-3">
                            <div className="text-xs font-semibold text-slate-500">
                              Kolom Premis (Pilih pasangan yang sesuai)
                            </div>
                            {premises.map((pr, pIdx) => {
                              const selectedMatchId = currentMap[pr.id] || '';
                              const selectedIdx = matches.findIndex((m) => m.id === selectedMatchId);
                              return (
                                <div
                                  key={pr.id}
                                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5"
                                >
                                  <div className="flex items-start gap-2.5">
                                    <span className="font-mono text-xs font-bold text-[#1E3A8A] mt-0.5">
                                      {pIdx + 1}.
                                    </span>
                                    <div className="text-slate-800">
                                      <MathRichText text={pr.text} />
                                    </div>
                                  </div>
                                  <select
                                    value={selectedMatchId}
                                    onChange={(e) => {
                                      setAnswers((prev) => ({
                                        ...prev,
                                        [activeQ.id]: { ...currentMap, [pr.id]: e.target.value },
                                      }));
                                    }}
                                    className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm font-medium text-slate-900 focus:border-[#2563EB] focus:outline-none min-w-[150px]"
                                  >
                                    <option value="">-- Pilih Pasangan --</option>
                                    {matches.map((m, mIdx) => (
                                      <option key={m.id} value={m.id}>
                                        Pasangan {String.fromCharCode(65 + mIdx)}
                                      </option>
                                    ))}
                                  </select>
                                  {selectedIdx >= 0 && (
                                    <span className="text-xs font-semibold text-[#1E3A8A] sm:hidden">
                                      Terpilih: {String.fromCharCode(65 + selectedIdx)}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          {/* Right Reference Matches (with LaTeX rendered cleanly) */}
                          <div className="md:col-span-5 space-y-3">
                            <div className="text-xs font-semibold text-slate-500">
                              Daftar Pilihan Pasangan
                            </div>
                            <div className="space-y-2.5 rounded-lg border border-blue-200 bg-blue-50/40 p-3.5">
                              {matches.map((m, mIdx) => (
                                <div
                                  key={m.id}
                                  className="flex items-start gap-2.5 rounded-md border border-slate-200 bg-white p-2.5"
                                >
                                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[#1E3A8A] font-mono text-xs font-bold text-white">
                                    {String.fromCharCode(65 + mIdx)}
                                  </span>
                                  <div className="text-sm text-slate-800">
                                    <MathRichText text={m.text} />
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* BOTTOM ANBK 3-BUTTON NAVIGATION */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3.5">
            <button
              type="button"
              disabled={currentIdx === 0}
              onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
              className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1d4ed8] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-500 transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="h-4 w-4" />
              Soal Sebelumnya
            </button>

            <button
              type="button"
              onClick={() => {
                if (!activeQ) return;
                setDoubtful((prev) => ({ ...prev, [activeQ.id]: !prev[activeQ.id] }));
              }}
              className={`inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-bold transition-colors whitespace-nowrap ${
                activeQ && doubtful[activeQ.id]
                  ? 'bg-amber-500 text-slate-950 ring-2 ring-amber-600'
                  : 'bg-[#FACC15] text-slate-950 hover:bg-yellow-400'
              }`}
            >
              <span className="h-3.5 w-3.5 rounded-sm border border-slate-900 bg-white inline-flex items-center justify-center">
                {activeQ && doubtful[activeQ.id] && <Check className="h-3 w-3 text-slate-950" />}
              </span>
              Ragu-ragu
            </button>

            {!isLastQuestion ? (
              <button
                type="button"
                onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}
                className="inline-flex items-center gap-2 rounded-lg bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1d4ed8] transition-colors whitespace-nowrap"
              >
                Soal Berikutnya
                <ArrowRight className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setConfirmChecked(false);
                  setSubmitStep(1);
                }}
                className="inline-flex items-center gap-2 rounded-lg bg-[#16A34A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 transition-colors whitespace-nowrap"
              >
                <Check className="h-4 w-4" />
                Selesai &amp; Kumpulkan
              </button>
            )}
          </div>
        </section>

        {/* RIGHT: ANBK QUESTION GRID SIDEBAR (Desktop) */}
        <aside className="hidden lg:flex w-80 shrink-0 flex-col rounded-xl border border-slate-200 bg-white p-5 self-start sticky top-20">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h2 className="font-display text-sm font-bold text-slate-900">Daftar Nomor Soal</h2>
            <span className="text-xs text-slate-500 tabular-nums">{questions.length} Soal</span>
          </div>

          <div className="mt-3 flex items-center justify-between text-xs text-slate-600 tabular-nums">
            <span>
              Dijawab: <strong className="text-emerald-700">{summaryCounts.answered}</strong>
            </span>
            <span>
              Ragu: <strong className="text-amber-700">{summaryCounts.ragu}</strong>
            </span>
            <span>
              Belum: <strong className="text-slate-900">{summaryCounts.unanswered}</strong>
            </span>
          </div>

          <div className="mt-4 grid grid-cols-5 gap-2">
            {questions.map((q, idx) => {
              const isCurrent = idx === currentIdx;
              const isRagu = Boolean(doubtful[q.id]);
              const isDone = isQuestionAnswered(q);
              const code = getVisualAnswerCode(q);

              let cls = 'border-slate-300 bg-white text-slate-800 hover:border-slate-500';
              if (isRagu) {
                cls = 'border-amber-500 bg-[#FACC15] text-slate-950 font-bold';
              } else if (isDone) {
                cls = 'border-emerald-700 bg-[#16A34A] text-white font-bold';
              }
              if (isCurrent) {
                cls = 'border-slate-950 bg-[#1E3A8A] text-white font-bold ring-2 ring-[#2563EB] ring-offset-1';
              }

              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => setCurrentIdx(idx)}
                  className={`h-11 rounded-md border text-xs tabular-nums flex flex-col items-center justify-center transition-colors ${cls}`}
                >
                  <span>{idx + 1}</span>
                  {code && <span className="text-[10px] leading-none opacity-95">{code}</span>}
                </button>
              );
            })}
          </div>

          <div className="mt-5 border-t border-slate-200 pt-4 space-y-2 text-[11px] text-slate-600">
            <div className="flex items-center gap-2">
              <span className="h-3.5 w-3.5 rounded bg-[#1E3A8A] inline-block" />
              <span>Biru Tua: Soal aktif sedang dibuka</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-3.5 w-3.5 rounded bg-[#16A34A] inline-block" />
              <span>Hijau: Sudah dijawab</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-3.5 w-3.5 rounded bg-[#FACC15] inline-block border border-amber-500" />
              <span>Kuning: Ragu-ragu</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-3.5 w-3.5 rounded bg-white border border-slate-300 inline-block" />
              <span>Putih: Belum dijawab</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setConfirmChecked(false);
              setSubmitStep(1);
            }}
            className="mt-5 w-full rounded-lg border border-emerald-700 bg-emerald-50 py-2.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100 transition-colors"
          >
            Selesai &amp; Kumpulkan Ujian
          </button>
        </aside>
      </div>

      {/* MOBILE / TABLET QUESTION GRID DRAWER */}
      {gridOpenMobile && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 lg:hidden">
          <div className="w-full max-w-md rounded-xl bg-white p-5">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-display font-bold text-slate-900">Daftar Nomor Soal</h3>
              <button
                type="button"
                onClick={() => setGridOpenMobile(false)}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-3 flex justify-between text-xs text-slate-600 tabular-nums">
              <span>Dijawab: {summaryCounts.answered}</span>
              <span>Ragu: {summaryCounts.ragu}</span>
              <span>Belum: {summaryCounts.unanswered}</span>
            </div>
            <div className="mt-4 grid grid-cols-5 gap-2 max-h-72 overflow-y-auto">
              {questions.map((q, idx) => {
                const isCurrent = idx === currentIdx;
                const isRagu = Boolean(doubtful[q.id]);
                const isDone = isQuestionAnswered(q);
                const code = getVisualAnswerCode(q);
                let cls = 'border-slate-300 bg-white text-slate-800';
                if (isRagu) cls = 'border-amber-500 bg-[#FACC15] text-slate-950 font-bold';
                else if (isDone) cls = 'border-emerald-700 bg-[#16A34A] text-white font-bold';
                if (isCurrent) cls = 'border-slate-950 bg-[#1E3A8A] text-white font-bold';
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => {
                      setCurrentIdx(idx);
                      setGridOpenMobile(false);
                    }}
                    className={`h-11 rounded-md border text-xs tabular-nums flex flex-col items-center justify-center ${cls}`}
                  >
                    <span>{idx + 1}</span>
                    {code && <span className="text-[10px] leading-none">{code}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* IMAGE LIGHTBOX ZOOM MODAL */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 flex items-center justify-center p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div className="relative max-w-4xl max-h-[90vh]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxImage(null)}
              className="absolute -top-10 right-0 inline-flex items-center gap-1 rounded bg-white/10 px-3 py-1 text-xs font-medium text-white hover:bg-white/20"
            >
              <X className="h-4 w-4" />
              Tutup Gambar
            </button>
            <img
              src={lightboxImage}
              alt="Perbesaran gambar soal"
              referrerPolicy="no-referrer"
              className="max-h-[85vh] w-auto rounded-lg bg-white object-contain"
            />
          </div>
        </div>
      )}

      {/* DOUBLE CONFIRMATION SUBMIT MODAL */}
      {submitStep > 0 && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 border border-slate-200">
            {submitStep === 1 ? (
              <>
                <h3 className="font-display text-lg font-bold text-slate-900">
                  Konfirmasi Selesai Ujian (1/2)
                </h3>
                <p className="mt-2 text-sm text-slate-600">
                  Periksa kembali ringkasan pengerjaan Anda sebelum melanjutkan pengumpulan:
                </p>
                <div className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                    <div className="text-slate-600">Dijawab</div>
                    <div className="mt-1 font-mono text-lg font-bold text-emerald-700">
                      {summaryCounts.answered}
                    </div>
                  </div>
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
                    <div className="text-slate-600">Ragu-ragu</div>
                    <div className="mt-1 font-mono text-lg font-bold text-amber-700">
                      {summaryCounts.ragu}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div className="text-slate-600">Kosong</div>
                    <div className="mt-1 font-mono text-lg font-bold text-slate-900">
                      {summaryCounts.unanswered}
                    </div>
                  </div>
                </div>
                <div className="mt-6 flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setSubmitStep(0)}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Periksa Lagi
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubmitStep(2)}
                    className="rounded-lg bg-[#1E3A8A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1e40af]"
                  >
                    Lanjut Konfirmasi Akhir
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3 className="font-display text-lg font-bold text-slate-900">
                  Konfirmasi Pengumpulan Akhir (2/2)
                </h3>
                <p className="mt-2 text-sm text-slate-600">
                  Setelah dikumpulkan, Anda tidak dapat mengubah jawaban atau masuk kembali ke ujian ini.
                </p>
                <label className="mt-4 flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmChecked}
                    onChange={(e) => setConfirmChecked(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#16A34A]"
                  />
                  <span>Saya menyatakan telah selesai dan yakin mengumpulkan seluruh jawaban ujian.</span>
                </label>
                <div className="mt-6 flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setSubmitStep(0)}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={!confirmChecked || submitting}
                    onClick={handleFinalizeSubmit}
                    className="rounded-lg bg-[#16A34A] px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {submitting ? 'Mengumpulkan...' : 'Ya, Kumpulkan Sekarang'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ANTI-CHEAT VIOLATION MODAL */}
      {violationModal.open && (
        <div className="fixed inset-0 z-50 bg-red-950/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border-2 border-red-600 bg-white p-6">
            <div className="flex items-center gap-3 text-red-700">
              <AlertTriangle className="h-7 w-7 shrink-0" />
              <h3 className="font-display text-lg font-bold">
                Peringatan Pelanggaran ({violationModal.count}/3)
              </h3>
            </div>
            <p className="mt-3 text-sm text-slate-700">
              Sistem mendeteksi aktivitas terlarang: <strong>{violationModal.reason}</strong>.
            </p>
            <p className="mt-2 text-xs text-red-700 font-medium">
              Jika mencapai 3 pelanggaran, ujian Anda akan dihentikan otomatis dengan status DISKUALIFIKASI.
            </p>
            <button
              type="button"
              onClick={handleReturnFullscreen}
              className="mt-5 w-full inline-flex items-center justify-center gap-2 rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700"
            >
              <Maximize2 className="h-4 w-4" />
              Kembali ke Layar Penuh &amp; Lanjutkan Ujian
            </button>
          </div>
        </div>
      )}

      {/* LIVE PROCTOR WARNING POP-UP (FROM ADMIN MONITORING) */}
      {proctorAlert.open && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl border-2 border-amber-500 bg-white p-6">
            <div className="flex items-center gap-3 text-amber-700">
              <ShieldAlert className="h-7 w-7 shrink-0" />
              <h3 className="font-display text-lg font-bold">Pesan Peringatan Pengawas Ruang</h3>
            </div>
            <p className="mt-3 rounded-lg bg-amber-50 border border-amber-200 p-3.5 text-sm font-medium text-slate-900">
              {proctorAlert.message}
            </p>
            <button
              type="button"
              onClick={() => setProctorAlert({ open: false, message: '' })}
              className="mt-5 w-full rounded-lg bg-[#1E3A8A] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1e40af]"
            >
              Saya Mengerti &amp; Lanjutkan Ujian
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
