import { BarChart3, FilePlus2, FileUp, LogOut, Menu, Ticket, X } from 'lucide-react';
import React, { useState } from 'react';
import type { AuthSession, SchoolSettings } from '../types/cbt';
import { resolveSchoolLogoSrc } from '../utils/formatters';
import { QuestionBankManager } from './QuestionBankManager';
import { ResultsAndAnalysisTab } from './ResultsAndAnalysisTab';

interface TeacherDashboardProps {
  auth: AuthSession;
  school: SchoolSettings;
  onLogout: () => void;
}

type TeacherSection = 'PACKAGES' | 'QUESTIONS' | 'IMPORT' | 'RESULTS';

export const TeacherDashboard: React.FC<TeacherDashboardProps> = ({
  auth,
  school,
  onLogout,
}) => {
  const [section, setSection] = useState<TeacherSection>('PACKAGES');
  const [resultsSubTab, setResultsSubTab] = useState<'REKAP' | 'ANALISIS'>('REKAP');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const logoSrc = resolveSchoolLogoSrc(school.logo_url);

  const navItems: Array<{ id: TeacherSection; label: string; icon: React.ReactNode }> = [
    { id: 'PACKAGES', label: 'Paket Ujian & Jadwal', icon: <Ticket className="h-4 w-4 shrink-0" /> },
    { id: 'QUESTIONS', label: 'Input Soal (A - E)', icon: <FilePlus2 className="h-4 w-4 shrink-0" /> },
    { id: 'IMPORT', label: 'Import / Upload File', icon: <FileUp className="h-4 w-4 shrink-0" /> },
    { id: 'RESULTS', label: 'Hasil Akhir Ujian', icon: <BarChart3 className="h-4 w-4 shrink-0" /> },
  ];

  const selectMenu = (id: TeacherSection) => {
    setSection(id);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
      {/* Clean White Top Header */}
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 sticky top-0 z-30">
        <div className="mx-auto max-w-[1480px] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={logoSrc}
              alt={school.school_name}
              referrerPolicy="no-referrer"
              className="h-12 w-12 rounded-lg border border-slate-200 bg-white object-contain p-0.5 shrink-0"
            />
            <div className="min-w-0">
              <div className="font-display text-sm sm:text-base font-extrabold uppercase tracking-tight text-slate-900 truncate">
                {school.school_name}
              </div>
              <div className="text-xs text-slate-500 truncate">
                {school.header_subtitle || 'CBT — Sistem Asesmen Berbasis Komputer'}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className="sm:hidden inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
            aria-label="Buka Menu"
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            Menu
          </button>
        </div>
      </header>

      <div className="flex-1 mx-auto w-full max-w-[1480px] flex flex-row relative">
        {mobileMenuOpen && (
          <div
            className="sm:hidden fixed inset-0 z-30 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
        )}

        {/* Left Sidebar Navigation — ALWAYS on the left on >=640px, slide-out drawer on <640px */}
        <aside
          className={`${
            mobileMenuOpen
              ? 'fixed inset-y-0 left-0 z-40 flex w-64 shadow-xl'
              : 'hidden sm:flex sm:w-60 md:w-64'
          } shrink-0 flex-col justify-between border-r border-slate-800 bg-[#0B162C] text-white`}
        >
          <div className="flex-1 overflow-y-auto">
            <div className="px-5 pt-5 pb-4 border-b border-slate-800 flex items-start justify-between">
              <div className="min-w-0">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#3B82F6]">
                  GURU MATA PELAJARAN
                </div>
                <div className="mt-0.5 text-sm font-bold text-white truncate">
                  {auth.teacherName || 'Guru Mapel'}
                </div>
                <div className="mt-1 text-xs text-slate-300 truncate">
                  Mapel: {auth.subject || '-'}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">
                  Izin Sisip Gambar:{' '}
                  <span className={auth.allowImageUpload ? 'font-semibold text-emerald-400' : 'text-slate-400'}>
                    {auth.allowImageUpload ? 'Diizinkan' : 'Nonaktif'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="sm:hidden p-1 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <nav className="flex flex-col gap-1 p-3">
              {navItems.map((item) => {
                const active = section === item.id;
                return (
                  <div key={item.id}>
                    <button
                      type="button"
                      onClick={() => selectMenu(item.id)}
                      className={`w-full flex items-center gap-2.5 rounded-lg px-3.5 py-2.5 text-xs sm:text-sm font-medium whitespace-nowrap transition-colors text-left ${
                        active
                          ? 'bg-[#1D4ED8] text-white font-semibold'
                          : 'text-slate-300 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                    </button>

                    {item.id === 'RESULTS' && active && (
                      <div className="mt-1 ml-5 pl-3 border-l border-slate-700 flex flex-col gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setResultsSubTab('REKAP');
                            setMobileMenuOpen(false);
                          }}
                          className={`w-full rounded-md px-3 py-1.5 text-xs text-left transition-colors ${
                            resultsSubTab === 'REKAP'
                              ? 'bg-[#3B82F6]/20 font-semibold text-blue-300'
                              : 'text-slate-300 hover:bg-white/10 hover:text-white'
                          }`}
                        >
                          Rekap Nilai
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResultsSubTab('ANALISIS');
                            setMobileMenuOpen(false);
                          }}
                          className={`w-full rounded-md px-3 py-1.5 text-xs text-left transition-colors ${
                            resultsSubTab === 'ANALISIS'
                              ? 'bg-[#3B82F6]/20 font-semibold text-blue-300'
                              : 'text-slate-300 hover:bg-white/10 hover:text-white'
                          }`}
                        >
                          Analisis Butir Soal
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>
          </div>

          <div className="border-t border-slate-800 p-3 bg-[#0B162C]">
            <button
              type="button"
              onClick={onLogout}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-red-400/30 bg-red-500/15 px-3 py-2 text-xs font-semibold text-red-200 hover:bg-red-500/25 hover:text-white whitespace-nowrap transition-colors"
            >
              <LogOut className="h-3.5 w-3.5" />
              Keluar / Logout
            </button>
          </div>
        </aside>

        {/* Main Workspace on the Right */}
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8">
          {section === 'PACKAGES' && <QuestionBankManager auth={auth} viewMode="PACKAGES" />}
          {section === 'QUESTIONS' && <QuestionBankManager auth={auth} viewMode="QUESTIONS" />}
          {section === 'IMPORT' && <QuestionBankManager auth={auth} viewMode="IMPORT" />}
          {section === 'RESULTS' && (
            <ResultsAndAnalysisTab auth={auth} activeSubTab={resultsSubTab} />
          )}
        </main>
      </div>
    </div>
  );
};
