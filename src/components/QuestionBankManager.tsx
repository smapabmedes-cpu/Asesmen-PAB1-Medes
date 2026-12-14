import {
  AlertCircle,
  BookOpen,
  Check,
  Download,
  Edit3,
  FileText,
  Image as ImageIcon,
  ImagePlus,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import {
  bulkCreateQuestions,
  bulkUpdateQuestionWeights,
  createExamPackage,
  createQuestion,
  deleteExamPackage,
  deleteQuestion,
  listExamPackages,
  listQuestionsWithKeys,
  updateExamPackage,
  updateQuestion,
} from '../services/firestoreCbt';
import type {
  AuthSession,
  ExamPackage,
  ImportedQuestionDraft,
  Question,
  QuestionAnswerKey,
  QuestionOptionsPayload,
  QuestionType,
  Teacher,
} from '../types/cbt';
import {
  downloadQuestionTemplateDocx,
  downloadQuestionTemplateExcel,
  parseQuestionsFromFile,
} from '../utils/clientImporter';
import {
  compressQuestionImageFileToDataUrl,
  formatWibDateTime,
  isSafeDisplayUrl,
} from '../utils/formatters';
import { MathRichText } from './MathRichText';

interface QuestionBankManagerProps {
  auth: AuthSession;
  teachers?: Teacher[];
  viewMode: 'PACKAGES' | 'QUESTIONS' | 'IMPORT';
  onPackagesChanged?: () => void;
}

export const QuestionBankManager: React.FC<QuestionBankManagerProps> = ({
  auth,
  teachers = [],
  viewMode,
  onPackagesChanged,
}) => {
  const [packages, setPackages] = useState<ExamPackage[]>([]);
  const [selectedPkgId, setSelectedPkgId] = useState<string>('');
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loadingPkgs, setLoadingPkgs] = useState(true);
  const [loadingQs, setLoadingQs] = useState(false);

  // Package Modal
  const [pkgModalOpen, setPkgModalOpen] = useState(false);
  const [editingPkg, setEditingPkg] = useState<ExamPackage | null>(null);
  const [pkgForm, setPkgForm] = useState({
    title: '',
    subject: auth.subject || '',
    target_grade: 'SEMUA',
    target_major: 'SEMUA',
    token: 'ANBK26',
    duration_minutes: 90,
    start_time: new Date().toISOString().slice(0, 16),
    end_time: new Date(Date.now() + 7 * 86400 * 1000).toISOString().slice(0, 16),
    randomize_questions: true,
    randomize_options: true,
    teacher_id: auth.teacherId || '',
    is_active: true,
  });

  // Question Modal
  const [qModalOpen, setQModalOpen] = useState(false);
  const [editingQ, setEditingQ] = useState<Question | null>(null);
  const [qType, setQType] = useState<QuestionType>('PG_BIASA');
  const [qPrompt, setQPrompt] = useState('');
  const [qImageUrl, setQImageUrl] = useState('');
  const [qImageBusy, setQImageBusy] = useState(false);
  const [qAudioUrl, setQAudioUrl] = useState('');
  const [qAudioMaxPlays, setQAudioMaxPlays] = useState(2);
  const [qWeight, setQWeight] = useState(1);

  // Dynamic options state
  const [pgItems, setPgItems] = useState<Array<{ key: string; text: string }>>([
    { key: 'A', text: '' },
    { key: 'B', text: '' },
    { key: 'C', text: '' },
    { key: 'D', text: '' },
    { key: 'E', text: '' },
  ]);
  const [pgCorrect, setPgCorrect] = useState<string>('A');
  const [pgKompleksCorrect, setPgKompleksCorrect] = useState<string[]>(['A']);
  const [bsStatements, setBsStatements] = useState<Array<{ id: string; text: string; key: 'BENAR' | 'SALAH' }>>([
    { id: 's1', text: '', key: 'BENAR' },
    { id: 's2', text: '', key: 'SALAH' },
  ]);
  const [matchPairs, setMatchPairs] = useState<Array<{ id: string; premise: string; match: string }>>([
    { id: '1', premise: '', match: '' },
    { id: '2', premise: '', match: '' },
  ]);

  // Bulk weight & import state
  const [massWeight, setMassWeight] = useState('2');
  const [importMassWeight, setImportMassWeight] = useState('2');
  const [importDrafts, setImportDrafts] = useState<ImportedQuestionDraft[]>([]);
  const [importBusy, setImportBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canUploadImage = auth.role === 'ADMIN' || Boolean(auth.allowImageUpload);

  const fetchPackages = useCallback(async () => {
    setLoadingPkgs(true);
    try {
      const data = await listExamPackages(auth);
      setPackages(data);
      setSelectedPkgId((prev) => (prev && data.some((p) => p.id === prev) ? prev : data[0]?.id || ''));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat paket ujian dari Firestore.');
    } finally {
      setLoadingPkgs(false);
    }
  }, [auth]);

  const fetchQuestions = useCallback(async () => {
    if (!selectedPkgId) {
      setQuestions([]);
      return;
    }
    setLoadingQs(true);
    try {
      const data = await listQuestionsWithKeys(selectedPkgId);
      setQuestions(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat daftar soal dari Firestore.');
    } finally {
      setLoadingQs(false);
    }
  }, [selectedPkgId]);

  useEffect(() => {
    fetchPackages();
  }, [fetchPackages]);

  useEffect(() => {
    if (viewMode === 'QUESTIONS' || viewMode === 'IMPORT') {
      fetchQuestions();
    }
  }, [fetchQuestions, viewMode]);

  const randomizeToken = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < 6; i++) {
      out += chars[Math.floor(Math.random() * chars.length)];
    }
    setPkgForm((p) => ({ ...p, token: out }));
  };

  const openCreatePkg = () => {
    setEditingPkg(null);
    const nowWib = new Date(Date.now() + 7 * 3600 * 1000);
    const endWib = new Date(nowWib.getTime() + 7 * 86400 * 1000);
    setPkgForm({
      title: '',
      subject: auth.subject || '',
      target_grade: 'SEMUA',
      target_major: 'SEMUA',
      token: 'CBT26A',
      duration_minutes: 90,
      start_time: nowWib.toISOString().slice(0, 16),
      end_time: endWib.toISOString().slice(0, 16),
      randomize_questions: true,
      randomize_options: true,
      teacher_id: auth.teacherId || '',
      is_active: true,
    });
    setPkgModalOpen(true);
  };

  const openEditPkg = (pkg: ExamPackage) => {
    setEditingPkg(pkg);
    setPkgForm({
      title: pkg.title,
      subject: pkg.subject,
      target_grade: pkg.target_grade,
      target_major: pkg.target_major,
      token: pkg.token,
      duration_minutes: pkg.duration_minutes,
      start_time: pkg.start_time.slice(0, 16),
      end_time: pkg.end_time.slice(0, 16),
      randomize_questions: pkg.randomize_questions,
      randomize_options: pkg.randomize_options,
      teacher_id: pkg.teacher_id || '',
      is_active: pkg.is_active,
    });
    setPkgModalOpen(true);
  };

  const handleSavePkg = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      if (editingPkg) {
        await updateExamPackage(auth, editingPkg, {
          title: pkgForm.title,
          subject: pkgForm.subject,
          target_grade: pkgForm.target_grade,
          target_major: pkgForm.target_major,
          token: pkgForm.token,
          duration_minutes: pkgForm.duration_minutes,
          start_time: pkgForm.start_time,
          end_time: pkgForm.end_time,
          randomize_questions: pkgForm.randomize_questions,
          randomize_options: pkgForm.randomize_options,
          is_active: pkgForm.is_active,
        });
      } else {
        const selectedTeacher = teachers.find((t) => t.id === pkgForm.teacher_id);
        const created = await createExamPackage(
          auth,
          {
            title: pkgForm.title,
            subject: pkgForm.subject,
            target_grade: pkgForm.target_grade,
            target_major: pkgForm.target_major,
            token: pkgForm.token,
            duration_minutes: pkgForm.duration_minutes,
            start_time: pkgForm.start_time,
            end_time: pkgForm.end_time,
            randomize_questions: pkgForm.randomize_questions,
            randomize_options: pkgForm.randomize_options,
            teacher_id: pkgForm.teacher_id,
            teacher_email: selectedTeacher?.email || (auth.role === 'TEACHER' ? auth.email : ''),
            teacher_name:
              selectedTeacher?.name_with_title || (auth.role === 'TEACHER' ? auth.teacherName : ''),
            is_active: pkgForm.is_active,
          },
          packages.length
        );
        setSelectedPkgId(created.id);
      }
      setPkgModalOpen(false);
      setStatusMessage('Paket ujian berhasil disimpan ke Cloud Firestore.');
      await fetchPackages();
      onPackagesChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan paket ujian.');
    }
  };

  const handleDeletePkg = async (pkg: ExamPackage) => {
    try {
      await deleteExamPackage(pkg);
      await fetchPackages();
      onPackagesChanged?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghapus paket ujian.');
    }
  };

  const openCreateQuestion = () => {
    setEditingQ(null);
    setQType('PG_BIASA');
    setQPrompt('');
    setQImageUrl('');
    setQAudioUrl('');
    setQAudioMaxPlays(2);
    setQWeight(1);
    setPgItems([
      { key: 'A', text: '' },
      { key: 'B', text: '' },
      { key: 'C', text: '' },
      { key: 'D', text: '' },
      { key: 'E', text: '' },
    ]);
    setPgCorrect('A');
    setPgKompleksCorrect(['A']);
    setBsStatements([
      { id: 's1', text: '', key: 'BENAR' },
      { id: 's2', text: '', key: 'SALAH' },
    ]);
    setMatchPairs([
      { id: '1', premise: '', match: '' },
      { id: '2', premise: '', match: '' },
    ]);
    setQModalOpen(true);
  };

  const openEditQuestion = (q: Question) => {
    setEditingQ(q);
    setQType(q.question_type);
    setQPrompt(q.prompt);
    setQImageUrl(q.image_url || '');
    setQAudioUrl(q.audio_url || '');
    setQAudioMaxPlays(q.audio_max_plays || 2);
    setQWeight(q.weight || 1);

    if (q.question_type === 'PG_BIASA' || q.question_type === 'PG_KOMPLEKS') {
      const items = (q.options as { items: Array<{ key: string; text: string }> }).items || [];
      const filled = ['A', 'B', 'C', 'D', 'E'].map((k) => ({
        key: k,
        text: items.find((i) => i.key === k)?.text || '',
      }));
      setPgItems(filled);
      if (q.question_type === 'PG_BIASA') {
        setPgCorrect((q.answer_key as { correct: string })?.correct || 'A');
      } else {
        setPgKompleksCorrect((q.answer_key as { correct: string[] })?.correct || []);
      }
    } else if (q.question_type === 'BENAR_SALAH') {
      const sts = (q.options as { statements: Array<{ id: string; text: string }> }).statements || [];
      const keyMap = (q.answer_key as { correct: Record<string, 'BENAR' | 'SALAH'> })?.correct || {};
      setBsStatements(
        sts.map((s) => ({
          id: s.id,
          text: s.text,
          key: keyMap[s.id] || 'BENAR',
        }))
      );
    } else if (q.question_type === 'MENJODOHKAN') {
      const opts = q.options as { premises: Array<{ id: string; text: string }>; matches: Array<{ id: string; text: string }> };
      const keyMap = (q.answer_key as { correct: Record<string, string> })?.correct || {};
      const mById = new Map((opts.matches || []).map((m) => [m.id, m.text]));
      setMatchPairs(
        (opts.premises || []).map((p, idx) => ({
          id: String(idx + 1),
          premise: p.text,
          match: mById.get(keyMap[p.id] || '') || '',
        }))
      );
    }
    setQModalOpen(true);
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPkgId) return;
    setErrorMsg(null);

    let options: QuestionOptionsPayload;
    let answer_key: QuestionAnswerKey;

    if (qType === 'PG_BIASA' || qType === 'PG_KOMPLEKS') {
      const activeItems = pgItems.filter((i) => i.text.trim().length > 0);
      if (activeItems.length < 2) {
        setErrorMsg('Minimal isi 2 pilihan jawaban.');
        return;
      }
      options = { items: activeItems };
      answer_key =
        qType === 'PG_BIASA'
          ? { correct: pgCorrect }
          : { correct: pgKompleksCorrect.filter((k) => activeItems.some((i) => i.key === k)) };
    } else if (qType === 'BENAR_SALAH') {
      const activeSts = bsStatements.filter((s) => s.text.trim().length > 0);
      if (activeSts.length < 1) {
        setErrorMsg('Minimal isi 1 pernyataan Benar/Salah.');
        return;
      }
      const correctMap: Record<string, 'BENAR' | 'SALAH'> = {};
      const statements = activeSts.map((s, idx) => {
        const sid = `s${idx + 1}`;
        correctMap[sid] = s.key;
        return { id: sid, text: s.text.trim() };
      });
      options = { statements };
      answer_key = { correct: correctMap };
    } else {
      const activePairs = matchPairs.filter((p) => p.premise.trim() && p.match.trim());
      if (activePairs.length < 2) {
        setErrorMsg('Minimal isi 2 pasangan premis dan jawaban.');
        return;
      }
      const premises: Array<{ id: string; text: string }> = [];
      const matches: Array<{ id: string; text: string }> = [];
      const correctMap: Record<string, string> = {};
      activePairs.forEach((p, idx) => {
        const pid = `p${idx + 1}`;
        const mid = `m${idx + 1}`;
        premises.push({ id: pid, text: p.premise.trim() });
        matches.push({ id: mid, text: p.match.trim() });
        correctMap[pid] = mid;
      });
      options = { premises, matches };
      answer_key = { correct: correctMap };
    }

    const targetPkg = packages.find((p) => p.id === selectedPkgId);
    if (!targetPkg) return;

    try {
      if (editingQ) {
        await updateQuestion(selectedPkgId, editingQ.id, {
          question_type: qType,
          prompt: qPrompt,
          image_url: qImageUrl || null,
          audio_url: qAudioUrl || null,
          audio_max_plays: qAudioMaxPlays,
          options,
          answer_key,
          weight: qWeight,
        });
      } else {
        await createQuestion(auth, targetPkg, {
          question_type: qType,
          prompt: qPrompt,
          image_url: qImageUrl || null,
          audio_url: qAudioUrl || null,
          audio_max_plays: qAudioMaxPlays,
          options,
          answer_key,
          weight: qWeight,
          order_index: questions.length + 1,
        });
      }

      setQModalOpen(false);
      setStatusMessage('Butir soal berhasil disimpan ke Cloud Firestore.');
      await fetchQuestions();
      await fetchPackages();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan butir soal.');
    }
  };

  const handleDeleteQuestion = async (id: string) => {
    if (!selectedPkgId) return;
    await deleteQuestion(selectedPkgId, id);
    await fetchQuestions();
    await fetchPackages();
  };

  const handleApplyMassWeight = async () => {
    if (!selectedPkgId || questions.length === 0) return;
    const w = parseFloat(massWeight);
    if (!Number.isFinite(w) || w <= 0) return;
    await bulkUpdateQuestionWeights(
      selectedPkgId,
      questions.map((q) => q.id),
      w
    );
    setStatusMessage(`Bobot seluruh soal pada paket ini diperbarui menjadi ${w}.`);
    await fetchQuestions();
  };

  const handleUploadImportFile = async (file: File) => {
    setImportBusy(true);
    setErrorMsg(null);
    try {
      const drafts = await parseQuestionsFromFile(file);
      setImportDrafts(drafts);
      if (drafts.length === 0) {
        setErrorMsg('Tidak ada soal yang terbaca. Periksa format kolom atau penomoran soal.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membaca berkas.');
    } finally {
      setImportBusy(false);
    }
  };

  const handleCommitImport = async () => {
    const targetPkg = packages.find((p) => p.id === selectedPkgId);
    if (!targetPkg) return;
    const validItems = importDrafts.filter((d) => d.valid);
    if (validItems.length === 0) return;
    setImportBusy(true);
    setErrorMsg(null);
    try {
      const added = await bulkCreateQuestions(auth, targetPkg, validItems, questions.length);
      setImportDrafts([]);
      setStatusMessage(`${added} soal berhasil diimpor ke bank soal Cloud Firestore.`);
      await fetchQuestions();
      await fetchPackages();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan hasil impor soal.');
    } finally {
      setImportBusy(false);
    }
  };

  const handleImportQuestionImage = async (file: File) => {
    setQImageBusy(true);
    setErrorMsg(null);
    try {
      const dataUrl = await compressQuestionImageFileToDataUrl(file);
      setQImageUrl(dataUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengimpor gambar soal.');
    } finally {
      setQImageBusy(false);
    }
  };

  const handleDownloadTemplate = async () => {
    await downloadQuestionTemplateExcel();
  };

  const handleDownloadTemplateDocx = async () => {
    await downloadQuestionTemplateDocx();
  };

  const handleApplyImportMassWeight = () => {
    const w = parseFloat(importMassWeight);
    if (!Number.isFinite(w) || w <= 0) return;
    setImportDrafts((prev) => prev.map((d) => ({ ...d, weight: w })));
  };

  const updateImportDraft = (
    idx: number,
    updater: (draft: ImportedQuestionDraft) => ImportedQuestionDraft
  ) => {
    setImportDrafts((prev) => prev.map((d, i) => (i === idx ? updater(d) : d)));
  };

  const removeImportDraft = (idx: number) => {
    setImportDrafts((prev) => prev.filter((_, i) => i !== idx));
  };

  const activePkg = packages.find((p) => p.id === selectedPkgId);

  return (
    <div className="space-y-6">
      {statusMessage && (
        <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
          <span>{statusMessage}</span>
          <button type="button" onClick={() => setStatusMessage(null)} className="text-emerald-700">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* VIEW 1: PAKET UJIAN & JADWAL */}
      {viewMode === 'PACKAGES' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                Paket Ujian &amp; Jadwal
              </h2>
              <p className="text-sm text-slate-500">
                Kelola naskah paket ujian, token akses, durasi, jadwal WIB, serta pengacakan soal dan opsi.
              </p>
            </div>

            <button
              type="button"
              onClick={openCreatePkg}
              className="inline-flex items-center gap-2 rounded-lg bg-[#16A34A] px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" />
              Buat Paket Ujian
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            {loadingPkgs ? (
              <div className="p-6 text-sm text-slate-500">Memuat paket ujian...</div>
            ) : packages.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Belum ada paket ujian. Klik &ldquo;Buat Paket Ujian&rdquo; untuk memulai.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm border-collapse">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                    <tr>
                      <th className="py-3 px-4">Kode &amp; Judul Naskah</th>
                      <th className="py-3 px-4">Target</th>
                      <th className="py-3 px-4">Token &amp; Durasi</th>
                      <th className="py-3 px-4">Jadwal (WIB)</th>
                      <th className="py-3 px-4">Soal</th>
                      <th className="py-3 px-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {packages.map((pkg) => (
                      <tr key={pkg.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-mono text-xs text-[#1D4ED8] font-semibold">
                            {pkg.code} · {pkg.is_active ? 'Aktif' : 'Nonaktif'}
                          </div>
                          <div className="font-semibold text-slate-900">{pkg.title}</div>
                          <div className="text-xs text-slate-500">
                            {pkg.subject}
                            {pkg.teacher_name ? ` · ${pkg.teacher_name}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">
                          <div>Kelas: {pkg.target_grade}</div>
                          <div>Jurusan: {pkg.target_major}</div>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs">
                          <div className="font-bold text-[#1D4ED8]">{pkg.token}</div>
                          <div className="text-slate-600">{pkg.duration_minutes} menit</div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          <div>Mulai: {formatWibDateTime(pkg.start_time)}</div>
                          <div>Selesai: {formatWibDateTime(pkg.end_time)}</div>
                        </td>
                        <td className="py-3 px-4 font-mono text-sm font-semibold tabular-nums">
                          {pkg.question_count || 0}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditPkg(pkg)}
                            className="mr-1 rounded border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeletePkg(pkg)}
                            className="rounded border border-red-200 px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                          >
                            Hapus
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* VIEW 2: INPUT SOAL (A - E) & BANK SOAL */}
      {viewMode === 'QUESTIONS' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-bold text-slate-900">
                Input Soal (A - E) &amp; Bank Soal AKM
              </h2>
              <p className="text-sm text-slate-500">
                Buat dan kelola soal Pilihan Ganda, PG Kompleks, Benar/Salah, Menjodohkan, rumus LaTeX, gambar, dan audio.
              </p>
            </div>

            {activePkg && (
              <button
                type="button"
                onClick={openCreateQuestion}
                className="inline-flex items-center gap-2 rounded-lg bg-[#16A34A] px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                <Plus className="h-4 w-4" />
                Tambah Soal Baru
              </button>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label className="font-medium text-slate-700">Pilih Paket Ujian:</label>
              <select
                value={selectedPkgId}
                onChange={(e) => setSelectedPkgId(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium min-w-[260px]"
              >
                {packages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.subject} ({p.question_count || 0} soal)
                  </option>
                ))}
              </select>
            </div>

            {activePkg && (
              <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs">
                <span className="text-slate-600">Bobot Massal:</span>
                <input
                  type="number"
                  min="0.5"
                  step="0.5"
                  value={massWeight}
                  onChange={(e) => setMassWeight(e.target.value)}
                  className="w-16 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={handleApplyMassWeight}
                  className="rounded bg-[#1D4ED8] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#1e40af]"
                >
                  Terapkan ke Semua
                </button>
              </div>
            )}
          </div>

          {activePkg ? (
            <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#1D4ED8]">
                  <BookOpen className="h-4 w-4" />
                  <span>
                    {activePkg.title} ({questions.length} butir soal)
                  </span>
                </div>
                <span className="text-xs text-slate-500">
                  Acak Soal: {activePkg.randomize_questions ? 'Aktif' : 'Nonaktif'} · Acak Opsi:{' '}
                  {activePkg.randomize_options ? 'Aktif' : 'Nonaktif'}
                </span>
              </div>

              {loadingQs ? (
                <div className="py-8 text-center text-sm text-slate-500">Memuat daftar soal...</div>
              ) : questions.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-500">
                  Belum ada soal pada paket ini. Klik &ldquo;Tambah Soal Baru&rdquo; atau gunakan menu Import / Upload File.
                </div>
              ) : (
                <div className="mt-2 divide-y divide-slate-200">
                  {questions.map((q, idx) => (
                    <div key={q.id} className="py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span className="font-mono font-bold text-[#1D4ED8]">#{idx + 1}</span>
                          <span>·</span>
                          <span className="font-semibold text-slate-700">{q.question_type}</span>
                          <span>·</span>
                          <span className="font-mono">Bobot: {q.weight}</span>
                          {q.image_url && (
                            <>
                              <span>·</span>
                              <span className="inline-flex items-center gap-1 text-blue-700">
                                <ImageIcon className="h-3.5 w-3.5" /> Gambar
                              </span>
                            </>
                          )}
                          {q.audio_url && (
                            <>
                              <span>·</span>
                              <span className="inline-flex items-center gap-1 text-amber-700">
                                <Volume2 className="h-3.5 w-3.5" /> Audio ({q.audio_max_plays}x)
                              </span>
                            </>
                          )}
                        </div>
                        <div className="mt-2 text-sm text-slate-900">
                          <MathRichText text={q.prompt} />
                        </div>
                        {q.image_url && isSafeDisplayUrl(q.image_url) && (
                          <div className="mt-2">
                            <img
                              src={q.image_url}
                              alt={`Gambar soal ${idx + 1}`}
                              referrerPolicy="no-referrer"
                              className="max-h-24 rounded-lg border border-slate-200 bg-slate-50 object-contain p-1"
                            />
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditQuestion(q)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteQuestion(q.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Hapus
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Buat Paket Ujian terlebih dahulu pada menu &ldquo;Paket Ujian &amp; Jadwal&rdquo;.
            </div>
          )}
        </>
      )}

      {/* VIEW 3: IMPORT / UPLOAD FILE */}
      {viewMode === 'IMPORT' && (
        <div className="space-y-6">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900">
              Import / Upload File Soal (.docx, .xlsx, .csv)
            </h2>
            <p className="text-sm text-slate-500">
              Unggah dokumen Microsoft Word (.docx), Excel (.xlsx), atau CSV untuk memasukkan banyak soal sekaligus ke paket ujian.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3 text-sm">
                <label className="font-medium text-slate-700">Paket Tujuan:</label>
                <select
                  value={selectedPkgId}
                  onChange={(e) => setSelectedPkgId(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium min-w-[260px]"
                >
                  {packages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.subject}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-[#1D4ED8] hover:bg-blue-50"
                >
                  <Download className="h-4 w-4" />
                  Unduh Template Excel (.xlsx)
                </button>
                <button
                  type="button"
                  onClick={handleDownloadTemplateDocx}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                >
                  <FileText className="h-4 w-4" />
                  Unduh Template Word (.docx)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="font-semibold text-slate-900">Panduan Format Excel (.xlsx) &amp; CSV</div>
                <p className="mt-1 text-slate-600 leading-relaxed">
                  Gunakan kolom: <code className="font-mono">Tipe, Pertanyaan, Opsi_A, Opsi_B, Opsi_C, Opsi_D, Opsi_E, Kunci, Bobot</code>. Untuk tipe Menjodohkan gunakan format <code className="font-mono">Premis | Pasangan</code>.
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="font-semibold text-slate-900">Panduan Format Word (.docx)</div>
                <pre className="mt-1 whitespace-pre-wrap font-mono text-[11px] text-slate-700">
{`1. Teks pertanyaan dengan $rumus$
A. Pilihan A
B. Pilihan B
C. Pilihan C   (dst.)`}
                </pre>
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Cukup ketik naskah &amp; pilihan jawaban. Kunci jawaban dan bobot langsung diatur di bawah setelah file diunggah.
                </p>
              </div>
            </div>

            <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 p-8 hover:border-[#1D4ED8] hover:bg-blue-50/30 transition-colors">
              <Upload className="h-7 w-7 text-[#1D4ED8]" />
              <span className="mt-2 text-sm font-semibold text-slate-800">
                {importBusy ? 'Membaca berkas soal...' : 'Klik untuk memilih berkas .docx, .xlsx, atau .csv'}
              </span>
              <input
                type="file"
                accept=".docx,.xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleUploadImportFile(f);
                  e.target.value = '';
                }}
              />
            </label>

            {errorMsg && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                {errorMsg}
              </div>
            )}

            {importDrafts.length > 0 && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50/60 p-3 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-slate-900">
                      Pratinjau &amp; Atur Kunci / Bobot ({importDrafts.filter((d) => d.valid).length} valid dari {importDrafts.length} soal)
                    </div>
                    <div className="text-[11px] text-slate-600">
                      Klik huruf jawaban (A–E) pada tiap soal untuk menetapkan kunci dan ubah bobot jika diperlukan sebelum menyimpan.
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1">
                      <span className="text-slate-600">Bobot semua:</span>
                      <input
                        type="number"
                        min="0.5"
                        step="0.5"
                        value={importMassWeight}
                        onChange={(e) => setImportMassWeight(e.target.value)}
                        className="w-14 rounded border border-slate-300 px-1.5 py-0.5 font-mono text-xs"
                      />
                      <button
                        type="button"
                        onClick={handleApplyImportMassWeight}
                        className="rounded bg-[#1D4ED8] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#1e40af]"
                      >
                        Terapkan
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={importBusy || !selectedPkgId || importDrafts.filter((d) => d.valid).length === 0}
                      onClick={handleCommitImport}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#16A34A] px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Check className="h-4 w-4" />
                      Simpan {importDrafts.filter((d) => d.valid).length} Soal ke Paket
                    </button>
                  </div>
                </div>

                <div className="max-h-[580px] overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-200">
                  {importDrafts.map((d, idx) => {
                    const choiceItems = (d.options as { items?: Array<{ key: string; text: string }> }).items;
                    const bsStatements = (d.options as { statements?: Array<{ id: string; text: string }> }).statements;
                    const matchPremises = (d.options as { premises?: Array<{ id: string; text: string }> }).premises;
                    const matchTargets = (d.options as { matches?: Array<{ id: string; text: string }> }).matches;

                    return (
                      <div key={idx} className={`p-4 text-xs space-y-3 ${d.valid ? 'bg-white' : 'bg-red-50'}`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-[#1D4ED8]">Soal #{idx + 1}</span>
                            {choiceItems ? (
                              <select
                                value={d.question_type}
                                onChange={(e) => {
                                  const nextType = e.target.value as QuestionType;
                                  updateImportDraft(idx, (cur) => {
                                    const firstKey = choiceItems[0]?.key || 'A';
                                    if (nextType === 'PG_KOMPLEKS') {
                                      const curSingle = String((cur.answer_key as { correct?: string }).correct || firstKey);
                                      return {
                                        ...cur,
                                        question_type: 'PG_KOMPLEKS',
                                        answer_key: { correct: [curSingle] },
                                      };
                                    }
                                    const curArr = (cur.answer_key as { correct?: string[] }).correct;
                                    const picked = Array.isArray(curArr) && curArr[0] ? curArr[0] : firstKey;
                                    return {
                                      ...cur,
                                      question_type: 'PG_BIASA',
                                      answer_key: { correct: picked },
                                    };
                                  });
                                }}
                                className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700"
                              >
                                <option value="PG_BIASA">PG Biasa</option>
                                <option value="PG_KOMPLEKS">PG Kompleks</option>
                              </select>
                            ) : (
                              <span className="font-mono font-semibold text-slate-600">{d.question_type}</span>
                            )}
                            <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                              Bobot:
                              <input
                                type="number"
                                min="0.5"
                                step="0.5"
                                value={d.weight}
                                onChange={(e) => {
                                  const val = parseFloat(e.target.value);
                                  updateImportDraft(idx, (cur) => ({
                                    ...cur,
                                    weight: Number.isFinite(val) && val > 0 ? val : 1,
                                  }));
                                }}
                                className="w-16 rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-xs"
                              />
                            </label>
                          </div>

                          <div className="flex items-center gap-2">
                            {d.valid ? (
                              <span
                                className={`font-semibold ${
                                  d.key_configured === false ? 'text-amber-700' : 'text-emerald-700'
                                }`}
                              >
                                {d.key_configured === false
                                  ? '• Siap (Atur Kunci / Bobot)'
                                  : '✓ Valid & Siap Simpan'}
                              </span>
                            ) : (
                              <span className="font-semibold text-red-700">✕ {d.error}</span>
                            )}
                            <button
                              type="button"
                              onClick={() => removeImportDraft(idx)}
                              className="rounded border border-red-200 bg-white px-2 py-0.5 text-[11px] text-red-600 hover:bg-red-50"
                            >
                              Hapus
                            </button>
                          </div>
                        </div>

                        <div className="text-sm text-slate-900">
                          <MathRichText text={d.prompt} />
                        </div>

                        {choiceItems && choiceItems.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {choiceItems.map((opt) => {
                              const isSelected =
                                d.question_type === 'PG_KOMPLEKS'
                                  ? ((d.answer_key as { correct?: string[] }).correct || []).includes(opt.key)
                                  : (d.answer_key as { correct?: string }).correct === opt.key;

                              return (
                                <button
                                  key={opt.key}
                                  type="button"
                                  onClick={() =>
                                    updateImportDraft(idx, (cur) => {
                                      if (cur.question_type === 'PG_KOMPLEKS') {
                                        const existing = (cur.answer_key as { correct?: string[] }).correct || [];
                                        const nextKeys = existing.includes(opt.key)
                                          ? existing.filter((k) => k !== opt.key)
                                          : [...existing, opt.key];
                                        return {
                                          ...cur,
                                          answer_key: { correct: nextKeys.length > 0 ? nextKeys : [opt.key] },
                                          key_configured: true,
                                        };
                                      }
                                      return {
                                        ...cur,
                                        answer_key: { correct: opt.key },
                                        key_configured: true,
                                      };
                                    })
                                  }
                                  className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors ${
                                    isSelected
                                      ? 'border-emerald-500 bg-emerald-50 text-emerald-950'
                                      : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100'
                                  }`}
                                >
                                  <span
                                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                                      isSelected
                                        ? 'bg-emerald-600 text-white'
                                        : 'border border-slate-300 bg-white text-slate-600'
                                    }`}
                                  >
                                    {opt.key}
                                  </span>
                                  <span className="flex-1 text-xs leading-snug">
                                    <MathRichText text={opt.text} />
                                  </span>
                                  {isSelected && (
                                    <span className="shrink-0 text-[10px] font-bold uppercase text-emerald-700">
                                      Kunci
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {bsStatements && bsStatements.length > 0 && (
                          <div className="space-y-1.5">
                            {bsStatements.map((st) => {
                              const currentVal =
                                ((d.answer_key as { correct?: Record<string, 'BENAR' | 'SALAH'> }).correct || {})[
                                  st.id
                                ] || 'BENAR';
                              return (
                                <div
                                  key={st.id}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-1.5"
                                >
                                  <span className="text-xs text-slate-800 flex-1">
                                    <MathRichText text={st.text} />
                                  </span>
                                  <div className="flex items-center gap-1">
                                    {(['BENAR', 'SALAH'] as const).map((val) => (
                                      <button
                                        key={val}
                                        type="button"
                                        onClick={() =>
                                          updateImportDraft(idx, (cur) => ({
                                            ...cur,
                                            answer_key: {
                                              correct: {
                                                ...((cur.answer_key as { correct?: Record<string, 'BENAR' | 'SALAH'> })
                                                  .correct || {}),
                                                [st.id]: val,
                                              },
                                            },
                                            key_configured: true,
                                          }))
                                        }
                                        className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                                          currentVal === val
                                            ? 'bg-emerald-600 text-white'
                                            : 'border border-slate-300 bg-white text-slate-600'
                                        }`}
                                      >
                                        {val}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {matchPremises && matchTargets && matchPremises.length > 0 && (
                          <div className="space-y-1">
                            {matchPremises.map((pr, pIdx) => (
                              <div
                                key={pr.id}
                                className="flex items-center gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
                              >
                                <span className="flex-1 text-slate-800">{pr.text}</span>
                                <span className="text-slate-400">↔</span>
                                <span className="flex-1 font-medium text-emerald-800">
                                  {matchTargets[pIdx]?.text || '-'}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* PACKAGE CREATE/EDIT MODAL */}
      {pkgModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-xl bg-white p-6 border border-slate-200 my-8">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-display text-lg font-bold text-slate-900">
                {editingPkg ? 'Edit Paket Ujian' : 'Buat Paket Ujian Baru'}
              </h3>
              <button type="button" onClick={() => setPkgModalOpen(false)}>
                <X className="h-5 w-5 text-slate-500" />
              </button>
            </div>

            <form onSubmit={handleSavePkg} className="mt-4 space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700">Judul Naskah Ujian</label>
                  <input
                    type="text"
                    required
                    value={pkgForm.title}
                    onChange={(e) => setPkgForm((p) => ({ ...p, title: e.target.value }))}
                    placeholder="Contoh: Asesmen Sumatif Akhir Semester — Matematika"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700">Mata Pelajaran</label>
                  <input
                    type="text"
                    required
                    value={pkgForm.subject}
                    onChange={(e) => setPkgForm((p) => ({ ...p, subject: e.target.value }))}
                    placeholder="Matematika / Bahasa Inggris"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700">Durasi (Menit)</label>
                  <input
                    type="number"
                    min="5"
                    max="360"
                    value={pkgForm.duration_minutes}
                    onChange={(e) =>
                      setPkgForm((p) => ({ ...p, duration_minutes: Number(e.target.value) || 90 }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700">Target Tingkat Kelas</label>
                  <input
                    type="text"
                    value={pkgForm.target_grade}
                    onChange={(e) => setPkgForm((p) => ({ ...p, target_grade: e.target.value.toUpperCase() }))}
                    placeholder="SEMUA atau X, XI, XII"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700">Target Jurusan</label>
                  <input
                    type="text"
                    value={pkgForm.target_major}
                    onChange={(e) => setPkgForm((p) => ({ ...p, target_major: e.target.value.toUpperCase() }))}
                    placeholder="SEMUA atau TKJ, OTO, IPA"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700">Token Ujian</label>
                  <div className="mt-1 flex gap-2">
                    <input
                      type="text"
                      required
                      value={pkgForm.token}
                      onChange={(e) => setPkgForm((p) => ({ ...p, token: e.target.value.toUpperCase() }))}
                      className="flex-1 rounded-lg border border-slate-300 px-3 py-2 font-mono uppercase"
                    />
                    <button
                      type="button"
                      onClick={randomizeToken}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold hover:bg-slate-100"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Acak
                    </button>
                  </div>
                </div>
                {auth.role === 'ADMIN' && (
                  <div>
                    <label className="block font-medium text-slate-700">Pemilik Paket (Guru)</label>
                    <select
                      value={pkgForm.teacher_id}
                      onChange={(e) => setPkgForm((p) => ({ ...p, teacher_id: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                    >
                      <option value="">Umum / Admin Sekolah</option>
                      {teachers.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name_with_title} ({t.subject})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block font-medium text-slate-700">Jadwal Mulai (WIB)</label>
                  <input
                    type="datetime-local"
                    required
                    value={pkgForm.start_time}
                    onChange={(e) => setPkgForm((p) => ({ ...p, start_time: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700">Jadwal Selesai (WIB)</label>
                  <input
                    type="datetime-local"
                    required
                    value={pkgForm.end_time}
                    onChange={(e) => setPkgForm((p) => ({ ...p, end_time: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-6 pt-2">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pkgForm.randomize_questions}
                    onChange={(e) => setPkgForm((p) => ({ ...p, randomize_questions: e.target.checked }))}
                    className="h-4 w-4 accent-[#1D4ED8]"
                  />
                  <span>Acak Urutan Soal per NISN</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pkgForm.randomize_options}
                    onChange={(e) => setPkgForm((p) => ({ ...p, randomize_options: e.target.checked }))}
                    className="h-4 w-4 accent-[#1D4ED8]"
                  />
                  <span>Acak Posisi Opsi Jawaban</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pkgForm.is_active}
                    onChange={(e) => setPkgForm((p) => ({ ...p, is_active: e.target.checked }))}
                    className="h-4 w-4 accent-[#16A34A]"
                  />
                  <span>Aktifkan Paket</span>
                </label>
              </div>

              {errorMsg && <p className="text-xs font-medium text-red-700">{errorMsg}</p>}

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setPkgModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-slate-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#1D4ED8] px-5 py-2 font-semibold text-white hover:bg-[#1e40af]"
                >
                  Simpan Paket Ujian
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* QUESTION EDITOR MODAL */}
      {qModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-3xl rounded-xl bg-white p-6 border border-slate-200 my-8 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-display text-lg font-bold text-slate-900">
                {editingQ ? 'Edit Butir Soal' : 'Tambah Butir Soal Baru'}
              </h3>
              <button type="button" onClick={() => setQModalOpen(false)}>
                <X className="h-5 w-5 text-slate-500" />
              </button>
            </div>

            <form onSubmit={handleSaveQuestion} className="mt-4 space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700">Tipe Soal AKM / ANBK</label>
                  <select
                    value={qType}
                    onChange={(e) => setQType(e.target.value as QuestionType)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-medium"
                  >
                    <option value="PG_BIASA">Pilihan Ganda Biasa (A–E)</option>
                    <option value="PG_KOMPLEKS">Pilihan Ganda Kompleks (Multi Jawaban)</option>
                    <option value="BENAR_SALAH">Benar / Salah (Tabel Pernyataan)</option>
                    <option value="MENJODOHKAN">Menjodohkan (Premis &amp; Pasangan)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700">Bobot Nilai</label>
                  <input
                    type="number"
                    min="0.5"
                    step="0.5"
                    value={qWeight}
                    onChange={(e) => setQWeight(Number(e.target.value) || 1)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700">
                  Pertanyaan (Mendukung LaTeX <code className="font-mono text-xs">$...$</code> dan{' '}
                  <code className="font-mono text-xs">$$...$$</code>)
                </label>
                <textarea
                  rows={4}
                  required
                  value={qPrompt}
                  onChange={(e) => setQPrompt(e.target.value)}
                  placeholder="Tulis pertanyaan di sini... Contoh rumus: $\frac{1}{2}mv^2$"
                  className="mt-1 w-full rounded-lg border border-slate-300 p-3 text-sm"
                />
                {qPrompt.includes('$') && (
                  <div className="mt-2 rounded-lg border border-blue-200 bg-blue-50/50 p-3 text-xs">
                    <div className="font-semibold text-[#1D4ED8] mb-1">Pratinjau Rumus LaTeX:</div>
                    <MathRichText text={qPrompt} className="text-sm text-slate-900" />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700">Gambar Pendukung Soal</span>
                    {!canUploadImage && (
                      <span className="text-[11px] font-medium text-amber-700">
                        Dibatasi Admin Sekolah
                      </span>
                    )}
                  </div>
                  {canUploadImage ? (
                    <div className="mt-2 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1e40af] cursor-pointer transition-colors">
                          <ImagePlus className="h-3.5 w-3.5" />
                          <span>{qImageBusy ? 'Memproses...' : 'Import Gambar (.PNG/.JPG)'}</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                            disabled={qImageBusy}
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) {
                                void handleImportQuestionImage(file);
                              }
                              e.target.value = '';
                            }}
                            className="sr-only"
                          />
                        </label>
                        {qImageUrl && (
                          <button
                            type="button"
                            onClick={() => setQImageUrl('')}
                            className="rounded border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50"
                          >
                            Hapus Gambar
                          </button>
                        )}
                      </div>

                      {qImageUrl.startsWith('data:image/') ? (
                        <div className="flex items-center justify-between gap-2 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] text-emerald-900">
                          <span>Gambar lokal siap disimpan ke soal.</span>
                          <button
                            type="button"
                            onClick={() => setQImageUrl('')}
                            className="font-semibold underline"
                          >
                            Pakai URL
                          </button>
                        </div>
                      ) : (
                        <input
                          type="url"
                          value={qImageUrl}
                          onChange={(e) => setQImageUrl(e.target.value)}
                          placeholder="Atau tempel URL gambar HTTPS (https://...)"
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                        />
                      )}

                      {qImageUrl && isSafeDisplayUrl(qImageUrl) && (
                        <div className="rounded-lg border border-slate-200 bg-white p-2 flex justify-center">
                          <img
                            src={qImageUrl}
                            alt="Pratinjau gambar soal"
                            referrerPolicy="no-referrer"
                            className="max-h-28 w-auto object-contain rounded"
                          />
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="mt-1.5 text-[11px] text-slate-500">
                      Hubungi Admin Sekolah untuk mengaktifkan izin sisip gambar pada akun Anda.
                    </p>
                  )}
                </div>

                <div>
                  <span className="text-xs font-semibold text-slate-700">URL Audio Listening (MP3 HTTPS)</span>
                  <div className="mt-2 space-y-2">
                    <input
                      type="url"
                      value={qAudioUrl}
                      onChange={(e) => setQAudioUrl(e.target.value)}
                      placeholder="https://... (tautan file MP3/audio publik)"
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-1 text-xs text-slate-600">
                        Maks putar:
                        <input
                          type="number"
                          min="1"
                          max="10"
                          value={qAudioMaxPlays}
                          onChange={(e) => setQAudioMaxPlays(Number(e.target.value) || 2)}
                          className="w-12 rounded border border-slate-300 bg-white px-1.5 py-1 font-mono text-xs"
                        />
                      </label>
                      {qAudioUrl && (
                        <button
                          type="button"
                          onClick={() => setQAudioUrl('')}
                          className="text-xs text-red-600 hover:underline"
                        >
                          Hapus Audio
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {(qType === 'PG_BIASA' || qType === 'PG_KOMPLEKS') && (
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-700">
                    Pilihan Jawaban &amp; Kunci ({qType === 'PG_BIASA' ? 'Pilih 1 benar' : 'Centang semua jawaban benar'})
                  </div>
                  {pgItems.map((item, idx) => (
                    <div key={item.key} className="flex items-center gap-2.5">
                      {qType === 'PG_BIASA' ? (
                        <input
                          type="radio"
                          name="pg-correct"
                          checked={pgCorrect === item.key}
                          onChange={() => setPgCorrect(item.key)}
                          className="h-4 w-4 accent-[#16A34A]"
                        />
                      ) : (
                        <input
                          type="checkbox"
                          checked={pgKompleksCorrect.includes(item.key)}
                          onChange={(e) => {
                            setPgKompleksCorrect((prev) =>
                              e.target.checked
                                ? [...prev, item.key]
                                : prev.filter((k) => k !== item.key)
                            );
                          }}
                          className="h-4 w-4 accent-[#16A34A]"
                        />
                      )}
                      <span className="w-6 font-mono font-bold text-slate-700">{item.key}.</span>
                      <input
                        type="text"
                        value={item.text}
                        onChange={(e) => {
                          const next = [...pgItems];
                          next[idx] = { ...item, text: e.target.value };
                          setPgItems(next);
                        }}
                        placeholder={`Teks opsi ${item.key} (mendukung $LaTeX$)`}
                        className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  ))}
                </div>
              )}

              {qType === 'BENAR_SALAH' && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700">Tabel Pernyataan Benar / Salah</span>
                    <button
                      type="button"
                      onClick={() =>
                        setBsStatements((p) => [
                          ...p,
                          { id: `s${p.length + 1}`, text: '', key: 'BENAR' },
                        ])
                      }
                      className="text-xs font-semibold text-[#1D4ED8] hover:underline"
                    >
                      + Tambah Baris
                    </button>
                  </div>
                  {bsStatements.map((st, idx) => (
                    <div key={st.id} className="flex items-center gap-2">
                      <span className="font-mono text-xs text-slate-500 w-5">{idx + 1}.</span>
                      <input
                        type="text"
                        value={st.text}
                        onChange={(e) => {
                          const next = [...bsStatements];
                          next[idx] = { ...st, text: e.target.value };
                          setBsStatements(next);
                        }}
                        placeholder="Tulis pernyataan..."
                        className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                      <select
                        value={st.key}
                        onChange={(e) => {
                          const next = [...bsStatements];
                          next[idx] = { ...st, key: e.target.value as 'BENAR' | 'SALAH' };
                          setBsStatements(next);
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-semibold"
                      >
                        <option value="BENAR">BENAR</option>
                        <option value="SALAH">SALAH</option>
                      </select>
                      {bsStatements.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setBsStatements((p) => p.filter((_, i) => i !== idx))}
                          className="p-1 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {qType === 'MENJODOHKAN' && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700">Pasangan Premis &amp; Jawaban Tepat</span>
                    <button
                      type="button"
                      onClick={() =>
                        setMatchPairs((p) => [...p, { id: String(p.length + 1), premise: '', match: '' }])
                      }
                      className="text-xs font-semibold text-[#1D4ED8] hover:underline"
                    >
                      + Tambah Pasangan
                    </button>
                  </div>
                  {matchPairs.map((pair, idx) => (
                    <div key={pair.id} className="grid grid-cols-1 sm:grid-cols-11 gap-2 items-center">
                      <input
                        type="text"
                        value={pair.premise}
                        onChange={(e) => {
                          const next = [...matchPairs];
                          next[idx] = { ...pair, premise: e.target.value };
                          setMatchPairs(next);
                        }}
                        placeholder={`Premis ${idx + 1}`}
                        className="sm:col-span-5 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                      <span className="hidden sm:block text-center text-slate-400">↔</span>
                      <input
                        type="text"
                        value={pair.match}
                        onChange={(e) => {
                          const next = [...matchPairs];
                          next[idx] = { ...pair, match: e.target.value };
                          setMatchPairs(next);
                        }}
                        placeholder={`Pasangan ${idx + 1}`}
                        className="sm:col-span-4 rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                      {matchPairs.length > 2 && (
                        <button
                          type="button"
                          onClick={() => setMatchPairs((p) => p.filter((_, i) => i !== idx))}
                          className="sm:col-span-1 p-1 text-slate-400 hover:text-red-600 justify-self-center"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {errorMsg && (
                <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="flex justify-end gap-3 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setQModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-slate-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#1D4ED8] px-5 py-2 font-semibold text-white hover:bg-[#1e40af]"
                >
                  Simpan Butir Soal
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
