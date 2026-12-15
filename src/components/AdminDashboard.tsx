import {
  Activity,
  BarChart3,
  BellRing,
  Building2,
  Check,
  ClipboardList,
  CreditCard,
  Database,
  DoorOpen,
  Download,
  FilePlus2,
  FileSpreadsheet,
  FileUp,
  GraduationCap,
  ImagePlus,
  LogOut,
  Menu,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  StopCircle,
  Ticket,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PRIMARY_ADMIN_EMAIL } from '../firebase';
import {
  assignStudentsRoom,
  createOrUpdateStudent,
  createTeacher,
  deleteStudent,
  deleteTeacher,
  forceFinishAllSessions,
  forceFinishSession,
  gradePendingSessionsForStaff,
  importStudentsBulk,
  importTeachersBulk,
  listExamPackages,
  listExamSessions,
  listStudents,
  listTeachers,
  saveSchoolSettings,
  seedDemoDataToFirestore,
  sendProctorWarning,
  subscribeExamSessions,
  toggleStudentStatus,
  updateTeacher,
} from '../services/firestoreCbt';
import type {
  AuthSession,
  ExamPackage,
  ExamSessionRecord,
  SchoolSettings,
  Student,
  Teacher,
} from '../types/cbt';
import {
  downloadTeachersExcel,
  parseStudentsFromFile,
  parseTeachersFromFile,
} from '../utils/clientImporter';
import {
  compressLogoFileToDataUrl,
  DEFAULT_SCHOOL_LOGO_URL,
  formatCountdown,
  formatParticipantNumberClient,
  formatWibDateTime,
  resolveSchoolLogoSrc,
} from '../utils/formatters';
import { PrintDocumentsView } from './PrintDocumentsView';
import { QuestionBankManager } from './QuestionBankManager';
import { ResultsAndAnalysisTab } from './ResultsAndAnalysisTab';

interface AdminDashboardProps {
  auth: AuthSession;
  school: SchoolSettings;
  onRefreshSchool: () => Promise<void>;
  onLogout: () => void;
}

type AdminSection =
  | 'MONITOR'
  | 'IDENTITY'
  | 'PACKAGES'
  | 'TEACHERS'
  | 'STUDENTS'
  | 'ROOMS'
  | 'KARTU'
  | 'DAFTAR_HADIR'
  | 'QUESTIONS'
  | 'IMPORT'
  | 'RESULTS';

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  auth,
  school,
  onRefreshSchool,
  onLogout,
}) => {
  const [section, setSection] = useState<AdminSection>('MONITOR');
  const [resultsSubTab, setResultsSubTab] = useState<'REKAP' | 'ANALISIS'>('REKAP');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Shared Admin state
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [packages, setPackages] = useState<ExamPackage[]>([]);
  const [sessions, setSessions] = useState<ExamSessionRecord[]>([]);

  // Monitoring live sync toggle
  const [liveSync, setLiveSync] = useState(true);
  const [seedBusy, setSeedBusy] = useState(false);

  // 1. School Identity form
  const [idForm, setIdForm] = useState({
    school_name: school.school_name,
    header_subtitle: school.header_subtitle,
    portal_title: school.portal_title,
    logo_url: school.logo_url,
    participant_no_template: school.participant_no_template,
    default_token: school.default_token,
    default_duration: school.default_duration,
    show_score_to_student: school.show_score_to_student,
  });
  const [idLogoBusy, setIdLogoBusy] = useState(false);
  const [idSavedMsg, setIdSavedMsg] = useState<string | null>(null);
  const [idErrorMsg, setIdErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setIdForm({
      school_name: school.school_name,
      header_subtitle: school.header_subtitle,
      portal_title: school.portal_title,
      logo_url: school.logo_url,
      participant_no_template: school.participant_no_template,
      default_token: school.default_token,
      default_duration: school.default_duration,
      show_score_to_student: school.show_score_to_student,
    });
  }, [
    school.school_name,
    school.header_subtitle,
    school.portal_title,
    school.logo_url,
    school.participant_no_template,
    school.default_token,
    school.default_duration,
    school.show_score_to_student,
  ]);

  // 3. Teachers form & bulk import
  const [teacherMode, setTeacherMode] = useState<'SINGLE' | 'BULK'>('SINGLE');
  const [teacherForm, setTeacherForm] = useState({
    nip: '',
    name_with_title: '',
    subject: '',
    email: '',
    pin: '',
    allow_image_upload: false,
  });
  const [teacherPasteText, setTeacherPasteText] = useState('');
  const [teacherBusy, setTeacherBusy] = useState(false);
  const [teacherMsg, setTeacherMsg] = useState<string | null>(null);

  // 4. Students form
  const [studentForm, setStudentForm] = useState({
    nisn: '',
    full_name: '',
    grade_level: 'X',
    major: 'TKJ',
    class_name: 'X TKJ 1',
    room: 'Ruang CBT 01',
    session_shift: 'Sesi 1',
  });
  const [studentSearch, setStudentSearch] = useState('');
  const [studentMsg, setStudentMsg] = useState<string | null>(null);

  // 5. Cross-Major Rooms
  const [roomFilterGrade, setRoomFilterGrade] = useState('ALL');
  const [roomFilterMajor, setRoomFilterMajor] = useState('ALL');
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(new Set());
  const [targetRoomName, setTargetRoomName] = useState('Ruang CBT 01');
  const [targetShiftName, setTargetShiftName] = useState('Sesi 1');
  const [roomMsg, setRoomMsg] = useState<string | null>(null);

  // 7. Real-Time Monitoring warning modal
  const [warnTarget, setWarnTarget] = useState<ExamSessionRecord | null>(null);
  const [warnMessage, setWarnMessage] = useState(
    'Peringatan Pengawas: Harap tetap fokus pada layar ujian dan tidak membuka jendela lain!'
  );
  const [monitorMsg, setMonitorMsg] = useState<string | null>(null);

  const loadTeachers = useCallback(async () => {
    const data = await listTeachers();
    setTeachers(data);
  }, []);

  const loadStudents = useCallback(async () => {
    const data = await listStudents();
    setStudents(data);
  }, []);

  const loadPackages = useCallback(async () => {
    const data = await listExamPackages(auth);
    setPackages(data);
  }, [auth]);

  const loadSessions = useCallback(async () => {
    const list = await listExamSessions(auth);
    const graded = await gradePendingSessionsForStaff(list);
    setSessions(graded);
  }, [auth]);

  useEffect(() => {
    loadTeachers();
    loadStudents();
    loadPackages();
    loadSessions();
  }, [loadTeachers, loadStudents, loadPackages, loadSessions]);

  // Real-time Firestore monitor listener when liveSync is enabled
  useEffect(() => {
    if (!liveSync) return;
    const unsub = subscribeExamSessions(auth, async (list) => {
      const graded = await gradePendingSessionsForStaff(list);
      setSessions(graded);
    });
    return () => unsub();
  }, [auth, liveSync]);

  const handleLoadDemoData = async () => {
    setSeedBusy(true);
    setMonitorMsg(null);
    try {
      const data = await seedDemoDataToFirestore(auth.uid || '');
      await Promise.all([loadStudents(), loadPackages(), loadTeachers()]);
      setMonitorMsg(
        `Data contoh berhasil dimuat ke Cloud Firestore (${data.studentsAdded} siswa & ${data.packagesAdded} paket AKM baru ditambahkan, token: ANBK26).`
      );
    } catch (err) {
      setMonitorMsg(err instanceof Error ? err.message : 'Gagal memuat data contoh.');
    } finally {
      setSeedBusy(false);
    }
  };

  // Save school identity
  const handleSaveIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    setIdSavedMsg(null);
    setIdErrorMsg(null);
    try {
      await saveSchoolSettings(auth.uid || '', idForm);
      await onRefreshSchool();
      setIdSavedMsg('Identitas sekolah dan konfigurasi berhasil disimpan ke Cloud Firestore.');
    } catch (err) {
      setIdErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan identitas sekolah.');
    }
  };

  const handleImportLogoFile = async (file: File) => {
    setIdLogoBusy(true);
    setIdSavedMsg(null);
    setIdErrorMsg(null);
    try {
      const dataUrl = await compressLogoFileToDataUrl(file);
      const nextForm = { ...idForm, logo_url: dataUrl };
      setIdForm(nextForm);
      await saveSchoolSettings(auth.uid || '', nextForm);
      await onRefreshSchool();
      setIdSavedMsg('Logo berhasil diimpor dari perangkat dan langsung diterapkan ke seluruh halaman.');
    } catch (err) {
      setIdErrorMsg(err instanceof Error ? err.message : 'Gagal mengimpor logo sekolah.');
    } finally {
      setIdLogoBusy(false);
    }
  };

  const handleResetLogo = async () => {
    setIdLogoBusy(true);
    setIdSavedMsg(null);
    setIdErrorMsg(null);
    try {
      const nextForm = { ...idForm, logo_url: DEFAULT_SCHOOL_LOGO_URL };
      setIdForm(nextForm);
      await saveSchoolSettings(auth.uid || '', nextForm);
      await onRefreshSchool();
      setIdSavedMsg('Logo dikembalikan ke lambang default dan diterapkan ke seluruh halaman.');
    } catch (err) {
      setIdErrorMsg(err instanceof Error ? err.message : 'Gagal mereset logo sekolah.');
    } finally {
      setIdLogoBusy(false);
    }
  };

  // Teachers CRUD + Bulk Import + Excel Export
  const handleCreateTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeacherMsg(null);
    try {
      await createTeacher(auth.uid || '', {
        nip: teacherForm.nip,
        name_with_title: teacherForm.name_with_title,
        subject: teacherForm.subject,
        email: teacherForm.email,
        pin_code: teacherForm.pin,
        allow_image_upload: teacherForm.allow_image_upload,
      });
      setTeacherForm({
        nip: '',
        name_with_title: '',
        subject: '',
        email: '',
        pin: '',
        allow_image_upload: false,
      });
      setTeacherMsg('Data guru berhasil disimpan ke Cloud Firestore.');
      await loadTeachers();
    } catch (err) {
      setTeacherMsg(err instanceof Error ? err.message : 'Gagal menambah guru.');
    }
  };

  const handleImportTeachersFile = async (file: File) => {
    setTeacherBusy(true);
    setTeacherMsg(null);
    try {
      const parsed = await parseTeachersFromFile(file);
      if (parsed.length === 0) {
        setTeacherMsg('Tidak ada baris data guru yang valid pada berkas tersebut.');
        return;
      }
      const imported = await importTeachersBulk(auth.uid || '', parsed);
      setTeacherMsg(`${imported} data guru berhasil diimpor ke Cloud Firestore.`);
      await loadTeachers();
    } catch (err) {
      setTeacherMsg(err instanceof Error ? err.message : 'Gagal mengimpor file guru.');
    } finally {
      setTeacherBusy(false);
    }
  };

  const handleImportTeachersPaste = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeacherMsg(null);
    const lines = teacherPasteText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      setTeacherMsg('Tempelkan baris data guru terlebih dahulu.');
      return;
    }

    const parsedRows: Array<{
      nip: string;
      name_with_title: string;
      subject: string;
      email: string;
      pin_code: string;
      allow_image_upload: boolean;
    }> = [];

    for (const line of lines) {
      const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
      const cols = line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
      if (cols.length < 3) continue;
      if (cols[0].toLowerCase().includes('nip') && cols[1].toLowerCase().includes('nama')) {
        continue;
      }
      const hasEmailAtCol3 = (cols[3] || '').includes('@');
      const email = hasEmailAtCol3 ? cols[3].toLowerCase() : (cols[4] || '').includes('@') ? cols[4].toLowerCase() : '';
      const pin = hasEmailAtCol3 ? (cols[4] || '123456') : (cols[3] || '123456');
      const allowRaw = (hasEmailAtCol3 ? cols[5] : cols[4] || '').toLowerCase();
      const allowImg = ['ya', 'yes', '1', 'true', 'aktif', 'izin', 'diizinkan'].includes(allowRaw);
      parsedRows.push({
        nip: cols[0],
        name_with_title: cols[1],
        subject: cols[2],
        email,
        pin_code: pin,
        allow_image_upload: allowImg,
      });
    }

    if (parsedRows.length === 0) {
      setTeacherMsg(
        'Format baris tidak terbaca. Gunakan format: NIP, Nama & Gelar, Mapel, Email Google, PIN, IzinGambar (opsional).'
      );
      return;
    }

    setTeacherBusy(true);
    try {
      const imported = await importTeachersBulk(auth.uid || '', parsedRows);
      setTeacherPasteText('');
      setTeacherMsg(`${imported} data guru berhasil disimpan ke Cloud Firestore.`);
      await loadTeachers();
    } catch (err) {
      setTeacherMsg(err instanceof Error ? err.message : 'Gagal menyimpan data tempel.');
    } finally {
      setTeacherBusy(false);
    }
  };

  const handleDownloadTeachersExcel = async () => {
    await downloadTeachersExcel(teachers);
  };

  const handleToggleTeacherImage = async (t: Teacher) => {
    await updateTeacher(t, { allow_image_upload: !t.allow_image_upload });
    await loadTeachers();
  };

  const handleDeleteTeacher = async (t: Teacher) => {
    await deleteTeacher(t);
    await loadTeachers();
  };

  // Students CRUD & Access Toggle
  const handleCreateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setStudentMsg(null);
    try {
      await createOrUpdateStudent(auth.uid || '', {
        ...studentForm,
        seat_order: students.length + 1,
      });
      setStudentForm((p) => ({ ...p, nisn: '', full_name: '' }));
      setStudentMsg('Siswa berhasil ditambahkan ke Cloud Firestore.');
      await loadStudents();
    } catch (err) {
      setStudentMsg(err instanceof Error ? err.message : 'Gagal menambah siswa.');
    }
  };

  const handleImportStudents = async (file: File) => {
    try {
      const parsed = await parseStudentsFromFile(file);
      if (parsed.length === 0) {
        setStudentMsg('Tidak ada data siswa yang valid pada berkas.');
        return;
      }
      const imported = await importStudentsBulk(auth.uid || '', parsed, students.length);
      setStudentMsg(`${imported} data siswa berhasil diimpor / diperbarui di Cloud Firestore.`);
      await loadStudents();
    } catch (err) {
      setStudentMsg(err instanceof Error ? err.message : 'Gagal mengimpor siswa.');
    }
  };

  const handleToggleStudentStatus = async (s: Student) => {
    const next = s.status === 'AKTIF' ? 'NONAKTIF' : 'AKTIF';
    await toggleStudentStatus(s.id, next);
    await loadStudents();
  };

  const handleDeleteStudent = async (id: string) => {
    await deleteStudent(id);
    await loadStudents();
  };

  // Cross-major room assignment
  const roomGrades = useMemo(() => [...new Set(students.map((s) => s.grade_level))].sort(), [students]);
  const roomMajors = useMemo(() => [...new Set(students.map((s) => s.major))].sort(), [students]);

  const roomFilteredStudents = useMemo(() => {
    return students.filter((s) => {
      if (roomFilterGrade !== 'ALL' && s.grade_level !== roomFilterGrade) return false;
      if (roomFilterMajor !== 'ALL' && s.major !== roomFilterMajor) return false;
      return true;
    });
  }, [students, roomFilterGrade, roomFilterMajor]);

  const handleAssignRooms = async () => {
    if (selectedStudentIds.size === 0 || !targetRoomName.trim()) return;
    await assignStudentsRoom([...selectedStudentIds], targetRoomName.trim(), targetShiftName.trim());
    setRoomMsg(
      `${selectedStudentIds.size} siswa berhasil digabungkan ke ${targetRoomName} (${targetShiftName}).`
    );
    setSelectedStudentIds(new Set());
    await loadStudents();
  };

  // Real-time monitoring actions
  const handleSendWarning = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!warnTarget) return;
    await sendProctorWarning(warnTarget.id, warnTarget.warning_seq || 0, warnMessage);
    setMonitorMsg(`Peringatan terkirim (memicu alarm & pop-up) ke layar ${warnTarget.student_name}.`);
    setWarnTarget(null);
    await loadSessions();
  };

  const handleForceFinishOne = async (s: ExamSessionRecord) => {
    await forceFinishSession(s);
    setMonitorMsg(`Ujian peserta ${s.student_name} dihentikan paksa dan nilainya telah direkap.`);
    await loadSessions();
  };

  const handleForceFinishAll = async () => {
    const finishedCount = await forceFinishAllSessions(activeSessions);
    setMonitorMsg(`${finishedCount} sesi ujian yang sedang berjalan diselesaikan secara serentak.`);
    await loadSessions();
  };

  const navItems: Array<{ id: AdminSection; label: string; icon: React.ReactNode }> = [
    { id: 'MONITOR', label: 'Monitoring Ujian', icon: <Activity className="h-4 w-4 shrink-0" /> },
    { id: 'IDENTITY', label: 'Identitas Sekolah', icon: <Building2 className="h-4 w-4 shrink-0" /> },
    { id: 'PACKAGES', label: 'Paket Ujian & Jadwal', icon: <Ticket className="h-4 w-4 shrink-0" /> },
    { id: 'TEACHERS', label: 'Data Guru', icon: <Users className="h-4 w-4 shrink-0" /> },
    { id: 'STUDENTS', label: 'Data Siswa', icon: <GraduationCap className="h-4 w-4 shrink-0" /> },
    { id: 'ROOMS', label: 'Pembagian Ruang', icon: <DoorOpen className="h-4 w-4 shrink-0" /> },
    { id: 'KARTU', label: 'Kartu Ujian', icon: <CreditCard className="h-4 w-4 shrink-0" /> },
    { id: 'DAFTAR_HADIR', label: 'Daftar Hadir', icon: <ClipboardList className="h-4 w-4 shrink-0" /> },
    { id: 'QUESTIONS', label: 'Input Soal (A - E)', icon: <FilePlus2 className="h-4 w-4 shrink-0" /> },
    { id: 'IMPORT', label: 'Import / Upload File', icon: <FileUp className="h-4 w-4 shrink-0" /> },
    { id: 'RESULTS', label: 'Hasil Akhir Ujian', icon: <BarChart3 className="h-4 w-4 shrink-0" /> },
  ];

  const activeSessions = sessions.filter((s) => s.status === 'IN_PROGRESS');

  const previewParticipantNo = formatParticipantNumberClient(idForm.participant_no_template, {
    seat_order: 12,
    class_name: 'X TKJ 1',
    grade_level: 'X',
    major: 'TKJ',
    nisn: '0081234501',
    room: 'Ruang CBT 01',
  });

  const filteredStudentsList = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return students;
    return students.filter(
      (s) =>
        s.full_name.toLowerCase().includes(q) ||
        s.nisn.toLowerCase().includes(q) ||
        s.class_name.toLowerCase().includes(q) ||
        s.room.toLowerCase().includes(q)
    );
  }, [students, studentSearch]);

  const logoSrc = resolveSchoolLogoSrc(school.logo_url);

  const selectMenu = (id: AdminSection) => {
    setSection(id);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
      {/* Clean White Top Header (hidden during print) */}
      <header className="no-print bg-white border-b border-slate-200 px-4 sm:px-6 py-3 sticky top-0 z-30">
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

          {/* Mobile Drawer Toggle only (<640px) */}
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
        {/* Mobile Backdrop (<640px) */}
        {mobileMenuOpen && (
          <div
            className="sm:hidden fixed inset-0 z-30 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
        )}

        {/* Left Sidebar Navigation — ALWAYS on the left on >=640px, slide-out drawer on <640px */}
        <aside
          className={`no-print ${
            mobileMenuOpen
              ? 'fixed inset-y-0 left-0 z-40 flex w-64 shadow-xl'
              : 'hidden sm:flex sm:w-60 md:w-64'
          } shrink-0 flex-col justify-between border-r border-slate-800 bg-[#0B162C] text-white`}
        >
          <div className="flex-1 overflow-y-auto">
            <div className="px-5 pt-5 pb-4 border-b border-slate-800 flex items-center justify-between">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#3B82F6]">
                  ADMIN FULL AKSES
                </div>
                <div className="mt-0.5 text-sm font-bold text-white">
                  Administrator Sekolah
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

                    {/* Indented Left Sub-menu for Hasil Akhir Ujian */}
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

          {/* Sidebar Bottom Actions */}
          <div className="border-t border-slate-800 p-3 space-y-2 bg-[#0B162C]">
            <button
              type="button"
              disabled={seedBusy}
              onClick={handleLoadDemoData}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-blue-400/30 bg-[#1D4ED8]/20 px-3 py-2 text-xs font-semibold text-blue-200 hover:bg-[#1D4ED8]/35 hover:text-white disabled:opacity-60 whitespace-nowrap transition-colors"
            >
              <Database className="h-3.5 w-3.5" />
              {seedBusy ? 'Memuat...' : 'Muat Data Contoh'}
            </button>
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
          {/* 1. MONITORING UJIAN REAL-TIME */}
          {section === 'MONITOR' && (
            <div className="space-y-5">
              <div className="border-b border-slate-200 pb-4">
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  Monitoring Ujian
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                  {school.portal_title} · {school.school_name}
                </p>
              </div>

              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Pantau siswa yang sedang melaksanakan ujian secara langsung. Kirim{' '}
                <strong className="text-slate-900">
                  Peringatan Kecurangan (memicu alarm perangkat siswa)
                </strong>{' '}
                atau hentikan ujian secara individual maupun serentak.
              </p>

              <div className="flex flex-wrap items-center gap-2.5">
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={liveSync}
                    onChange={(e) => setLiveSync(e.target.checked)}
                    className="h-4 w-4 accent-[#1D4ED8] rounded"
                  />
                  <span>Sinkronisasi Live</span>
                </label>

                <button
                  type="button"
                  onClick={loadSessions}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Segarkan
                </button>

                <button
                  type="button"
                  disabled={activeSessions.length === 0}
                  onClick={handleForceFinishAll}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#EF4444] px-4 py-2 text-xs font-semibold text-white hover:bg-red-600 disabled:opacity-60 whitespace-nowrap"
                >
                  <StopCircle className="h-3.5 w-3.5" />
                  Selesaikan Semua{activeSessions.length > 0 ? ` (${activeSessions.length})` : ''}
                </button>
              </div>

              {monitorMsg && (
                <div className="flex items-center justify-between rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-medium text-blue-900">
                  <span>{monitorMsg}</span>
                  <button type="button" onClick={() => setMonitorMsg(null)}>
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm border-collapse">
                  <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-700">
                    <tr>
                      <th className="py-3 px-4 w-12">No</th>
                      <th className="py-3 px-4">NISN</th>
                      <th className="py-3 px-4">Nama Siswa</th>
                      <th className="py-3 px-4">Kelas / Jurusan</th>
                      <th className="py-3 px-4">Paket / Mata Pelajaran</th>
                      <th className="py-3 px-4">Mulai Ujian</th>
                      <th className="py-3 px-4">Pelanggaran</th>
                      <th className="py-3 px-4 text-right">Aksi Kontrol Admin</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {activeSessions.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-12 text-center text-sm text-slate-500">
                          Tidak ada siswa yang sedang mengerjakan ujian saat ini.
                        </td>
                      </tr>
                    ) : (
                      activeSessions.map((s, idx) => {
                        const answeredCount = Object.keys(s.answers || {}).length;
                        return (
                          <tr key={s.id} className="hover:bg-slate-50">
                            <td className="py-3 px-4 font-mono text-xs text-slate-500 tabular-nums">
                              {idx + 1}
                            </td>
                            <td className="py-3 px-4 font-mono text-xs text-slate-700">{s.nisn}</td>
                            <td className="py-3 px-4">
                              <div className="font-semibold text-slate-900">{s.student_name}</div>
                              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                                Progres: {answeredCount}/{s.total_questions || 0} · Sisa:{' '}
                                {formatCountdown(s.remaining_seconds)}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-700">
                              <div>{s.class_name} ({s.major})</div>
                              <div className="text-slate-500">{s.room}</div>
                            </td>
                            <td className="py-3 px-4 text-xs font-medium text-slate-800">
                              {s.subject || s.package_title}
                            </td>
                            <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">
                              {formatWibDateTime(s.started_at)}
                            </td>
                            <td className="py-3 px-4 font-mono text-xs font-bold tabular-nums">
                              <span
                                className={
                                  s.violations >= 2
                                    ? 'text-red-700'
                                    : s.violations > 0
                                      ? 'text-amber-700'
                                      : 'text-slate-600'
                                }
                              >
                                {s.violations}/3
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setWarnTarget(s)}
                                  className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                                >
                                  <BellRing className="h-3.5 w-3.5" />
                                  Peringatkan
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleForceFinishOne(s)}
                                  className="inline-flex items-center gap-1 rounded border border-red-300 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100"
                                >
                                  <StopCircle className="h-3.5 w-3.5" />
                                  Paksa Selesai
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 2. IDENTITAS SEKOLAH */}
          {section === 'IDENTITY' && (
            <div className="max-w-3xl space-y-6">
              <div className="border-b border-slate-200 pb-4">
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  Identitas Sekolah &amp; Konfigurasi Portal
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                  Atur logo instansi, judul portal, format nomor peserta dinamis, dan kebijakan tampilan nilai.
                </p>
              </div>

              <form onSubmit={handleSaveIdentity} className="rounded-xl border border-slate-200 bg-white p-6 space-y-4 text-sm">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700">Nama Sekolah</label>
                    <input
                      type="text"
                      required
                      value={idForm.school_name}
                      onChange={(e) => setIdForm((p) => ({ ...p, school_name: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700">Judul Portal</label>
                    <input
                      type="text"
                      required
                      value={idForm.portal_title}
                      onChange={(e) => setIdForm((p) => ({ ...p, portal_title: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700">Subjudul Header</label>
                    <input
                      type="text"
                      value={idForm.header_subtitle}
                      onChange={(e) => setIdForm((p) => ({ ...p, header_subtitle: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700 mb-2">
                      Logo Instansi / Sekolah
                    </label>
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col sm:flex-row sm:items-center gap-4">
                      <div className="h-20 w-20 rounded-xl border border-slate-200 bg-white p-1.5 flex items-center justify-center shrink-0 overflow-hidden">
                        <img
                          src={resolveSchoolLogoSrc(idForm.logo_url)}
                          alt="Pratinjau Logo Sekolah"
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-contain"
                        />
                      </div>

                      <div className="flex-1 min-w-0 space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex items-center gap-2 rounded-lg bg-[#1D4ED8] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1e40af] cursor-pointer transition-colors">
                            <ImagePlus className="h-4 w-4" />
                            <span>{idLogoBusy ? 'Memproses & Menerapkan...' : 'Import Gambar Logo (.PNG / .JPG / .WebP)'}</span>
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                              disabled={idLogoBusy}
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) {
                                  void handleImportLogoFile(file);
                                }
                                e.target.value = '';
                              }}
                              className="sr-only"
                            />
                          </label>

                          {idForm.logo_url !== DEFAULT_SCHOOL_LOGO_URL && (
                            <button
                              type="button"
                              disabled={idLogoBusy}
                              onClick={() => void handleResetLogo()}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Reset Default
                            </button>
                          )}
                        </div>

                        {idForm.logo_url.startsWith('data:image/') ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-900">
                            <span>Logo lokal terpasang dan tersinkron otomatis ke seluruh portal &amp; dokumen cetak.</span>
                            <button
                              type="button"
                              onClick={() => setIdForm((p) => ({ ...p, logo_url: '' }))}
                              className="font-semibold text-emerald-800 underline hover:text-emerald-950"
                            >
                              Ganti dengan URL
                            </button>
                          </div>
                        ) : (
                          <div>
                            <input
                              type="text"
                              value={idForm.logo_url}
                              onChange={(e) => setIdForm((p) => ({ ...p, logo_url: e.target.value }))}
                              placeholder="Atau tempel URL HTTPS logo (https://...)"
                              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs"
                            />
                          </div>
                        )}
                        <p className="text-[11px] text-slate-500">
                          Gambar dari perangkat akan dikompresi otomatis (maks. 256×256 px) dan langsung berubah di Header Ujian, Portal Siswa, Panel Guru, Kartu Ujian, dan Daftar Hadir.
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700">
                      Template Nomor Peserta Dinamis
                    </label>
                    <input
                      type="text"
                      value={idForm.participant_no_template}
                      onChange={(e) =>
                        setIdForm((p) => ({ ...p, participant_no_template: e.target.value }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2 font-mono text-sm"
                    />
                    <p className="mt-1 text-xs text-slate-500">
                      Variabel tersedia: <code className="font-mono">{'{NO}'}</code>,{' '}
                      <code className="font-mono">{'{NO4}'}</code>,{' '}
                      <code className="font-mono">{'{KELAS}'}</code>,{' '}
                      <code className="font-mono">{'{JURUSAN}'}</code>,{' '}
                      <code className="font-mono">{'{NISN}'}</code>,{' '}
                      <code className="font-mono">{'{RUANG}'}</code> · Pratinjau:{' '}
                      <strong className="font-mono text-[#1D4ED8]">{previewParticipantNo}</strong>
                    </p>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700">Token Default</label>
                    <input
                      type="text"
                      value={idForm.default_token}
                      onChange={(e) =>
                        setIdForm((p) => ({ ...p, default_token: e.target.value.toUpperCase() }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2 font-mono uppercase"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700">Durasi Default (Menit)</label>
                    <input
                      type="number"
                      min="10"
                      max="360"
                      value={idForm.default_duration}
                      onChange={(e) =>
                        setIdForm((p) => ({ ...p, default_duration: Number(e.target.value) || 90 }))
                      }
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2 font-mono"
                    />
                  </div>

                  <div className="sm:col-span-2 rounded-lg border border-blue-200 bg-blue-50/70 p-3 text-xs text-blue-950">
                    <strong>Autentikasi Cloud Firestore:</strong> Panel Admin Sekolah diamankan menggunakan Google Sign-In (<span className="font-mono">{auth.email || PRIMARY_ADMIN_EMAIL}</span>).
                  </div>
                </div>

                <label className="flex items-center gap-2.5 pt-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={idForm.show_score_to_student}
                    onChange={(e) =>
                      setIdForm((p) => ({ ...p, show_score_to_student: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[#1D4ED8]"
                  />
                  <span>Tampilkan nilai akhir langsung ke siswa setelah ujian selesai</span>
                </label>

                {idErrorMsg && (
                  <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-900">
                    {idErrorMsg}
                  </p>
                )}

                {idSavedMsg && (
                  <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-900">
                    {idSavedMsg}
                  </p>
                )}

                <div className="pt-2">
                  <button
                    type="submit"
                    className="rounded-lg bg-[#1D4ED8] px-6 py-2.5 font-semibold text-white hover:bg-[#1e40af]"
                  >
                    Simpan Pengaturan Sekolah
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* 3. PAKET UJIAN & JADWAL */}
          {section === 'PACKAGES' && (
            <QuestionBankManager
              auth={auth}
              teachers={teachers}
              viewMode="PACKAGES"
              onPackagesChanged={loadPackages}
            />
          )}

          {/* 4. DATA GURU & KONTROL IZIN GAMBAR */}
          {section === 'TEACHERS' && (
            <div className="space-y-5">
              <div className="border-b border-slate-200 pb-4">
                <h1 className="font-display text-2xl font-bold text-slate-900">Data Guru</h1>
                <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                  {school.portal_title} · {school.school_name}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                <p className="text-xs sm:text-sm text-slate-700">
                  Total: <strong className="tabular-nums">{teachers.length}</strong> akun guru
                  individual · Gunakan mode <strong>Import Massal</strong> untuk memasukkan seluruh
                  data guru sekaligus via Excel, CSV, atau tempel tabel.
                </p>
                <div>
                  <button
                    type="button"
                    onClick={handleDownloadTeachersExcel}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5 text-slate-500" />
                    Unduh Daftar Guru (.xlsx)
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
                <div className="inline-flex rounded-lg bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setTeacherMode('SINGLE')}
                    className={`rounded-md px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      teacherMode === 'SINGLE'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Input Satuan
                  </button>
                  <button
                    type="button"
                    onClick={() => setTeacherMode('BULK')}
                    className={`rounded-md px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      teacherMode === 'BULK'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Import Massal (Excel / CSV / Tempel)
                  </button>
                </div>

                {teacherMode === 'SINGLE' ? (
                  <form onSubmit={handleCreateTeacher} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          NIP / Kode Guru
                        </label>
                        <input
                          type="text"
                          required
                          value={teacherForm.nip}
                          onChange={(e) => setTeacherForm((p) => ({ ...p, nip: e.target.value }))}
                          placeholder="Contoh: 198501012010011"
                          className="w-full rounded-lg border border-slate-300 px-3 py-2.5 font-mono text-xs focus:border-[#1D4ED8] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Nama Lengkap &amp; Gelar
                        </label>
                        <input
                          type="text"
                          required
                          value={teacherForm.name_with_title}
                          onChange={(e) =>
                            setTeacherForm((p) => ({ ...p, name_with_title: e.target.value }))
                          }
                          placeholder="Contoh: Diah Indrawati, S.T."
                          className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-xs focus:border-[#1D4ED8] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Mata Pelajaran
                        </label>
                        <input
                          type="text"
                          required
                          value={teacherForm.subject}
                          onChange={(e) =>
                            setTeacherForm((p) => ({ ...p, subject: e.target.value }))
                          }
                          placeholder="Contoh: Produktif TKJ"
                          className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-xs focus:border-[#1D4ED8] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          Email Google Guru
                        </label>
                        <input
                          type="email"
                          required
                          value={teacherForm.email}
                          onChange={(e) =>
                            setTeacherForm((p) => ({ ...p, email: e.target.value }))
                          }
                          placeholder="guru@sekolah.sch.id"
                          className="w-full rounded-lg border border-slate-300 px-3 py-2.5 font-mono text-xs focus:border-[#1D4ED8] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">
                          PIN Login Guru
                        </label>
                        <input
                          type="text"
                          required
                          value={teacherForm.pin}
                          onChange={(e) => setTeacherForm((p) => ({ ...p, pin: e.target.value }))}
                          placeholder="Contoh: 123456"
                          className="w-full rounded-lg border border-slate-300 px-3 py-2.5 font-mono text-xs focus:border-[#1D4ED8] focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={teacherForm.allow_image_upload}
                          onChange={(e) =>
                            setTeacherForm((p) => ({ ...p, allow_image_upload: e.target.checked }))
                          }
                          className="h-4 w-4 accent-[#1D4ED8]"
                        />
                        <span>Izinkan guru ini menyisipkan gambar pada naskah soal</span>
                      </label>

                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#16A34A] px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                      >
                        <Plus className="h-4 w-4" />
                        Tambah Data Guru
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4">
                      <div className="text-xs text-slate-600">
                        <div className="font-semibold text-slate-800">
                          Unggah File Excel (.xlsx) atau CSV (.csv)
                        </div>
                        <div className="mt-0.5">
                          Urutan kolom: <code className="font-mono">NIP | Nama Lengkap | Mapel | Email | PIN | Izin Gambar (Ya/Tidak)</code>
                        </div>
                      </div>
                      <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1e40af] whitespace-nowrap">
                        <FileSpreadsheet className="h-4 w-4" />
                        {teacherBusy ? 'Mengimpor...' : 'Pilih Berkas Excel / CSV'}
                        <input
                          type="file"
                          accept=".xlsx,.xls,.csv"
                          className="hidden"
                          disabled={teacherBusy}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleImportTeachersFile(f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                    </div>

                    <form onSubmit={handleImportTeachersPaste} className="space-y-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          Atau Tempel Langsung Baris Tabel dari Excel / Spreadsheet
                        </label>
                        <textarea
                          rows={4}
                          value={teacherPasteText}
                          onChange={(e) => setTeacherPasteText(e.target.value)}
                          placeholder={
                            'SRT\tSAIDAH RISKY TANJUNG, S.KOM\tINFORMATIKA\tsaidah@guru.smk.belajar.id\t123429\tTidak\nFS\tFATNIKA SIREGAR, S.PD\tBAHASA INGGRIS\tfatnika@guru.smk.belajar.id\t123438\tYa'
                          }
                          className="w-full rounded-lg border border-slate-300 p-3 font-mono text-xs focus:border-[#1D4ED8] focus:outline-none"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={teacherBusy}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#16A34A] px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          Simpan Data Guru Massal
                        </button>
                      </div>
                    </form>
                  </div>
                )}
              </div>

              {teacherMsg && (
                <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-medium text-blue-900">
                  {teacherMsg}
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
                <table className="w-full text-left text-sm border-collapse">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                    <tr>
                      <th className="py-3 px-4">NIP / Kode</th>
                      <th className="py-3 px-4">Nama Guru</th>
                      <th className="py-3 px-4">Mata Pelajaran</th>
                      <th className="py-3 px-4">Email Google &amp; PIN</th>
                      <th className="py-3 px-4">Izin Sisip Gambar</th>
                      <th className="py-3 px-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {teachers.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-500">
                          Belum ada data guru terdaftar.
                        </td>
                      </tr>
                    ) : (
                      teachers.map((t) => (
                        <tr key={t.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4 font-mono text-xs text-slate-700">{t.nip}</td>
                          <td className="py-3 px-4 font-semibold text-slate-900">
                            {t.name_with_title}
                          </td>
                          <td className="py-3 px-4 text-slate-700">{t.subject}</td>
                          <td className="py-3 px-4 font-mono text-xs text-slate-600">
                            <div>{t.email || <span className="text-amber-700">(Belum ada email)</span>}</div>
                            <div className="text-slate-400">PIN: {t.pin_code || '123456'}</div>
                          </td>
                          <td className="py-3 px-4">
                            <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-medium">
                              <input
                                type="checkbox"
                                checked={t.allow_image_upload}
                                onChange={() => handleToggleTeacherImage(t)}
                                className="h-4 w-4 accent-[#16A34A]"
                              />
                              <span
                                className={
                                  t.allow_image_upload ? 'text-emerald-700' : 'text-slate-500'
                                }
                              >
                                {t.allow_image_upload ? 'Diizinkan' : 'Nonaktif'}
                              </span>
                            </label>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteTeacher(t)}
                              className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100"
                              title="Hapus Guru"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Hapus
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 5. DATA SISWA & KONTROL AKSES */}
          {section === 'STUDENTS' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
                <div>
                  <h1 className="font-display text-2xl font-bold text-slate-900">
                    Data Siswa &amp; Kontrol Akses Ujian
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                    Kelola peserta ujian, impor dari Excel/CSV, atau blokir/buka akses peserta secara instan.
                  </p>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap">
                  <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
                  Impor Siswa (.xlsx / .csv)
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleImportStudents(f);
                    }}
                  />
                </label>
              </div>

              <form
                onSubmit={handleCreateStudent}
                className="rounded-xl border border-slate-200 bg-white p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end text-xs"
              >
                <div>
                  <label className="block font-medium text-slate-600">NISN</label>
                  <input
                    type="text"
                    required
                    value={studentForm.nisn}
                    onChange={(e) => setStudentForm((p) => ({ ...p, nisn: e.target.value }))}
                    placeholder="00812345..."
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="block font-medium text-slate-600">Nama Lengkap</label>
                  <input
                    type="text"
                    required
                    value={studentForm.full_name}
                    onChange={(e) => setStudentForm((p) => ({ ...p, full_name: e.target.value }))}
                    placeholder="Nama peserta"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600">Tingkat</label>
                  <input
                    type="text"
                    value={studentForm.grade_level}
                    onChange={(e) =>
                      setStudentForm((p) => ({ ...p, grade_level: e.target.value.toUpperCase() }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600">Jurusan</label>
                  <input
                    type="text"
                    value={studentForm.major}
                    onChange={(e) =>
                      setStudentForm((p) => ({ ...p, major: e.target.value.toUpperCase() }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600">Kelas</label>
                  <input
                    type="text"
                    value={studentForm.class_name}
                    onChange={(e) => setStudentForm((p) => ({ ...p, class_name: e.target.value }))}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <button
                    type="submit"
                    className="w-full inline-flex items-center justify-center gap-1 rounded-lg bg-[#16A34A] px-3 py-2 font-semibold text-white hover:bg-emerald-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Tambah
                  </button>
                </div>
              </form>

              {studentMsg && (
                <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-medium text-blue-900">
                  {studentMsg}
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 flex items-center justify-between gap-3">
                  <input
                    type="text"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="Filter NISN, Nama, Kelas, atau Ruang..."
                    className="w-full max-w-sm rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  />
                  <span className="text-xs text-slate-500 tabular-nums">
                    Total: {filteredStudentsList.length} siswa
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm border-collapse">
                    <thead className="border-b border-slate-200 bg-white text-xs text-slate-500">
                      <tr>
                        <th className="py-3 px-4">NISN</th>
                        <th className="py-3 px-4">Nama Lengkap</th>
                        <th className="py-3 px-4">Kelas / Jurusan</th>
                        <th className="py-3 px-4">Ruang / Sesi</th>
                        <th className="py-3 px-4">Kontrol Akses</th>
                        <th className="py-3 px-4 text-right">Hapus</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {filteredStudentsList.map((s) => (
                        <tr key={s.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 font-mono text-xs text-slate-700">{s.nisn}</td>
                          <td className="py-2.5 px-4 font-semibold text-slate-900">{s.full_name}</td>
                          <td className="py-2.5 px-4 text-xs text-slate-700">
                            {s.class_name} ({s.major})
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-700">
                            {s.room} · {s.session_shift}
                          </td>
                          <td className="py-2.5 px-4">
                            <button
                              type="button"
                              onClick={() => handleToggleStudentStatus(s)}
                              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                                s.status === 'AKTIF'
                                  ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                                  : 'bg-red-100 text-red-800 hover:bg-red-200'
                              }`}
                            >
                              {s.status === 'AKTIF' ? (
                                <>
                                  <Check className="h-3.5 w-3.5" /> Aktif
                                </>
                              ) : (
                                <>
                                  <X className="h-3.5 w-3.5" /> Nonaktif
                                </>
                              )}
                            </button>
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => handleDeleteStudent(s.id)}
                              className="p-1.5 text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 6. PEMBAGIAN RUANG LINTAS JURUSAN */}
          {section === 'ROOMS' && (
            <div className="space-y-6">
              <div className="border-b border-slate-200 pb-4">
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  Pembagian Ruang Ujian Lintas Jurusan
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                  Saring siswa dari berbagai jurusan berbeda (misal X TKJ + X OTO), centang peserta, dan gabungkan ke satu ruang CBT.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white p-5 flex flex-wrap items-end justify-between gap-4 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Filter Tingkat</label>
                    <select
                      value={roomFilterGrade}
                      onChange={(e) => setRoomFilterGrade(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2"
                    >
                      <option value="ALL">Semua Tingkat</option>
                      {roomGrades.map((g) => (
                        <option key={g} value={g}>
                          Tingkat {g}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Filter Jurusan</label>
                    <select
                      value={roomFilterMajor}
                      onChange={(e) => setRoomFilterMajor(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2"
                    >
                      <option value="ALL">Semua Jurusan</option>
                      {roomMajors.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Ruang Tujuan</label>
                    <input
                      type="text"
                      value={targetRoomName}
                      onChange={(e) => setTargetRoomName(e.target.value)}
                      placeholder="Ruang CBT 01"
                      className="rounded-lg border border-slate-300 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Sesi</label>
                    <input
                      type="text"
                      value={targetShiftName}
                      onChange={(e) => setTargetShiftName(e.target.value)}
                      placeholder="Sesi 1"
                      className="rounded-lg border border-slate-300 px-3 py-2 w-28"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={selectedStudentIds.size === 0}
                    onClick={handleAssignRooms}
                    className="rounded-lg bg-[#1D4ED8] px-4 py-2 font-semibold text-white hover:bg-[#1e40af] disabled:opacity-50"
                  >
                    Gabungkan {selectedStudentIds.size} Siswa Terpilih
                  </button>
                </div>
              </div>

              {roomMsg && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900">
                  {roomMsg}
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
                <table className="w-full text-left text-sm border-collapse">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-500">
                    <tr>
                      <th className="py-3 px-4 w-10">
                        <input
                          type="checkbox"
                          checked={
                            roomFilteredStudents.length > 0 &&
                            roomFilteredStudents.every((s) => selectedStudentIds.has(s.id))
                          }
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedStudentIds(new Set(roomFilteredStudents.map((s) => s.id)));
                            } else {
                              setSelectedStudentIds(new Set());
                            }
                          }}
                          className="h-4 w-4 accent-[#1D4ED8]"
                        />
                      </th>
                      <th className="py-3 px-4">NISN &amp; Nama</th>
                      <th className="py-3 px-4">Tingkat / Jurusan</th>
                      <th className="py-3 px-4">Kelas</th>
                      <th className="py-3 px-4">Ruang Saat Ini</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {roomFilteredStudents.map((s) => {
                      const checked = selectedStudentIds.has(s.id);
                      return (
                        <tr
                          key={s.id}
                          onClick={() => {
                            setSelectedStudentIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(s.id)) next.delete(s.id);
                              else next.add(s.id);
                              return next;
                            });
                          }}
                          className={`cursor-pointer ${checked ? 'bg-blue-50/70' : 'hover:bg-slate-50'}`}
                        >
                          <td className="py-2.5 px-4" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setSelectedStudentIds((prev) => {
                                  const next = new Set(prev);
                                  if (e.target.checked) next.add(s.id);
                                  else next.delete(s.id);
                                  return next;
                                });
                              }}
                              className="h-4 w-4 accent-[#1D4ED8]"
                            />
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="font-semibold text-slate-900">{s.full_name}</div>
                            <div className="font-mono text-xs text-slate-500">{s.nisn}</div>
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-700">
                            {s.grade_level} · {s.major}
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-700">{s.class_name}</td>
                          <td className="py-2.5 px-4 text-xs font-semibold text-[#1D4ED8]">
                            {s.room} ({s.session_shift})
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 7. KARTU UJIAN */}
          {section === 'KARTU' && (
            <PrintDocumentsView
              school={school}
              students={students}
              packages={packages}
              docType="KARTU"
            />
          )}

          {/* 8. DAFTAR HADIR */}
          {section === 'DAFTAR_HADIR' && (
            <PrintDocumentsView
              school={school}
              students={students}
              packages={packages}
              docType="DAFTAR_HADIR"
            />
          )}

          {/* 9. INPUT SOAL (A - E) */}
          {section === 'QUESTIONS' && (
            <QuestionBankManager
              auth={auth}
              teachers={teachers}
              viewMode="QUESTIONS"
              onPackagesChanged={loadPackages}
            />
          )}

          {/* 10. IMPORT / UPLOAD FILE */}
          {section === 'IMPORT' && (
            <QuestionBankManager
              auth={auth}
              teachers={teachers}
              viewMode="IMPORT"
              onPackagesChanged={loadPackages}
            />
          )}

          {/* 11. HASIL AKHIR UJIAN (with Left Sub-Menu Rekap Nilai / Analisis Butir Soal) */}
          {section === 'RESULTS' && (
            <ResultsAndAnalysisTab auth={auth} activeSubTab={resultsSubTab} />
          )}
        </main>
      </div>

      {/* SEND PROCTOR WARNING MODAL */}
      {warnTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form
            onSubmit={handleSendWarning}
            className="w-full max-w-md rounded-xl bg-white p-6 border border-slate-200 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2 text-amber-700">
                <ShieldAlert className="h-5 w-5" />
                <h3 className="font-display font-bold text-slate-900">
                  Kirim Peringatan Alarm
                </h3>
              </div>
              <button type="button" onClick={() => setWarnTarget(null)}>
                <X className="h-5 w-5 text-slate-500" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Pesan ini akan langsung membunyikan alarm dan memunculkan pop-up peringatan pada layar peserta{' '}
              <strong>{warnTarget.student_name}</strong> ({warnTarget.nisn}).
            </p>
            <textarea
              rows={3}
              required
              value={warnMessage}
              onChange={(e) => setWarnMessage(e.target.value)}
              className="w-full rounded-lg border border-slate-300 p-3 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setWarnTarget(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700"
              >
                Kirim Alarm Peringatan
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
