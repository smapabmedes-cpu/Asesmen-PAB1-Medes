import { AlertCircle, ArrowLeft, KeyRound, Lock, ShieldCheck, UserCheck } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import type { AuthSession, SchoolSettings } from '../types/cbt';
import { isSafeDisplayUrl, readJsonSafe } from '../utils/formatters';

interface PanelAuthPageProps {
  school: SchoolSettings;
  apiError?: string | null;
  onRefreshSchool: () => Promise<void>;
  onAuthenticated: (session: AuthSession) => void;
  onBackToStudentLogin: () => void;
}

interface PublicTeacherOption {
  id: string;
  name_with_title: string;
  subject: string;
}

export const PanelAuthPage: React.FC<PanelAuthPageProps> = ({
  school,
  apiError,
  onRefreshSchool,
  onAuthenticated,
  onBackToStudentLogin,
}) => {
  const [mode, setMode] = useState<'ADMIN' | 'TEACHER'>('ADMIN');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [teachers, setTeachers] = useState<PublicTeacherOption[]>([]);
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/auth/teachers-public')
      .then((r) => readJsonSafe<PublicTeacherOption[]>(r))
      .then((list) => {
        if (Array.isArray(list)) {
          setTeachers(list);
          if (list.length > 0) setSelectedTeacherId(list[0].id);
        }
      })
      .catch(() => {});
  }, []);

  const handleClaimAdminPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (pin.trim().length < 4) {
      setError('PIN Admin minimal 4 karakter.');
      return;
    }
    if (pin !== confirmPin) {
      setError('Konfirmasi PIN tidak cocok.');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/auth/claim-admin-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: pin.trim() }),
      });
      const data = await readJsonSafe<{ token?: string; error?: string }>(res);
      if (!res.ok || !data.token) {
        setError(data.error || `Gagal menetapkan PIN Admin (HTTP ${res.status}).`);
        return;
      }
      await onRefreshSchool();
      onAuthenticated({ token: data.token, role: 'ADMIN' });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Gagal terhubung ke server.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!pin.trim()) {
      setError('Masukkan PIN Keamanan Anda.');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          pin: pin.trim(),
          teacherId: mode === 'TEACHER' ? selectedTeacherId || undefined : undefined,
        }),
      });
      const data = await readJsonSafe<{
        token?: string;
        role?: 'ADMIN' | 'TEACHER';
        teacherId?: string;
        teacherName?: string;
        subject?: string;
        allowImageUpload?: boolean;
        error?: string;
      }>(res);
      if (!res.ok || !data.token || !data.role) {
        setError(data.error || `Autentikasi ditolak (HTTP ${res.status}).`);
        return;
      }
      onAuthenticated({
        token: data.token,
        role: data.role,
        teacherId: data.teacherId,
        teacherName: data.teacherName,
        subject: data.subject,
        allowImageUpload: data.allowImageUpload,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Gagal terhubung ke server.'
      );
    } finally {
      setLoading(false);
    }
  };

  const logoSrc = isSafeDisplayUrl(school.logo_url)
    ? school.logo_url
    : '/src/assets/images/school_emblem_logo_1796796355286.jpg';

  const needsAdminClaim = mode === 'ADMIN' && !school.admin_pin_configured;

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
      <header className="bg-white border-b border-slate-200 px-6 py-3">
        <div className="mx-auto max-w-7xl flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={logoSrc}
              alt={school.school_name}
              referrerPolicy="no-referrer"
              className="h-10 w-10 rounded-lg border border-slate-200 bg-white object-contain p-0.5 shrink-0"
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

          <button
            type="button"
            onClick={onBackToStudentLogin}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <ArrowLeft className="h-4 w-4 text-slate-500" />
            Portal Peserta Ujian
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
          <div className="flex items-center gap-2.5 text-[#1D4ED8]">
            <Lock className="h-5 w-5" />
            <h1 className="font-display text-xl font-bold text-slate-900">
              Autentikasi Panel PIN
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Pemisahan hak akses ketat antara Administrator Sekolah dan Guru Mata Pelajaran.
          </p>

          {apiError && (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <span>{apiError}</span>
            </div>
          )}

          <div className="mt-5 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('ADMIN');
                setPin('');
                setConfirmPin('');
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-semibold transition-colors ${
                mode === 'ADMIN'
                  ? 'bg-white text-[#1D4ED8] shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="h-4 w-4" />
              Admin Sekolah
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('TEACHER');
                setPin('');
                setConfirmPin('');
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-semibold transition-colors ${
                mode === 'TEACHER'
                  ? 'bg-white text-[#1D4ED8] shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserCheck className="h-4 w-4" />
              Guru Mapel
            </button>
          </div>

          {needsAdminClaim ? (
            <form onSubmit={handleClaimAdminPin} className="mt-6 space-y-4">
              <div className="rounded-lg border border-blue-200 bg-blue-50 p-3.5 text-xs text-blue-950">
                <strong>Pengaturan Awal Admin:</strong> Belum ada PIN Admin yang tersimpan di server. Tetapkan PIN Admin Anda sekarang untuk mengamankan panel kontrol.
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700">
                  Buat PIN Admin Baru (Min. 4 karakter)
                </label>
                <input
                  type="password"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder="Masukkan PIN Admin baru"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 font-mono text-sm focus:border-[#1D4ED8] focus:outline-none"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700">
                  Ulangi PIN Admin
                </label>
                <input
                  type="password"
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value)}
                  placeholder="Konfirmasi PIN Admin"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 font-mono text-sm focus:border-[#1D4ED8] focus:outline-none"
                  required
                />
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-[#1D4ED8] py-2.5 text-sm font-semibold text-white hover:bg-[#1e40af] disabled:opacity-60"
              >
                {loading ? 'Menyimpan PIN...' : 'Tetapkan PIN & Masuk Admin'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="mt-6 space-y-4">
              {mode === 'TEACHER' && (
                <div>
                  <label className="block text-sm font-medium text-slate-700">
                    Pilih Nama Guru
                  </label>
                  {teachers.length > 0 ? (
                    <select
                      value={selectedTeacherId}
                      onChange={(e) => setSelectedTeacherId(e.target.value)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1D4ED8] focus:outline-none"
                    >
                      {teachers.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name_with_title} — {t.subject}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                      Belum ada akun guru terdaftar. Silakan masuk sebagai Admin Sekolah untuk menambahkan data Guru dan PIN individualnya.
                    </p>
                  )}
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700">
                  {mode === 'ADMIN' ? 'PIN Keamanan Admin Sekolah' : 'PIN Individual Guru'}
                </label>
                <div className="relative mt-1.5">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="password"
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    placeholder="Masukkan PIN"
                    className="w-full rounded-lg border border-slate-300 pl-10 pr-4 py-2.5 font-mono text-sm focus:border-[#1D4ED8] focus:outline-none"
                    required
                  />
                </div>
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading || (mode === 'TEACHER' && teachers.length === 0)}
                className="w-full rounded-lg bg-[#1D4ED8] py-2.5 text-sm font-semibold text-white hover:bg-[#1e40af] disabled:opacity-50"
              >
                {loading ? 'Memeriksa PIN...' : mode === 'ADMIN' ? 'Masuk Panel Admin' : 'Masuk Panel Guru'}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
};
