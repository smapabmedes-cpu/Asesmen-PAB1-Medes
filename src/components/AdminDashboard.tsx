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
  LogOut,
  Menu,
  Plus,
  RefreshCw,
  ShieldAlert,
  StopCircle,
  Ticket,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AuthSession,
  ExamPackage,
  ExamSessionRecord,
  SchoolSettings,
  Student,
  Teacher,
} from '../types/cbt';
import {
  formatCountdown,
  formatParticipantNumberClient,
  formatWibDateTime,
  isSafeDisplayUrl,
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
    new_admin_pin: '',
  });
  const [idSavedMsg, setIdSavedMsg] = useState<string | null>(null);

  // 3. Teachers form & bulk import
  const [teacherMode, setTeacherMode] = useState<'SINGLE' | 'BULK'>('SINGLE');
  const [teacherForm, setTeacherForm] = useState({
    nip: '',
    name_with_title: '',
    subject: '',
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
    const res = await fetch('/api/admin/teachers', {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    const data = await res.json();
    if (Array.isArray(data)) setTeachers(data);
  }, [auth.token]);

  const loadStudents = useCallback(async () => {
    const res = await fetch('/api/admin/students', {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    const data = await res.json();
    if (Array.isArray(data)) setStudents(data);
  }, [auth.token]);

  const loadPackages = useCallback(async () => {
    const res = await fetch('/api/packages', {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    const data = await res.json();
    if (Array.isArray(data)) setPackages(data);
  }, [auth.token]);

  const loadSessions = useCallback(async () => {
    const res = await fetch('/api/admin/sessions', {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    const data = await res.json();
    if (Array.isArray(data)) setSessions(data);
  }, [auth.token]);

  useEffect(() => {
    loadTeachers();
    loadStudents();
    loadPackages();
    loadSessions();
  }, [loadTeachers, loadStudents, loadPackages, loadSessions]);

  // Real-time SSE monitor stream + 15s fallback refresh when liveSync is enabled
  useEffect(() => {
    if (!liveSync) return;
    const es = new EventSource(`/api/admin/monitor/stream?token=${encodeURIComponent(auth.token)}`);
    es.addEventListener('monitor_update', () => {
      loadSessions();
    });
    const poll = setInterval(loadSessions, 15000);
    return () => {
      es.close();
      clearInterval(poll);
    };
  }, [auth.token, liveSync, loadSessions]);

  const handleLoadDemoData = async () => {
    setSeedBusy(true);
    setMonitorMsg(null);
    try {
      const res = await fetch('/api/admin/seed-demo', {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth.token}` },
      });
      const data = await res.json();
      if (res.ok) {
        await Promise.all([loadStudents(), loadPackages(), loadTeachers()]);
        setMonitorMsg(
          `Data contoh berhasil dimuat (${data.studentsAdded || 0} siswa & ${data.packagesAdded || 0} paket AKM baru ditambahkan, token: ANBK26).`
        );
      }
    } finally {
      setSeedBusy(false);
    }
  };

  // Save school identity
  const handleSaveIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    setIdSavedMsg(null);
    const res = await fetch('/api/admin/settings', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify(idForm),
    });
    if (res.ok) {
      await onRefreshSchool();
      setIdForm((p) => ({ ...p, new_admin_pin: '' }));
      setIdSavedMsg('Identitas sekolah dan konfigurasi berhasil disimpan.');
    }
  };

  const handleUploadSchoolLogo = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/media/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}` },
      body: fd,
    });
    const data = await res.json();
    if (res.ok && data.url) {
      setIdForm((p) => ({ ...p, logo_url: data.url }));
    }
  };

  // Teachers CRUD + Bulk Import + Excel Export
  const handleCreateTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    setTeacherMsg(null);
    const res = await fetch('/api/admin/teachers', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify(teacherForm),
    });
    const data = await res.json();
    if (!res.ok) {
      setTeacherMsg(data.error || 'Gagal menambah guru.');
      return;
    }
    setTeacherForm({ nip: '', name_with_title: '', subject: '', pin: '', allow_image_upload: false });
    setTeacherMsg('Data guru berhasil ditambahkan.');
    await loadTeachers();
  };

  const handleImportTeachersFile = async (file: File) => {
    setTeacherBusy(true);
    setTeacherMsg(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/admin/teachers/import', {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth.token}` },
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) {
        setTeacherMsg(data.error || 'Gagal mengimpor file guru.');
      } else {
        setTeacherMsg(`${data.imported} data guru berhasil diimpor dari berkas.`);
        await loadTeachers();
      }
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
      pin: string;
      allow_image_upload: boolean;
    }> = [];

    for (const line of lines) {
      const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
      const cols = line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
      if (cols.length < 4) continue;
      if (cols[0].toLowerCase().includes('nip') && cols[1].toLowerCase().includes('nama')) {
        continue;
      }
      const allowRaw = (cols[4] || '').toLowerCase();
      const allowImg = ['ya', 'yes', '1', 'true', 'aktif', 'izin', 'diizinkan'].includes(allowRaw);
      parsedRows.push({
        nip: cols[0],
        name_with_title: cols[1],
        subject: cols[2],
        pin: cols[3],
        allow_image_upload: allowImg,
      });
    }

    if (parsedRows.length === 0) {
      setTeacherMsg('Format baris tidak terbaca. Gunakan format: NIP, Nama & Gelar, Mapel, PIN, IzinGambar (opsional).');
      return;
    }

    setTeacherBusy(true);
    try {
      const res = await fetch('/api/admin/teachers/import-rows', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({ rows: parsedRows }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTeacherMsg(data.error || 'Gagal menyimpan data tempel.');
      } else {
        setTeacherPasteText('');
        setTeacherMsg(`${data.imported} data guru berhasil disimpan.`);
        await loadTeachers();
      }
    } finally {
      setTeacherBusy(false);
    }
  };

  const handleDownloadTeachersExcel = async () => {
    const res = await fetch('/api/admin/teachers/export-excel', {
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    if (!res.ok) {
      setTeacherMsg('Gagal mengunduh file Excel daftar guru.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Daftar_Guru_CBT.xlsx';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleToggleTeacherImage = async (t: Teacher) => {
    await fetch(`/api/admin/teachers/${t.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ allow_image_upload: !t.allow_image_upload }),
    });
    await loadTeachers();
  };

  const handleDeleteTeacher = async (id: string) => {
    await fetch(`/api/admin/teachers/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    await loadTeachers();
  };

  // Students CRUD & Access Toggle
  const handleCreateStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setStudentMsg(null);
    const res = await fetch('/api/admin/students', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify(studentForm),
    });
    const data = await res.json();
    if (!res.ok) {
      setStudentMsg(data.error || 'Gagal menambah siswa.');
      return;
    }
    setStudentForm((p) => ({ ...p, nisn: '', full_name: '' }));
    setStudentMsg('Siswa berhasil ditambahkan.');
    await loadStudents();
  };

  const handleImportStudents = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/admin/students/import', {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}` },
      body: fd,
    });
    const data = await res.json();
    if (res.ok) {
      setStudentMsg(`${data.imported} data siswa berhasil diimpor / diperbarui.`);
      await loadStudents();
    } else {
      setStudentMsg(data.error || 'Gagal mengimpor siswa.');
    }
  };

  const handleToggleStudentStatus = async (s: Student) => {
    const next = s.status === 'AKTIF' ? 'NONAKTIF' : 'AKTIF';
    await fetch(`/api/admin/students/${s.id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ status: next }),
    });
    await loadStudents();
  };

  const handleDeleteStudent = async (id: string) => {
    await fetch(`/api/admin/students/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${auth.token}` },
    });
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
    const res = await fetch('/api/admin/students/assign-room', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({
        student_ids: [...selectedStudentIds],
        room: targetRoomName.trim(),
        session_shift: targetShiftName.trim(),
      }),
    });
    if (res.ok) {
      setRoomMsg(`${selectedStudentIds.size} siswa berhasil digabungkan ke ${targetRoomName} (${targetShiftName}).`);
      setSelectedStudentIds(new Set());
      await loadStudents();
    }
  };

  // Real-time monitoring actions
  const handleSendWarning = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!warnTarget) return;
    const res = await fetch(`/api/admin/sessions/${warnTarget.id}/warn`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ message: warnMessage }),
    });
    if (res.ok) {
      setMonitorMsg(`Peringatan terkirim (memicu alarm & pop-up) ke layar ${warnTarget.student_name}.`);
      setWarnTarget(null);
      await loadSessions();
    }
  };

  const handleForceFinishOne = async (sessionId: string, name: string) => {
    await fetch(`/api/admin/sessions/${sessionId}/force-finish`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth.token}` },
    });
    setMonitorMsg(`Ujian peserta ${name} dihentikan paksa dan nilainya telah direkap.`);
    await loadSessions();
  };

  const handleForceFinishAll = async () => {
    const res = await fetch('/api/admin/sessions/force-finish-all', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    setMonitorMsg(`${data.finished_count || 0} sesi ujian yang sedang berjalan diselesaikan secara serentak.`);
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

  const logoSrc = isSafeDisplayUrl(school.logo_url)
    ? school.logo_url
    : '/src/assets/images/school_emblem_logo_1796796355286.jpg';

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
              className="h-10 w-10 rounded-lg border border-slate-200 bg-white object-contain p-0.5 shrink-0"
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
          } shrink-0 flex-col justify-between border-r border-slate-200 bg-white`}
        >
          <div className="flex-1 overflow-y-auto">
            <div className="px-5 pt-5 pb-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#1D4ED8]">
                  ADMIN FULL AKSES
                </div>
                <div className="mt-0.5 text-sm font-bold text-slate-900">
                  Administrator Sekolah
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="sm:hidden p-1 text-slate-400 hover:text-slate-700"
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
                          : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      {item.icon}
                      <span>{item.label}</span>
                    </button>

                    {/* Indented Left Sub-menu for Hasil Akhir Ujian */}
                    {item.id === 'RESULTS' && active && (
                      <div className="mt-1 ml-5 pl-3 border-l border-slate-200 flex flex-col gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setResultsSubTab('REKAP');
                            setMobileMenuOpen(false);
                          }}
                          className={`w-full rounded-md px-3 py-1.5 text-xs text-left transition-colors ${
                            resultsSubTab === 'REKAP'
                              ? 'bg-blue-50 font-semibold text-[#1D4ED8]'
                              : 'text-slate-600 hover:bg-slate-100'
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
                              ? 'bg-blue-50 font-semibold text-[#1D4ED8]'
                              : 'text-slate-600 hover:bg-slate-100'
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

          {/* Sidebar Bottom Actions matching reference screenshot */}
          <div className="border-t border-slate-200 p-3 space-y-2 bg-white">
            <button
              type="button"
              disabled={seedBusy}
              onClick={handleLoadDemoData}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-blue-200 bg-blue-50/40 px-3 py-2 text-xs font-semibold text-[#1D4ED8] hover:bg-blue-50 disabled:opacity-60 whitespace-nowrap"
            >
              <Database className="h-3.5 w-3.5" />
              {seedBusy ? 'Memuat...' : 'Muat Data Contoh'}
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-red-200 bg-red-50/40 px-3 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 whitespace-nowrap"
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
                                  onClick={() => handleForceFinishOne(s.id, s.student_name)}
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
                    <label className="block font-medium text-slate-700">Logo Sekolah (URL atau Unggah)</label>
                    <div className="mt-1 flex flex-wrap items-center gap-3">
                      <input
                        type="text"
                        value={idForm.logo_url}
                        onChange={(e) => setIdForm((p) => ({ ...p, logo_url: e.target.value }))}
                        className="flex-1 rounded-lg border border-slate-300 px-3.5 py-2 font-mono text-xs"
                      />
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-50 px-3.5 py-2 text-xs font-semibold hover:bg-slate-100">
                        <Upload className="h-3.5 w-3.5" />
                        Unggah Logo
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) handleUploadSchoolLogo(f);
                          }}
                        />
                      </label>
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

                  {!school.admin_env_override && (
                    <div className="sm:col-span-2">
                      <label className="block font-medium text-slate-700">
                        Ubah PIN Admin (Opsional, kosongkan jika tidak diubah)
                      </label>
                      <input
                        type="password"
                        value={idForm.new_admin_pin}
                        onChange={(e) => setIdForm((p) => ({ ...p, new_admin_pin: e.target.value }))}
                        placeholder="Minimal 4 karakter"
                        className="mt-1 w-full rounded-lg border border-slate-300 px-3.5 py-2 font-mono"
                      />
                    </div>
                  )}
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
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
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
                          PIN Login Guru
                        </label>
                        <input
                          type="password"
                          required
                          value={teacherForm.pin}
                          onChange={(e) => setTeacherForm((p) => ({ ...p, pin: e.target.value }))}
                          placeholder="Buat PIN unik (min. 4)"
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
                          Urutan kolom: <code className="font-mono">NIP | Nama Lengkap | Mapel | PIN | Izin Gambar (Ya/Tidak)</code>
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
                            'SRT\tSAIDAH RISKY TANJUNG, S.KOM\tINFORMATIKA\t123429\tTidak\nFS\tFATNIKA SIREGAR, S.PD\tBAHASA INGGRIS\t123438\tYa'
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
                      <th className="py-3 px-4">Status PIN</th>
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
                            Terkonfigurasi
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
                              onClick={() => handleDeleteTeacher(t.id)}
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
