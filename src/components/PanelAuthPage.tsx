import type { User } from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  KeyRound,
  Lock,
  LogOut,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { PRIMARY_ADMIN_EMAIL } from '../firebase';
import {
  buildAdminAuthSession,
  buildTeacherAuthSession,
  checkIsAdminUser,
  resolveTeacherForUser,
} from '../services/firestoreCbt';
import type { AuthSession, SchoolSettings, Teacher } from '../types/cbt';
import { isSafeDisplayUrl } from '../utils/formatters';

interface PanelAuthPageProps {
  school: SchoolSettings;
  firebaseUser: User | null;
  onGoogleSignIn: () => Promise<void>;
  onGoogleSignOut: () => Promise<void>;
  onAuthenticated: (session: AuthSession) => void;
  onBackToStudentLogin: () => void;
}

export const PanelAuthPage: React.FC<PanelAuthPageProps> = ({
  school,
  firebaseUser,
  onGoogleSignIn,
  onGoogleSignOut,
  onAuthenticated,
  onBackToStudentLogin,
}) => {
  const [mode, setMode] = useState<'ADMIN' | 'TEACHER'>('ADMIN');
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [checkingRole, setCheckingRole] = useState(false);
  const [isAdminEligible, setIsAdminEligible] = useState(false);
  const [matchedTeacher, setMatchedTeacher] = useState<Teacher | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function verifyUser() {
      if (!firebaseUser || !firebaseUser.emailVerified) {
        setIsAdminEligible(false);
        setMatchedTeacher(null);
        return;
      }
      setCheckingRole(true);
      setError(null);
      try {
        const [adminOk, teacherObj] = await Promise.all([
          checkIsAdminUser(firebaseUser),
          resolveTeacherForUser(firebaseUser).catch(() => null),
        ]);
        if (!active) return;
        setIsAdminEligible(adminOk);
        setMatchedTeacher(teacherObj);
      } finally {
        if (active) setCheckingRole(false);
      }
    }
    verifyUser();
    return () => {
      active = false;
    };
  }, [firebaseUser]);

  const handleGoogleLogin = async () => {
    setLoading(true);
    setError(null);
    try {
      await onGoogleSignIn();
    } catch (err) {
      setError(
        err instanceof Error
          ? `Login Google gagal: ${err.message}`
          : 'Popup login Google dibatalkan atau diblokir browser.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSwitchAccount = async () => {
    setLoading(true);
    setError(null);
    try {
      await onGoogleSignOut();
      await onGoogleSignIn();
    } catch {
      // User canceled
    } finally {
      setLoading(false);
    }
  };

  const handleEnterAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!firebaseUser || !firebaseUser.emailVerified) {
      await handleGoogleLogin();
      return;
    }
    setLoading(true);
    try {
      const ok = await checkIsAdminUser(firebaseUser);
      if (!ok) {
        setError(
          `Email ${firebaseUser.email} belum memiliki hak akses Admin Sekolah. Masuk dengan akun Admin utama (${PRIMARY_ADMIN_EMAIL}).`
        );
        return;
      }
      const session = await buildAdminAuthSession(firebaseUser);
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memverifikasi akses Admin di Firestore.');
    } finally {
      setLoading(false);
    }
  };

  const handleEnterTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!firebaseUser || !firebaseUser.emailVerified) {
      await handleGoogleLogin();
      return;
    }
    setLoading(true);
    try {
      const teacher = matchedTeacher || (await resolveTeacherForUser(firebaseUser));
      if (!teacher) {
        setError(
          `Email Google ${firebaseUser.email} belum didaftarkan di menu "Data Guru". Minta Admin Sekolah menambahkan email Anda terlebih dahulu.`
        );
        return;
      }
      if (teacher.pin_code && teacher.pin_code.trim().length > 0 && pin.trim() !== teacher.pin_code.trim()) {
        setError('PIN Individual Guru tidak sesuai dengan data pada sistem.');
        return;
      }
      const session = await buildTeacherAuthSession(firebaseUser, teacher);
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk ke Panel Guru.');
    } finally {
      setLoading(false);
    }
  };

  const logoSrc = isSafeDisplayUrl(school.logo_url)
    ? school.logo_url
    : '/src/assets/images/school_emblem_logo_1796796355286.jpg';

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
              Autentikasi Panel Admin &amp; Guru
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Terhubung langsung dengan Cloud Firestore &amp; Autentikasi Google Firebase.
          </p>

          <div className="mt-5 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('ADMIN');
                setPin('');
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

          {!firebaseUser ? (
            <div className="mt-6 space-y-4">
              <div className="rounded-lg border border-blue-200 bg-blue-50 p-3.5 text-xs leading-relaxed text-blue-950">
                {mode === 'ADMIN' ? (
                  <>
                    <strong>Akses Admin Sekolah:</strong> Masuk menggunakan akun Google Admin utama (
                    <span className="font-mono">{PRIMARY_ADMIN_EMAIL}</span>).
                  </>
                ) : (
                  <>
                    <strong>Akses Guru Mapel:</strong> Masuk menggunakan akun Google yang telah didaftarkan Admin pada menu <em>Data Guru</em>.
                  </>
                )}
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="button"
                disabled={loading}
                onClick={handleGoogleLogin}
                className="w-full rounded-lg bg-[#1D4ED8] py-2.5 text-sm font-semibold text-white hover:bg-[#1e40af] disabled:opacity-60"
              >
                {loading ? 'Membuka Google Sign-In...' : 'Masuk dengan Akun Google'}
              </button>
            </div>
          ) : mode === 'ADMIN' ? (
            <form onSubmit={handleEnterAdmin} className="mt-6 space-y-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1">
                <div className="text-slate-500">Akun Google Aktif:</div>
                <div className="font-mono font-semibold text-slate-900 truncate">{firebaseUser.email}</div>
                {checkingRole ? (
                  <div className="text-slate-500">Memeriksa izin Admin Firestore...</div>
                ) : isAdminEligible ? (
                  <div className="flex items-center gap-1.5 font-semibold text-emerald-700 pt-1">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    Terverifikasi sebagai Administrator Sekolah
                  </div>
                ) : (
                  <div className="text-amber-700 font-medium pt-1">
                    Email ini belum terdaftar sebagai Admin ({PRIMARY_ADMIN_EMAIL}).
                  </div>
                )}
              </div>

              {error && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex flex-col gap-2">
                <button
                  type="submit"
                  disabled={loading || checkingRole || !isAdminEligible}
                  className="w-full rounded-lg bg-[#1D4ED8] py-2.5 text-sm font-semibold text-white hover:bg-[#1e40af] disabled:opacity-50"
                >
                  {loading ? 'Memverifikasi...' : 'Masuk Panel Admin'}
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleSwitchAccount}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Ganti Akun Google
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleEnterTeacher} className="mt-6 space-y-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1">
                <div className="text-slate-500">Akun Google Aktif:</div>
                <div className="font-mono font-semibold text-slate-900 truncate">{firebaseUser.email}</div>
                {checkingRole ? (
                  <div className="text-slate-500">Mencocokkan data guru...</div>
                ) : matchedTeacher ? (
                  <div className="pt-1 text-emerald-700 font-semibold">
                    ✓ {matchedTeacher.name_with_title} — {matchedTeacher.subject}
                  </div>
                ) : (
                  <div className="pt-1 text-amber-800 font-medium">
                    Email ini belum terdaftar di Data Guru. Hubungi Admin Sekolah untuk menambahkan email Google Anda.
                  </div>
                )}
              </div>

              {matchedTeacher && matchedTeacher.pin_code && matchedTeacher.pin_code.trim().length > 0 && (
                <div>
                  <label className="block text-sm font-medium text-slate-700">
                    PIN Individual Guru
                  </label>
                  <div className="relative mt-1.5">
                    <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="password"
                      value={pin}
                      onChange={(e) => setPin(e.target.value)}
                      placeholder="Masukkan PIN Guru dari Admin"
                      className="w-full rounded-lg border border-slate-300 pl-10 pr-4 py-2.5 font-mono text-sm focus:border-[#1D4ED8] focus:outline-none"
                      required
                    />
                  </div>
                </div>
              )}

              {error && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex flex-col gap-2">
                <button
                  type="submit"
                  disabled={loading || checkingRole || !matchedTeacher}
                  className="w-full rounded-lg bg-[#1D4ED8] py-2.5 text-sm font-semibold text-white hover:bg-[#1e40af] disabled:opacity-50"
                >
                  {loading ? 'Memeriksa Akses...' : 'Masuk Panel Guru'}
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleSwitchAccount}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Ganti Akun Google
                </button>
              </div>
            </form>
          )}
        </div>
      </main>
    </div>
  );
};
