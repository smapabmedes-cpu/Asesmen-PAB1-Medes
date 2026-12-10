import { Pause, Play, Volume2 } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { isSafeDisplayUrl } from '../utils/formatters';

interface ExamQuestionAudioPlayerProps {
  questionId: string;
  audioUrl: string;
  maxPlays: number;
  playedCount: number;
  onRegisterPlay: (questionId: string) => Promise<boolean>;
}

export const ExamQuestionAudioPlayer: React.FC<ExamQuestionAudioPlayerProps> = ({
  questionId,
  audioUrl,
  maxPlays,
  playedCount,
  onRegisterPlay,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setIsPlaying(false);
    setProgress(0);
    setDuration(0);
    setErrorMsg(null);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  }, [questionId, audioUrl]);

  if (!isSafeDisplayUrl(audioUrl)) return null;

  const remaining = Math.max(0, maxPlays - playedCount);

  const handlePlayToggle = async () => {
    const el = audioRef.current;
    if (!el || busy) return;

    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
      return;
    }

    // Only count a new play when starting from the beginning
    if (el.currentTime === 0 || el.ended) {
      if (remaining <= 0) {
        setErrorMsg('Kesempatan memutar audio untuk soal ini telah habis.');
        return;
      }
      setBusy(true);
      setErrorMsg(null);
      const allowed = await onRegisterPlay(questionId);
      setBusy(false);
      if (!allowed) {
        setErrorMsg('Batas pemutaran audio tercapai.');
        return;
      }
      el.currentTime = 0;
    }

    try {
      await el.play();
      setIsPlaying(true);
    } catch {
      setErrorMsg('Gagal memutar berkas audio. Periksa perangkat suara Anda.');
    }
  };

  const formatSec = (s: number) => {
    if (!Number.isFinite(s)) return '00:00';
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  };

  const pct = duration > 0 ? Math.min(100, (progress / duration) * 100) : 0;

  return (
    <div className="mb-5 rounded-lg border border-blue-200 bg-blue-50/70 p-4">
      <audio
        ref={audioRef}
        src={audioUrl}
        preload="metadata"
        onTimeUpdate={() => setProgress(audioRef.current?.currentTime || 0)}
        onLoadedMetadata={() => setDuration(audioRef.current?.duration || 0)}
        onEnded={() => {
          setIsPlaying(false);
          setProgress(0);
          if (audioRef.current) audioRef.current.currentTime = 0;
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handlePlayToggle}
            disabled={busy || (!isPlaying && remaining <= 0 && progress === 0)}
            className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-sm font-semibold whitespace-nowrap transition-colors ${
              !isPlaying && remaining <= 0 && progress === 0
                ? 'cursor-not-allowed bg-slate-300 text-slate-600'
                : 'bg-[#1E3A8A] text-white hover:bg-[#1e40af]'
            }`}
          >
            {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            {isPlaying
              ? 'Jeda Audio'
              : remaining <= 0 && progress === 0
                ? 'Batas Putar Habis'
                : 'Putar Audio Listening'}
          </button>

          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
            <Volume2 className="h-4 w-4 text-[#1E3A8A]" />
            <span className="tabular-nums">
              {formatSec(progress)} / {formatSec(duration)}
            </span>
          </div>
        </div>

        <div className="text-xs font-medium text-slate-700 tabular-nums">
          Sisa Putar: <strong className={remaining === 0 ? 'text-red-700' : 'text-[#1E3A8A]'}>{remaining}</strong> dari {maxPlays} kali
        </div>
      </div>

      <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-blue-200">
        <div
          className="h-full bg-[#2563EB] transition-all duration-150"
          style={{ width: `${pct}%` }}
        />
      </div>

      {errorMsg && <p className="mt-2 text-xs font-medium text-red-700">{errorMsg}</p>}
    </div>
  );
};
