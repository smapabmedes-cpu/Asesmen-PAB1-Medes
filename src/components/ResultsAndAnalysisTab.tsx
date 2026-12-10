import { BarChart3, Download, FileSpreadsheet, RotateCcw, Search } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  gradePendingSessionsForStaff,
  listExamPackages,
  listExamSessions,
  listQuestionsWithKeys,
  resetExamSession,
} from '../services/firestoreCbt';
import type { AuthSession, ExamPackage, ExamSessionRecord, ItemAnalysisRow } from '../types/cbt';
import { exportResultsToCsv, exportResultsToExcel, formatWibDateTime } from '../utils/formatters';
import { buildItemAnalysis } from '../utils/scoring';

interface ResultsAndAnalysisTabProps {
  auth: AuthSession;
  activeSubTab?: 'REKAP' | 'ANALISIS';
}

export const ResultsAndAnalysisTab: React.FC<ResultsAndAnalysisTabProps> = ({
  auth,
  activeSubTab,
}) => {
  const [internalSubTab, setInternalSubTab] = useState<'REKAP' | 'ANALISIS'>(activeSubTab || 'REKAP');
  const subTab = activeSubTab ?? internalSubTab;
  const [packages, setPackages] = useState<ExamPackage[]>([]);
  const [sessions, setSessions] = useState<ExamSessionRecord[]>([]);
  const [selectedPkgId, setSelectedPkgId] = useState<string>('ALL');
  const [filterClass, setFilterClass] = useState<string>('ALL');
  const [filterMajor, setFilterMajor] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<'SCORE_DESC' | 'SCORE_ASC' | 'NAME_ASC'>('SCORE_DESC');
  const [searchQuery, setSearchQuery] = useState('');

  // Item analysis state
  const [analysisPkgId, setAnalysisPkgId] = useState<string>('');
  const [analysisRows, setAnalysisRows] = useState<ItemAnalysisRow[]>([]);
  const [analysisParticipants, setAnalysisParticipants] = useState(0);
  const [loadingAnalysis, setLoadingAnalysis] = useState(false);

  const loadBaseData = useCallback(async () => {
    const [pkgList, rawSessions] = await Promise.all([
      listExamPackages(auth),
      listExamSessions(auth),
    ]);
    const gradedSessions = await gradePendingSessionsForStaff(rawSessions);
    setPackages(pkgList);
    setAnalysisPkgId((prev) => (prev && pkgList.some((p) => p.id === prev) ? prev : pkgList[0]?.id || ''));
    setSessions(gradedSessions);
  }, [auth]);

  useEffect(() => {
    loadBaseData();
  }, [loadBaseData]);

  const loadItemAnalysis = useCallback(async () => {
    if (!analysisPkgId) return;
    setLoadingAnalysis(true);
    try {
      const pkgQuestions = await listQuestionsWithKeys(analysisPkgId);
      const pkgSessions = sessions.filter((s) => s.package_id === analysisPkgId);
      const finishedCount = pkgSessions.filter((s) => s.status !== 'IN_PROGRESS').length;
      const items = buildItemAnalysis(
        pkgQuestions.map((q) => ({
          id: q.id,
          question_type: q.question_type,
          prompt: q.prompt,
          options: q.options,
          answer_key: q.answer_key || { correct: '' },
          weight: q.weight,
          order_index: q.order_index,
        })),
        pkgSessions.map((s) => ({
          id: s.id,
          answers: s.answers,
          status: s.status,
        }))
      );
      setAnalysisRows(items);
      setAnalysisParticipants(finishedCount);
    } finally {
      setLoadingAnalysis(false);
    }
  }, [analysisPkgId, sessions]);

  useEffect(() => {
    if (subTab === 'ANALISIS' && analysisPkgId) {
      loadItemAnalysis();
    }
  }, [subTab, analysisPkgId, loadItemAnalysis]);

  const uniqueClasses = useMemo(
    () => [...new Set(sessions.map((s) => s.class_name))].sort(),
    [sessions]
  );
  const uniqueMajors = useMemo(
    () => [...new Set(sessions.map((s) => s.major))].sort(),
    [sessions]
  );

  const filteredSessions = useMemo(() => {
    return sessions
      .filter((s) => {
        if (selectedPkgId !== 'ALL' && s.package_id !== selectedPkgId) return false;
        if (filterClass !== 'ALL' && s.class_name !== filterClass) return false;
        if (filterMajor !== 'ALL' && s.major !== filterMajor) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          if (
            !s.student_name.toLowerCase().includes(q) &&
            !s.nisn.toLowerCase().includes(q)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'NAME_ASC') return a.student_name.localeCompare(b.student_name);
        if (sortBy === 'SCORE_ASC') return (a.score ?? -1) - (b.score ?? -1);
        return (b.score ?? -1) - (a.score ?? -1);
      });
  }, [sessions, selectedPkgId, filterClass, filterMajor, searchQuery, sortBy]);

  const handleDeleteSession = async (id: string) => {
    await resetExamSession(id);
    await loadBaseData();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {subTab === 'ANALISIS' ? 'Analisis Butir Soal Otomatis' : 'Hasil Akhir & Rekapitulasi Nilai'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {subTab === 'ANALISIS'
              ? 'Evaluasi tingkat kesukaran dan sebaran jawaban pengecoh setiap butir soal.'
              : 'Rekapitulasi nilai siswa, ekspor Excel/CSV, serta kontrol ulang ujian peserta.'}
          </p>
        </div>

        {!activeSubTab && (
          <div className="flex items-center gap-1 rounded-lg bg-slate-200/80 p-1">
            <button
              type="button"
              onClick={() => setInternalSubTab('REKAP')}
              className={`rounded-md px-4 py-1.5 text-xs font-semibold transition-colors ${
                subTab === 'REKAP' ? 'bg-white text-[#1D4ED8] shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Rekap Nilai
            </button>
            <button
              type="button"
              onClick={() => setInternalSubTab('ANALISIS')}
              className={`inline-flex items-center gap-1.5 rounded-md px-4 py-1.5 text-xs font-semibold transition-colors ${
                subTab === 'ANALISIS' ? 'bg-white text-[#1D4ED8] shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Analisis Butir Soal
            </button>
          </div>
        )}
      </div>

      {subTab === 'REKAP' ? (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          {/* Filters Toolbar */}
          <div className="border-b border-slate-200 bg-slate-50 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari nama / NISN..."
                  className="rounded-md border border-slate-300 bg-white pl-8 pr-3 py-1.5"
                />
              </div>

              <select
                value={selectedPkgId}
                onChange={(e) => setSelectedPkgId(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
              >
                <option value="ALL">Semua Paket Ujian</option>
                {packages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.subject}
                  </option>
                ))}
              </select>

              <select
                value={filterClass}
                onChange={(e) => setFilterClass(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
              >
                <option value="ALL">Semua Kelas</option>
                {uniqueClasses.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <select
                value={filterMajor}
                onChange={(e) => setFilterMajor(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5"
              >
                <option value="ALL">Semua Jurusan</option>
                {uniqueMajors.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-medium"
              >
                <option value="SCORE_DESC">Nilai Tertinggi–Terendah</option>
                <option value="SCORE_ASC">Nilai Terendah–Tertinggi</option>
                <option value="NAME_ASC">Nama A–Z</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => exportResultsToExcel(filteredSessions, auth.token)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#16A34A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Ekspor Excel
              </button>
              <button
                type="button"
                onClick={() => exportResultsToCsv(filteredSessions)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                CSV
              </button>
            </div>
          </div>

          {/* Results Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead className="border-b border-slate-200 bg-white text-xs text-slate-500">
                <tr>
                  <th className="py-3 px-4">No</th>
                  <th className="py-3 px-4">NISN &amp; Nama Peserta</th>
                  <th className="py-3 px-4">Kelas / Jurusan</th>
                  <th className="py-3 px-4">Mata Pelajaran</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Benar</th>
                  <th className="py-3 px-4 text-right">Nilai</th>
                  <th className="py-3 px-4 text-right">Reset</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredSessions.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-sm text-slate-500">
                      Belum ada data hasil ujian peserta untuk filter ini.
                    </td>
                  </tr>
                ) : (
                  filteredSessions.map((s, idx) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums">{idx + 1}</td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{s.student_name}</div>
                        <div className="font-mono text-xs text-slate-500">{s.nisn} · {s.room}</div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        {s.class_name} ({s.major})
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        <div className="font-medium text-slate-900">{s.subject}</div>
                        <div className="text-slate-500">
                          {s.finished_at ? formatWibDateTime(s.finished_at) : 'Sedang berlangsung'}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold">
                        {s.status === 'COMPLETED' ? (
                          <span className="text-emerald-700">Selesai</span>
                        ) : s.status === 'DISQUALIFIED' ? (
                          <span className="text-red-700">Diskualifikasi ({s.violations}/3)</span>
                        ) : s.status === 'FORCE_FINISHED' ? (
                          <span className="text-amber-700">Paksa Selesai</span>
                        ) : (
                          <span className="text-blue-700">Mengerjakan</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                        {s.correct_count ?? 0} / {s.total_questions ?? 0}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-base font-bold text-[#1E3A8A] tabular-nums">
                        {s.score !== null ? s.score.toFixed(1) : '-'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteSession(s.id)}
                          title="Reset hasil agar siswa dapat mengulang"
                          className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Reset
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* TAB ANALISIS BUTIR SOAL OTOMATIS */
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 text-sm">
              <label className="font-medium text-slate-700">Pilih Paket Ujian:</label>
              <select
                value={analysisPkgId}
                onChange={(e) => setAnalysisPkgId(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {packages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="text-xs text-slate-600 tabular-nums">
              Total Peserta Selesai: <strong className="text-slate-900">{analysisParticipants} siswa</strong>
            </div>
          </div>

          {loadingAnalysis ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Menghitung statistik butir soal...
            </div>
          ) : analysisRows.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Belum ada soal pada paket yang dipilih.
            </div>
          ) : (
            <div className="space-y-4">
              {analysisRows.map((row) => (
                <div key={row.question_id} className="rounded-xl border border-slate-200 bg-white p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-3">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono font-bold text-[#1E3A8A]">Soal No. {row.number}</span>
                        <span>·</span>
                        <span>{row.question_type}</span>
                      </div>
                      <p className="mt-1 text-sm font-medium text-slate-900">{row.prompt_preview}</p>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono text-lg font-bold text-[#1E3A8A] tabular-nums">
                        {row.correct_rate}% Benar
                      </div>
                      <div
                        className={`text-xs font-semibold ${
                          row.difficulty === 'Mudah'
                            ? 'text-emerald-700'
                            : row.difficulty === 'Sedang'
                              ? 'text-blue-700'
                              : 'text-red-700'
                        }`}
                      >
                        Kategori: {row.difficulty}
                      </div>
                    </div>
                  </div>

                  {/* Sebaran Jawaban Siswa Per Opsi */}
                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {row.option_stats.map((st) => (
                      <div
                        key={st.key}
                        className={`rounded-lg border p-2.5 text-xs ${
                          st.is_correct ? 'border-emerald-300 bg-emerald-50/60' : 'border-slate-200 bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between font-medium">
                          <span className={st.is_correct ? 'text-emerald-800 font-semibold' : 'text-slate-700'}>
                            {st.label} {st.is_correct ? '(Kunci)' : ''}
                          </span>
                          <span className="font-mono tabular-nums text-slate-900">
                            {st.count} ({st.percentage}%)
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                          <div
                            className={`h-full ${st.is_correct ? 'bg-emerald-600' : 'bg-[#2563EB]'}`}
                            style={{ width: `${st.percentage}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
