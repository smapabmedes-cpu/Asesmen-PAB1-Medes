import { onAuthStateChanged, type User } from 'firebase/auth';
import { useCallback, useEffect, useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { PanelAuthPage } from './components/PanelAuthPage';
import { StudentExamView } from './components/StudentExamView';
import { StudentLoginPage } from './components/StudentLoginPage';
import { TeacherDashboard } from './components/TeacherDashboard';
import { auth, signInWithGoogle, signOutFirebase } from './firebase';
import {
  DEFAULT_SCHOOL_SETTINGS,
  fetchSchoolSettings,
  subscribeSchoolSettings,
} from './services/firestoreCbt';
import type { ActiveStudentExamPayload, AuthSession, SchoolSettings } from './types/cbt';
import { resolveSchoolLogoSrc } from './utils/formatters';

type AppRoute = 'STUDENT_LOGIN' | 'STUDENT_EXAM' | 'PANEL_AUTH' | 'ADMIN_PANEL' | 'TEACHER_PANEL';

export default function App() {
  const [route, setRoute] = useState<AppRoute>('STUDENT_LOGIN');
  const [school, setSchool] = useState<SchoolSettings>(DEFAULT_SCHOOL_SETTINGS);
  const [loadingSchool, setLoadingSchool] = useState(true);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [studentSessionToken, setStudentSessionToken] = useState<string>('');
  const [activeExam, setActiveExam] = useState<ActiveStudentExamPayload | null>(null);

  // Admin & Teacher session held in React memory
  const [panelAuth, setPanelAuth] = useState<AuthSession | null>(null);

  const refreshSchool = useCallback(async () => {
    try {
      const data = await fetchSchoolSettings();
      setSchool(data);
    } catch {
      // Fall back to default branding if offline
    } finally {
      setLoadingSchool(false);
    }
  }, []);

  useEffect(() => {
    const unsub = subscribeSchoolSettings(
      (data) => {
        setSchool(data);
      },
      () => {
        setLoadingSchool(false);
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    const logoHref = resolveSchoolLogoSrc(school.logo_url);
    let iconLink = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!iconLink) {
      iconLink = document.createElement('link');
      iconLink.rel = 'icon';
      document.head.appendChild(iconLink);
    }
    iconLink.href = logoHref;
  }, [school.logo_url]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setPanelAuth(null);
      }
    });
    return () => unsub();
  }, []);

  const handleGoogleSignIn = useCallback(async () => {
    await signInWithGoogle();
  }, []);

  const handleGoogleSignOut = useCallback(async () => {
    setPanelAuth(null);
    await signOutFirebase();
  }, []);

  if (loadingSchool || !authReady) {
    return (
      <div className="min-h-screen bg-[#F3F4F6] flex items-center justify-center text-sm font-medium text-slate-600">
        Menghubungkan ke Cloud Firestore...
      </div>
    );
  }

  if (route === 'STUDENT_EXAM' && activeExam && studentSessionToken) {
    return (
      <StudentExamView
        sessionToken={studentSessionToken}
        initialExam={activeExam}
        school={school}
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
        firebaseUser={firebaseUser}
        onGoogleSignIn={handleGoogleSignIn}
        onGoogleSignOut={handleGoogleSignOut}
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
      firebaseUser={firebaseUser}
      onGoogleSignIn={handleGoogleSignIn}
      onGoogleSignOut={handleGoogleSignOut}
      onStartExam={(token, exam) => {
        setStudentSessionToken(token);
        setActiveExam(exam);
        setRoute('STUDENT_EXAM');
      }}
      onOpenPanelAuth={() => setRoute('PANEL_AUTH')}
    />
  );
}
