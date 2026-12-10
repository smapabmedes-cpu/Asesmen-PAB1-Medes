import { useCallback, useEffect, useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { PanelAuthPage } from './components/PanelAuthPage';
import { StudentExamView } from './components/StudentExamView';
import { StudentLoginPage } from './components/StudentLoginPage';
import { TeacherDashboard } from './components/TeacherDashboard';
import type { ActiveStudentExamPayload, AuthSession, SchoolSettings } from './types/cbt';
import { readJsonSafe } from './utils/formatters';

type AppRoute = 'STUDENT_LOGIN' | 'STUDENT_EXAM' | 'PANEL_AUTH' | 'ADMIN_PANEL' | 'TEACHER_PANEL';

const DEFAULT_SCHOOL: SchoolSettings = {
  school_name: 'SMA / SMK Negeri 1 Nusantara',
  header_subtitle: 'Asesmen Nasional & Evaluasi Belajar Berbasis Komputer',
  portal_title: 'Sistem Asesmen Sekolah SMA/SMK',
  logo_url: '/src/assets/images/school_emblem_logo_1796796355286.jpg',
  participant_no_template: '{KELAS}-{JURUSAN}-{NO4}',
  default_token: 'ANBK26',
  default_duration: 90,
  show_score_to_student: true,
  admin_pin_configured: false,
  admin_env_override: false,
};

export default function App() {
  const [route, setRoute] = useState<AppRoute>('STUDENT_LOGIN');
  const [school, setSchool] = useState<SchoolSettings>(DEFAULT_SCHOOL);
  const [loadingSchool, setLoadingSchool] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);

  const [studentSessionToken, setStudentSessionToken] = useState<string>('');
  const [activeExam, setActiveExam] = useState<ActiveStudentExamPayload | null>(null);

  // Admin & Teacher Bearer token held strictly in React memory (never localStorage)
  const [panelAuth, setPanelAuth] = useState<AuthSession | null>(null);

  const refreshSchool = useCallback(async () => {
    try {
      const res = await fetch('/api/public/school');
      if (!res.ok) {
        setApiError(`Server API merespons HTTP ${res.status}.`);
        return;
      }
      const data = await readJsonSafe<SchoolSettings>(res);
      setSchool(data);
      setApiError(null);
    } catch (err) {
      setApiError(
        err instanceof Error ? err.message : 'Gagal terhubung ke layanan backend /api.'
      );
    } finally {
      setLoadingSchool(false);
    }
  }, []);

  useEffect(() => {
    refreshSchool();
  }, [refreshSchool]);

  if (loadingSchool) {
    return (
      <div className="min-h-screen bg-[#F3F4F6] flex items-center justify-center text-sm font-medium text-slate-600">
        Memuat Sistem Asesmen Sekolah...
      </div>
    );
  }

  if (route === 'STUDENT_EXAM' && activeExam && studentSessionToken) {
    return (
      <StudentExamView
        sessionToken={studentSessionToken}
        initialExam={activeExam}
        onExitToLogin={() => {
          setActiveExam(null);
          setStudentSessionToken('');
          setRoute('STUDENT_LOGIN');
        }}
      />
    );
  }

  if (route === 'PANEL_AUTH') {
    return (
      <PanelAuthPage
        school={school}
        apiError={apiError}
        onRefreshSchool={refreshSchool}
        onAuthenticated={(session) => {
          setPanelAuth(session);
          setRoute(session.role === 'ADMIN' ? 'ADMIN_PANEL' : 'TEACHER_PANEL');
        }}
        onBackToStudentLogin={() => setRoute('STUDENT_LOGIN')}
      />
    );
  }

  if (route === 'ADMIN_PANEL' && panelAuth?.role === 'ADMIN') {
    return (
      <AdminDashboard
        auth={panelAuth}
        school={school}
        onRefreshSchool={refreshSchool}
        onLogout={() => {
          setPanelAuth(null);
          setRoute('STUDENT_LOGIN');
        }}
      />
    );
  }

  if (route === 'TEACHER_PANEL' && panelAuth?.role === 'TEACHER') {
    return (
      <TeacherDashboard
        auth={panelAuth}
        school={school}
        onLogout={() => {
          setPanelAuth(null);
          setRoute('STUDENT_LOGIN');
        }}
      />
    );
  }

  return (
    <StudentLoginPage
      school={school}
      onStartExam={(token, exam) => {
        setStudentSessionToken(token);
        setActiveExam(exam);
        setRoute('STUDENT_EXAM');
      }}
      onOpenPanelAuth={() => setRoute('PANEL_AUTH')}
    />
  );
}
