import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  PRIMARY_ADMIN_EMAIL,
} from '../firebase';
import type {
  ActiveStudentExamPayload,
  AuthSession,
  ExamPackage,
  ExamSessionRecord,
  ImportedQuestionDraft,
  Question,
  QuestionAnswerKey,
  QuestionOptionsPayload,
  QuestionType,
  SchoolSettings,
  Student,
  StudentAnswerValue,
  StudentQuestionView,
  StudentStatus,
  Teacher,
  ViolationLogEntry,
} from '../types/cbt';
import { formatParticipantNumberClient } from '../utils/formatters';
import {
  deterministicShuffle,
  formatWibReadable,
  generateRandomToken,
  getNowWibDateTimeLocal,
  gradeSessionAnswers,
  offsetWibDateTimeLocal,
  parseWibToEpochMs,
  type ScoringQuestionItem,
} from '../utils/scoring';

export const DEFAULT_SCHOOL_SETTINGS: SchoolSettings = {
  school_name: 'SMA / SMK Negeri 1 Nusantara',
  header_subtitle: 'Asesmen Nasional & Evaluasi Belajar Berbasis Komputer',
  portal_title: 'Sistem Asesmen Sekolah SMA/SMK',
  logo_url: '/src/assets/images/school_emblem_logo_1796796355286.jpg',
  participant_no_template: '{KELAS}-{JURUSAN}-{NO4}',
  default_token: 'ANBK26',
  default_duration: 90,
  show_score_to_student: true,
  admin_pin_configured: true,
  admin_env_override: false,
};

export function sanitizeId(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

export function teacherEmailToKey(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 128);
}

function isoFromFirestore(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

// ================= SCHOOL SETTINGS =================

export async function fetchSchoolSettings(): Promise<SchoolSettings> {
  try {
    const snap = await getDoc(doc(db, 'settings', 'school'));
    if (!snap.exists()) {
      return DEFAULT_SCHOOL_SETTINGS;
    }
    const d = snap.data();
    return {
      school_name: String(d.school_name || DEFAULT_SCHOOL_SETTINGS.school_name),
      header_subtitle: String(d.header_subtitle ?? DEFAULT_SCHOOL_SETTINGS.header_subtitle),
      portal_title: String(d.portal_title || DEFAULT_SCHOOL_SETTINGS.portal_title),
      logo_url: String(d.logo_url || DEFAULT_SCHOOL_SETTINGS.logo_url),
      participant_no_template: String(
        d.participant_no_template || DEFAULT_SCHOOL_SETTINGS.participant_no_template
      ),
      default_token: String(d.default_token || DEFAULT_SCHOOL_SETTINGS.default_token),
      default_duration: Number(d.default_duration || DEFAULT_SCHOOL_SETTINGS.default_duration),
      show_score_to_student: Boolean(d.show_score_to_student ?? true),
      admin_pin_configured: true,
      admin_env_override: false,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'settings/school');
  }
}

export function subscribeSchoolSettings(
  onUpdate: (settings: SchoolSettings) => void,
  onReady?: () => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'settings', 'school'),
    (snap) => {
      if (snap.exists()) {
        const d = snap.data();
        onUpdate({
          school_name: String(d.school_name || DEFAULT_SCHOOL_SETTINGS.school_name),
          header_subtitle: String(d.header_subtitle ?? DEFAULT_SCHOOL_SETTINGS.header_subtitle),
          portal_title: String(d.portal_title || DEFAULT_SCHOOL_SETTINGS.portal_title),
          logo_url: String(d.logo_url || DEFAULT_SCHOOL_SETTINGS.logo_url),
          participant_no_template: String(
            d.participant_no_template || DEFAULT_SCHOOL_SETTINGS.participant_no_template
          ),
          default_token: String(d.default_token || DEFAULT_SCHOOL_SETTINGS.default_token),
          default_duration: Number(d.default_duration || DEFAULT_SCHOOL_SETTINGS.default_duration),
          show_score_to_student: Boolean(d.show_score_to_student ?? true),
          admin_pin_configured: true,
          admin_env_override: false,
        });
      } else {
        onUpdate(DEFAULT_SCHOOL_SETTINGS);
      }
      onReady?.();
    },
    () => {
      onReady?.();
    }
  );
}

export async function saveSchoolSettings(
  uid: string,
  payload: {
    school_name: string;
    header_subtitle: string;
    portal_title: string;
    logo_url: string;
    participant_no_template: string;
    default_token: string;
    default_duration: number;
    show_score_to_student: boolean;
  }
): Promise<void> {
  const cleanLogoUrl = payload.logo_url.trim() || DEFAULT_SCHOOL_SETTINGS.logo_url;
  if (cleanLogoUrl.length > 200000) {
    throw new Error('Ukuran logo terlalu besar. Gunakan gambar lain atau URL yang lebih pendek.');
  }
  try {
    await setDoc(doc(db, 'settings', 'school'), {
      school_name: payload.school_name.trim().slice(0, 150),
      header_subtitle: payload.header_subtitle.trim().slice(0, 200),
      portal_title: payload.portal_title.trim().slice(0, 150),
      logo_url: cleanLogoUrl,
      participant_no_template: (payload.participant_no_template.trim() || '{KELAS}-{JURUSAN}-{NO4}').slice(0, 80),
      default_token: (payload.default_token.trim().toUpperCase() || 'ANBK26').slice(0, 24),
      default_duration: Math.max(5, Math.min(360, Number(payload.default_duration) || 90)),
      show_score_to_student: Boolean(payload.show_score_to_student),
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/school');
  }
}

// ================= AUTH & ROLE RESOLUTION =================

export async function checkIsAdminUser(user: User): Promise<boolean> {
  const email = (user.email || '').trim().toLowerCase();
  if (email === PRIMARY_ADMIN_EMAIL && user.emailVerified) {
    return true;
  }
  try {
    const adminDoc = await getDoc(doc(db, 'admins', user.uid));
    return adminDoc.exists();
  } catch {
    return false;
  }
}

export async function resolveTeacherForUser(user: User): Promise<Teacher | null> {
  const email = (user.email || '').trim().toLowerCase();
  if (!email) return null;
  try {
    const q = query(collection(db, 'teachers'), where('email', '==', email), limit(1));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const d = snap.docs[0];
    const data = d.data();
    return {
      id: d.id,
      nip: String(data.nip || ''),
      name_with_title: String(data.name_with_title || ''),
      subject: String(data.subject || ''),
      email: String(data.email || ''),
      pin_code: String(data.pin_code || ''),
      allow_image_upload: Boolean(data.allow_image_upload),
      created_at: isoFromFirestore(data.createdAt),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'teachers');
  }
}

export async function buildAdminAuthSession(user: User): Promise<AuthSession> {
  return {
    token: await user.getIdToken(),
    role: 'ADMIN',
    uid: user.uid,
    email: user.email || '',
  };
}

export async function buildTeacherAuthSession(user: User, teacher: Teacher): Promise<AuthSession> {
  return {
    token: await user.getIdToken(),
    role: 'TEACHER',
    uid: user.uid,
    email: user.email || '',
    teacherId: teacher.id,
    teacherName: teacher.name_with_title,
    subject: teacher.subject,
    allowImageUpload: teacher.allow_image_upload,
  };
}

// ================= DEMO DATA SEED (ADMIN EXPLICIT ACTION) =================

export async function seedDemoDataToFirestore(
  uid: string
): Promise<{ studentsAdded: number; packagesAdded: number }> {
  try {
    const batch = writeBatch(db);

    // Ensure school settings doc exists
    const schoolRef = doc(db, 'settings', 'school');
    const schoolSnap = await getDoc(schoolRef);
    if (!schoolSnap.exists()) {
      batch.set(schoolRef, {
        school_name: DEFAULT_SCHOOL_SETTINGS.school_name,
        header_subtitle: DEFAULT_SCHOOL_SETTINGS.header_subtitle,
        portal_title: DEFAULT_SCHOOL_SETTINGS.portal_title,
        logo_url: DEFAULT_SCHOOL_SETTINGS.logo_url,
        participant_no_template: DEFAULT_SCHOOL_SETTINGS.participant_no_template,
        default_token: DEFAULT_SCHOOL_SETTINGS.default_token,
        default_duration: DEFAULT_SCHOOL_SETTINGS.default_duration,
        show_score_to_student: DEFAULT_SCHOOL_SETTINGS.show_score_to_student,
        updatedByUid: uid,
        updatedAt: serverTimestamp(),
      });
    }

    const demoStudents = [
      { nisn: '0081234501', name: 'Ahmad Fauzan Pratama', grade: 'X', major: 'TKJ', cls: 'X TKJ 1', room: 'Ruang CBT 01', shift: 'Sesi 1', seat: 1 },
      { nisn: '0081234502', name: 'Siti Nurhaliza Putri', grade: 'X', major: 'TKJ', cls: 'X TKJ 1', room: 'Ruang CBT 01', shift: 'Sesi 1', seat: 2 },
      { nisn: '0081234503', name: 'Bagas Aditya Nugroho', grade: 'X', major: 'OTO', cls: 'X OTO 1', room: 'Ruang CBT 01', shift: 'Sesi 1', seat: 3 },
      { nisn: '0081234504', name: 'Dewi Anggraini Kusuma', grade: 'XI', major: 'IPA', cls: 'XI IPA 1', room: 'Ruang CBT 02', shift: 'Sesi 1', seat: 4 },
      { nisn: '0081234505', name: 'Rizky Ramadhan Hidayat', grade: 'XI', major: 'IPA', cls: 'XI IPA 2', room: 'Ruang CBT 02', shift: 'Sesi 2', seat: 5 },
      { nisn: '0081234506', name: 'Nadia Permata Sari', grade: 'XII', major: 'RPL', cls: 'XII RPL 1', room: 'Ruang CBT 02', shift: 'Sesi 2', seat: 6 },
    ];

    let studentsAdded = 0;
    for (const s of demoStudents) {
      const ref = doc(db, 'students', s.nisn);
      const existing = await getDoc(ref);
      if (!existing.exists()) {
        batch.set(ref, {
          nisn: s.nisn,
          full_name: s.name,
          grade_level: s.grade,
          major: s.major,
          class_name: s.cls,
          room: s.room,
          session_shift: s.shift,
          status: 'AKTIF',
          seat_order: s.seat,
          createdByUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        studentsAdded++;
      }
    }

    const pkgId = 'demo_akm_2026';
    const pkgRef = doc(db, 'exam_packages', pkgId);
    const pkgSnap = await getDoc(pkgRef);
    let packagesAdded = 0;

    if (!pkgSnap.exists()) {
      packagesAdded = 1;
      batch.set(pkgRef, {
        code: 'PKT-2026-001',
        title: 'Asesmen Kompetensi Minimum (AKM) — Literasi & Numerasi',
        subject: 'AKM Literasi & Numerasi',
        target_grade: 'SEMUA',
        target_major: 'SEMUA',
        token: 'ANBK26',
        duration_minutes: 90,
        start_time: offsetWibDateTimeLocal(-1),
        end_time: offsetWibDateTimeLocal(30),
        randomize_questions: true,
        randomize_options: true,
        teacher_id: '',
        teacher_email: '',
        teacher_name: '',
        is_active: true,
        question_count: 5,
        ownerUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(doc(db, 'exam_tokens', 'ANBK26'), {
        package_id: pkgId,
        is_active: true,
        teacher_email: '',
        ownerUid: uid,
        updatedAt: serverTimestamp(),
      });

      const demoQuestions: Array<{
        id: string;
        type: QuestionType;
        prompt: string;
        options: QuestionOptionsPayload;
        answer_key: QuestionAnswerKey;
        weight: number;
        order: number;
      }> = [
        {
          id: 'q1',
          type: 'PG_BIASA',
          prompt:
            'Sebuah fungsi kuadrat dimodelkan untuk lintasan peluru uji laboratorium dengan persamaan:\n\n$$f(x) = -2x^2 + 12x - 10$$\n\nNilai maksimum yang dicapai oleh $f(x)$ pada selang bilangan real adalah...',
          options: {
            items: [
              { key: 'A', text: '$4$' },
              { key: 'B', text: '$6$' },
              { key: 'C', text: '$8$' },
              { key: 'D', text: '$10$' },
              { key: 'E', text: '$12$' },
            ],
          },
          answer_key: { correct: 'C' },
          weight: 2,
          order: 1,
        },
        {
          id: 'q2',
          type: 'PG_KOMPLEKS',
          prompt:
            'Perhatikan penerapan energi terbarukan di lingkungan sekolah SMA/SMK.\n\nBerdasarkan prinsip fisika dasar dan efisiensi energi, manakah pernyataan berikut yang **BENAR**? *(Pilih lebih dari satu jawaban)*',
          options: {
            items: [
              { key: 'A', text: 'Panel surya mengonversi energi foton cahaya matahari menjadi energi listrik arus searah (DC).' },
              { key: 'B', text: 'Inverter digunakan untuk mengubah tegangan DC dari panel surya menjadi AC agar kompatibel dengan perangkat laboratorium.' },
              { key: 'C', text: 'Efisiensi panel surya mencapai $100\\%$ apabila dipasang pada sudut kemiringan $90^\\circ$.' },
              { key: 'D', text: 'Daya listrik keluaran memenuhi hubungan $P = V \\times I$.' },
              { key: 'E', text: 'Energi kinetik angin tidak dapat dimanfaatkan karena tidak menghasilkan fluks magnetik.' },
            ],
          },
          answer_key: { correct: ['A', 'B', 'D'] },
          weight: 3,
          order: 2,
        },
        {
          id: 'q3',
          type: 'BENAR_SALAH',
          prompt:
            'Seorang peneliti menganalisis data pertumbuhan penduduk dan konsumsi air bersih di sebuah kota industri. Diketahui rasio kebutuhan air bersih adalah $120\\text{ liter/orang/hari}$.\n\nTentukan **Benar** atau **Salah** untuk setiap pernyataan berikut pada tabel:',
          options: {
            statements: [
              { id: 's1', text: 'Kebutuhan air bersih untuk $500$ penduduk selama $1$ hari adalah $60.000$ liter.' },
              { id: 's2', text: 'Jika kapasitas tangki cadangan sebesar $30\\text{ m}^3$ ($1\\text{ m}^3 = 1.000$ liter), tangki cukup untuk $300$ orang selama $1$ hari.' },
              { id: 's3', text: 'Dalam $1$ minggu ($7$ hari), $100$ orang memerlukan total $84\\text{ m}^3$ air bersih.' },
            ],
          },
          answer_key: { correct: { s1: 'BENAR', s2: 'SALAH', s3: 'BENAR' } },
          weight: 3,
          order: 3,
        },
        {
          id: 'q4',
          type: 'MENJODOHKAN',
          prompt: 'Pasangkan besaran fisika beserta rumus atau satuannya yang sesuai pada kolom sebelah kanan:',
          options: {
            premises: [
              { id: 'p1', text: 'Gaya Newton ($F$)' },
              { id: 'p2', text: 'Energi Kinetik ($E_k$)' },
              { id: 'p3', text: 'Hukum Ohm ($V$)' },
              { id: 'p4', text: 'Tekanan Hidrostatis ($P_h$)' },
            ],
            matches: [
              { id: 'm1', text: '$m \\cdot a$' },
              { id: 'm2', text: '$\\frac{1}{2} m v^2$' },
              { id: 'm3', text: '$I \\cdot R$' },
              { id: 'm4', text: '$\\rho \\cdot g \\cdot h$' },
            ],
          },
          answer_key: { correct: { p1: 'm1', p2: 'm2', p3: 'm3', p4: 'm4' } },
          weight: 4,
          order: 4,
        },
        {
          id: 'q5',
          type: 'PG_BIASA',
          prompt:
            'Bacalah kutipan teks berikut dengan saksama:\n\n"Transformasi digital di sekolah kejuruan tidak hanya bertumpu pada ketersediaan perangkat keras di laboratorium komputer, melainkan juga pada budaya literasi data, keamanan siber peserta didik, dan integrasi evaluasi berbasis komputer yang transparan."\n\nGagasan utama yang paling tepat dari kutipan tersebut adalah...',
          options: {
            items: [
              { key: 'A', text: 'Sekolah kejuruan hanya membutuhkan penambahan komputer baru di laboratorium.' },
              { key: 'B', text: 'Keberhasilan transformasi digital bergantung pada perangkat sekaligus budaya literasi dan keamanan siber.' },
              { key: 'C', text: 'Evaluasi berbasis komputer tidak memerlukan pengawasan keamanan siber.' },
              { key: 'D', text: 'Perangkat keras laboratorium merupakan faktor tunggal dalam literasi data.' },
              { key: 'E', text: 'Budaya literasi data hanya relevan bagi guru mata pelajaran informatika.' },
            ],
          },
          answer_key: { correct: 'B' },
          weight: 2,
          order: 5,
        },
      ];

      for (const q of demoQuestions) {
        batch.set(doc(db, 'exam_packages', pkgId, 'questions', q.id), {
          package_id: pkgId,
          teacher_email: '',
          question_type: q.type,
          prompt: q.prompt,
          image_url: '',
          audio_url: '',
          audio_max_plays: 2,
          options: q.options,
          weight: q.weight,
          order_index: q.order,
          ownerUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'exam_packages', pkgId, 'answer_keys', q.id), {
          package_id: pkgId,
          question_id: q.id,
          question_type: q.type,
          answer_key: q.answer_key,
          weight: q.weight,
          ownerUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
    return { studentsAdded, packagesAdded };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'demo_seed');
  }
}

// ================= TEACHERS CRUD =================

export async function listTeachers(): Promise<Teacher[]> {
  try {
    const snap = await getDocs(query(collection(db, 'teachers'), limit(200)));
    const rows: Teacher[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        nip: String(data.nip || ''),
        name_with_title: String(data.name_with_title || ''),
        subject: String(data.subject || ''),
        email: String(data.email || ''),
        pin_code: String(data.pin_code || ''),
        allow_image_upload: Boolean(data.allow_image_upload),
        created_at: isoFromFirestore(data.createdAt),
      };
    });
    return rows.sort((a, b) => a.name_with_title.localeCompare(b.name_with_title));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'teachers');
  }
}

export async function createTeacher(
  uid: string,
  input: {
    nip: string;
    name_with_title: string;
    subject: string;
    email: string;
    pin_code: string;
    allow_image_upload: boolean;
  }
): Promise<string> {
  const id = crypto.randomUUID();
  const cleanEmail = input.email.trim().toLowerCase().slice(0, 180);
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'teachers', id), {
      nip: input.nip.trim().slice(0, 64),
      name_with_title: input.name_with_title.trim().slice(0, 150),
      subject: input.subject.trim().slice(0, 100),
      email: cleanEmail,
      pin_code: input.pin_code.trim().slice(0, 32),
      allow_image_upload: Boolean(input.allow_image_upload),
      createdByUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    if (cleanEmail) {
      batch.set(doc(db, 'teacher_registry', teacherEmailToKey(cleanEmail)), {
        teacher_id: id,
        email: cleanEmail,
        allow_image_upload: Boolean(input.allow_image_upload),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `teachers/${id}`);
  }
}

export async function updateTeacher(
  teacher: Teacher,
  patch: Partial<{
    nip: string;
    name_with_title: string;
    subject: string;
    email: string;
    pin_code: string;
    allow_image_upload: boolean;
  }>
): Promise<void> {
  const nextEmail = (patch.email !== undefined ? patch.email : teacher.email || '').trim().toLowerCase().slice(0, 180);
  const nextAllow = patch.allow_image_upload !== undefined ? patch.allow_image_upload : teacher.allow_image_upload;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'teachers', teacher.id), {
      nip: (patch.nip !== undefined ? patch.nip : teacher.nip).trim().slice(0, 64),
      name_with_title: (patch.name_with_title !== undefined ? patch.name_with_title : teacher.name_with_title).trim().slice(0, 150),
      subject: (patch.subject !== undefined ? patch.subject : teacher.subject).trim().slice(0, 100),
      email: nextEmail,
      pin_code: (patch.pin_code !== undefined ? patch.pin_code : teacher.pin_code || '').trim().slice(0, 32),
      allow_image_upload: Boolean(nextAllow),
      updatedAt: serverTimestamp(),
    });
    if (teacher.email && teacher.email.trim().toLowerCase() !== nextEmail) {
      batch.delete(doc(db, 'teacher_registry', teacherEmailToKey(teacher.email)));
    }
    if (nextEmail) {
      batch.set(doc(db, 'teacher_registry', teacherEmailToKey(nextEmail)), {
        teacher_id: teacher.id,
        email: nextEmail,
        allow_image_upload: Boolean(nextAllow),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `teachers/${teacher.id}`);
  }
}

export async function deleteTeacher(teacher: Teacher): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'teachers', teacher.id));
    if (teacher.email) {
      batch.delete(doc(db, 'teacher_registry', teacherEmailToKey(teacher.email)));
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `teachers/${teacher.id}`);
  }
}

export async function importTeachersBulk(
  uid: string,
  rows: Array<{
    nip: string;
    name_with_title: string;
    subject: string;
    email?: string;
    pin_code?: string;
    allow_image_upload: boolean;
  }>
): Promise<number> {
  let count = 0;
  try {
    const batch = writeBatch(db);
    for (const r of rows) {
      const id = crypto.randomUUID();
      const cleanEmail = (r.email || '').trim().toLowerCase().slice(0, 180);
      batch.set(doc(db, 'teachers', id), {
        nip: r.nip.trim().slice(0, 64),
        name_with_title: r.name_with_title.trim().slice(0, 150),
        subject: r.subject.trim().slice(0, 100),
        email: cleanEmail,
        pin_code: (r.pin_code || '123456').trim().slice(0, 32),
        allow_image_upload: Boolean(r.allow_image_upload),
        createdByUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (cleanEmail) {
        batch.set(doc(db, 'teacher_registry', teacherEmailToKey(cleanEmail)), {
          teacher_id: id,
          email: cleanEmail,
          allow_image_upload: Boolean(r.allow_image_upload),
          updatedAt: serverTimestamp(),
        });
      }
      count++;
    }
    await batch.commit();
    return count;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'teachers');
  }
}

// ================= STUDENTS CRUD =================

export async function listStudents(): Promise<Student[]> {
  try {
    const snap = await getDocs(query(collection(db, 'students'), limit(500)));
    const rows: Student[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        nisn: String(data.nisn || d.id),
        full_name: String(data.full_name || ''),
        grade_level: String(data.grade_level || 'X'),
        major: String(data.major || 'UMUM'),
        class_name: String(data.class_name || ''),
        room: String(data.room || 'Ruang CBT 01'),
        session_shift: String(data.session_shift || 'Sesi 1'),
        status: data.status === 'NONAKTIF' ? 'NONAKTIF' : 'AKTIF',
        seat_order: Number(data.seat_order || 1),
        created_at: isoFromFirestore(data.createdAt),
      };
    });
    return rows.sort(
      (a, b) =>
        a.room.localeCompare(b.room) ||
        a.seat_order - b.seat_order ||
        a.full_name.localeCompare(b.full_name)
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'students');
  }
}

export async function lookupStudentByNisn(
  nisn: string,
  template: string
): Promise<{ student: Student; participant_number: string } | null> {
  const clean = sanitizeId(nisn);
  if (clean.length < 4) return null;
  try {
    const snap = await getDoc(doc(db, 'students', clean));
    if (!snap.exists()) return null;
    const data = snap.data();
    const student: Student = {
      id: snap.id,
      nisn: String(data.nisn || snap.id),
      full_name: String(data.full_name || ''),
      grade_level: String(data.grade_level || 'X'),
      major: String(data.major || 'UMUM'),
      class_name: String(data.class_name || ''),
      room: String(data.room || 'Ruang CBT 01'),
      session_shift: String(data.session_shift || 'Sesi 1'),
      status: data.status === 'NONAKTIF' ? 'NONAKTIF' : 'AKTIF',
      seat_order: Number(data.seat_order || 1),
      created_at: isoFromFirestore(data.createdAt),
    };
    return {
      student,
      participant_number: formatParticipantNumberClient(template, student),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `students/${clean}`);
  }
}

export async function createOrUpdateStudent(
  uid: string,
  input: {
    nisn: string;
    full_name: string;
    grade_level: string;
    major: string;
    class_name: string;
    room: string;
    session_shift: string;
    status?: StudentStatus;
    seat_order?: number;
  }
): Promise<string> {
  const cleanNisn = sanitizeId(input.nisn);
  if (cleanNisn.length < 4) {
    throw new Error('NISN minimal 4 karakter alfanumerik.');
  }
  const ref = doc(db, 'students', cleanNisn);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        full_name: input.full_name.trim().slice(0, 150),
        grade_level: input.grade_level.trim().toUpperCase().slice(0, 20),
        major: input.major.trim().toUpperCase().slice(0, 40),
        class_name: input.class_name.trim().slice(0, 60),
        room: input.room.trim().slice(0, 60),
        session_shift: input.session_shift.trim().slice(0, 40),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        nisn: cleanNisn,
        full_name: input.full_name.trim().slice(0, 150),
        grade_level: input.grade_level.trim().toUpperCase().slice(0, 20),
        major: input.major.trim().toUpperCase().slice(0, 40),
        class_name: input.class_name.trim().slice(0, 60),
        room: input.room.trim().slice(0, 60),
        session_shift: input.session_shift.trim().slice(0, 40),
        status: input.status === 'NONAKTIF' ? 'NONAKTIF' : 'AKTIF',
        seat_order: Number(input.seat_order || 1),
        createdByUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return cleanNisn;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `students/${cleanNisn}`);
  }
}

export async function importStudentsBulk(
  uid: string,
  rows: Array<{
    nisn: string;
    full_name: string;
    grade_level: string;
    major: string;
    class_name: string;
    room: string;
    session_shift: string;
  }>,
  startSeatOrder: number
): Promise<number> {
  let seat = startSeatOrder;
  let imported = 0;
  try {
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200);
      const batch = writeBatch(db);
      for (const r of chunk) {
        const cleanNisn = sanitizeId(r.nisn);
        if (cleanNisn.length < 4) continue;
        seat++;
        const ref = doc(db, 'students', cleanNisn);
        const snap = await getDoc(ref);
        if (snap.exists()) {
          batch.update(ref, {
            full_name: r.full_name.trim().slice(0, 150),
            grade_level: r.grade_level.trim().toUpperCase().slice(0, 20),
            major: r.major.trim().toUpperCase().slice(0, 40),
            class_name: r.class_name.trim().slice(0, 60),
            room: r.room.trim().slice(0, 60),
            session_shift: r.session_shift.trim().slice(0, 40),
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(ref, {
            nisn: cleanNisn,
            full_name: r.full_name.trim().slice(0, 150),
            grade_level: r.grade_level.trim().toUpperCase().slice(0, 20),
            major: r.major.trim().toUpperCase().slice(0, 40),
            class_name: r.class_name.trim().slice(0, 60),
            room: r.room.trim().slice(0, 60),
            session_shift: r.session_shift.trim().slice(0, 40),
            status: 'AKTIF',
            seat_order: seat,
            createdByUid: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        imported++;
      }
      await batch.commit();
    }
    return imported;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'students');
  }
}

export async function toggleStudentStatus(studentId: string, status: StudentStatus): Promise<void> {
  try {
    await updateDoc(doc(db, 'students', studentId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `students/${studentId}`);
  }
}

export async function assignStudentsRoom(
  studentIds: string[],
  room: string,
  sessionShift: string
): Promise<void> {
  try {
    const batch = writeBatch(db);
    for (const sid of studentIds) {
      batch.update(doc(db, 'students', sid), {
        room: room.trim().slice(0, 60),
        ...(sessionShift.trim() ? { session_shift: sessionShift.trim().slice(0, 40) } : {}),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'students');
  }
}

export async function deleteStudent(studentId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'students', studentId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `students/${studentId}`);
  }
}

// ================= EXAM PACKAGES & TOKENS =================

function mapPackageDoc(id: string, d: Record<string, unknown>): ExamPackage {
  return {
    id,
    code: String(d.code || ''),
    title: String(d.title || ''),
    subject: String(d.subject || ''),
    target_grade: String(d.target_grade || 'SEMUA'),
    target_major: String(d.target_major || 'SEMUA'),
    token: String(d.token || ''),
    duration_minutes: Number(d.duration_minutes || 90),
    start_time: String(d.start_time || ''),
    end_time: String(d.end_time || ''),
    randomize_questions: Boolean(d.randomize_questions),
    randomize_options: Boolean(d.randomize_options),
    teacher_id: d.teacher_id ? String(d.teacher_id) : null,
    teacher_email: String(d.teacher_email || ''),
    teacher_name: d.teacher_name ? String(d.teacher_name) : null,
    is_active: Boolean(d.is_active),
    question_count: Number(d.question_count || 0),
    created_at: isoFromFirestore(d.createdAt),
  };
}

export async function listExamPackages(authSession: AuthSession): Promise<ExamPackage[]> {
  try {
    const q =
      authSession.role === 'TEACHER'
        ? query(
            collection(db, 'exam_packages'),
            where('teacher_email', '==', (authSession.email || '').toLowerCase()),
            limit(100)
          )
        : query(collection(db, 'exam_packages'), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapPackageDoc(d.id, d.data()))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'exam_packages');
  }
}

export async function createExamPackage(
  authSession: AuthSession,
  input: {
    title: string;
    subject: string;
    target_grade: string;
    target_major: string;
    token: string;
    duration_minutes: number;
    start_time: string;
    end_time: string;
    randomize_questions: boolean;
    randomize_options: boolean;
    teacher_id?: string;
    teacher_email?: string;
    teacher_name?: string;
    is_active: boolean;
  },
  existingCount = 0
): Promise<{ id: string; code: string }> {
  const uid = authSession.uid || auth.currentUser?.uid || '';
  const id = crypto.randomUUID();
  const code = `PKT-${new Date().getFullYear()}-${String(existingCount + 1).padStart(3, '0')}-${generateRandomToken(2)}`;
  const tokenClean = (input.token || generateRandomToken(6))
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
  const teacherEmail =
    authSession.role === 'TEACHER'
      ? (authSession.email || '').toLowerCase()
      : (input.teacher_email || '').trim().toLowerCase();

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'exam_packages', id), {
      code,
      title: input.title.trim().slice(0, 200),
      subject: input.subject.trim().slice(0, 120),
      target_grade: (input.target_grade || 'SEMUA').toUpperCase().slice(0, 60),
      target_major: (input.target_major || 'SEMUA').toUpperCase().slice(0, 60),
      token: tokenClean,
      duration_minutes: Math.max(5, Math.min(360, Number(input.duration_minutes) || 90)),
      start_time: (input.start_time || getNowWibDateTimeLocal()).slice(0, 40),
      end_time: (input.end_time || offsetWibDateTimeLocal(7)).slice(0, 40),
      randomize_questions: Boolean(input.randomize_questions),
      randomize_options: Boolean(input.randomize_options),
      teacher_id: (authSession.role === 'TEACHER' ? authSession.teacherId : input.teacher_id) || '',
      teacher_email: teacherEmail,
      teacher_name: (authSession.role === 'TEACHER' ? authSession.teacherName : input.teacher_name) || '',
      is_active: Boolean(input.is_active),
      question_count: 0,
      ownerUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'exam_tokens', tokenClean), {
      package_id: id,
      is_active: Boolean(input.is_active),
      teacher_email: teacherEmail,
      ownerUid: uid,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return { id, code };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `exam_packages/${id}`);
  }
}

export async function updateExamPackage(
  authSession: AuthSession,
  existingPkg: ExamPackage,
  input: {
    title: string;
    subject: string;
    target_grade: string;
    target_major: string;
    token: string;
    duration_minutes: number;
    start_time: string;
    end_time: string;
    randomize_questions: boolean;
    randomize_options: boolean;
    is_active: boolean;
  }
): Promise<void> {
  const uid = authSession.uid || auth.currentUser?.uid || '';
  const nextToken = (input.token || existingPkg.token)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
  const oldToken = existingPkg.token.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'exam_packages', existingPkg.id), {
      title: input.title.trim().slice(0, 200),
      subject: input.subject.trim().slice(0, 120),
      target_grade: (input.target_grade || 'SEMUA').toUpperCase().slice(0, 60),
      target_major: (input.target_major || 'SEMUA').toUpperCase().slice(0, 60),
      token: nextToken,
      duration_minutes: Math.max(5, Math.min(360, Number(input.duration_minutes) || 90)),
      start_time: input.start_time.slice(0, 40),
      end_time: input.end_time.slice(0, 40),
      randomize_questions: Boolean(input.randomize_questions),
      randomize_options: Boolean(input.randomize_options),
      is_active: Boolean(input.is_active),
      updatedAt: serverTimestamp(),
    });
    if (oldToken && oldToken !== nextToken) {
      batch.delete(doc(db, 'exam_tokens', oldToken));
    }
    batch.set(doc(db, 'exam_tokens', nextToken), {
      package_id: existingPkg.id,
      is_active: Boolean(input.is_active),
      teacher_email: existingPkg.teacher_email || '',
      ownerUid: uid,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `exam_packages/${existingPkg.id}`);
  }
}

export async function deleteExamPackage(pkg: ExamPackage): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'exam_packages', pkg.id));
    if (pkg.token) {
      batch.delete(doc(db, 'exam_tokens', pkg.token.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '')));
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `exam_packages/${pkg.id}`);
  }
}

// ================= QUESTIONS & ISOLATED ANSWER KEYS =================

export async function listQuestionsWithKeys(packageId: string): Promise<Question[]> {
  try {
    const [qSnap, kSnap] = await Promise.all([
      getDocs(query(collection(db, 'exam_packages', packageId, 'questions'), limit(300))),
      getDocs(query(collection(db, 'exam_packages', packageId, 'answer_keys'), limit(300))),
    ]);
    const keyMap = new Map<string, QuestionAnswerKey>();
    for (const kDoc of kSnap.docs) {
      keyMap.set(kDoc.id, kDoc.data().answer_key as QuestionAnswerKey);
    }

    return qSnap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          package_id: packageId,
          teacher_id: null,
          question_type: data.question_type as QuestionType,
          prompt: String(data.prompt || ''),
          image_url: data.image_url ? String(data.image_url) : null,
          audio_url: data.audio_url ? String(data.audio_url) : null,
          audio_max_plays: Number(data.audio_max_plays || 2),
          options: data.options as QuestionOptionsPayload,
          answer_key: keyMap.get(d.id),
          weight: Number(data.weight || 1),
          order_index: Number(data.order_index || 0),
          created_at: isoFromFirestore(data.createdAt),
        };
      })
      .sort((a, b) => a.order_index - b.order_index || a.created_at.localeCompare(b.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `exam_packages/${packageId}/questions`);
  }
}

export async function createQuestion(
  authSession: AuthSession,
  pkg: ExamPackage,
  input: {
    question_type: QuestionType;
    prompt: string;
    image_url: string | null;
    audio_url: string | null;
    audio_max_plays: number;
    options: QuestionOptionsPayload;
    answer_key: QuestionAnswerKey;
    weight: number;
    order_index: number;
  }
): Promise<string> {
  const uid = authSession.uid || auth.currentUser?.uid || '';
  const cleanImageUrl = (input.image_url || '').trim();
  if (cleanImageUrl.length > 200000) {
    throw new Error('Ukuran gambar soal terlalu besar. Gunakan gambar lain yang lebih ringan.');
  }
  const qId = crypto.randomUUID();
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'exam_packages', pkg.id, 'questions', qId), {
      package_id: pkg.id,
      teacher_email: pkg.teacher_email || '',
      question_type: input.question_type,
      prompt: input.prompt.trim().slice(0, 15000),
      image_url: cleanImageUrl,
      audio_url: (input.audio_url || '').trim().slice(0, 1000),
      audio_max_plays: Math.max(1, Math.min(10, Number(input.audio_max_plays) || 2)),
      options: input.options,
      weight: Math.max(0.1, Math.min(100, Number(input.weight) || 1)),
      order_index: Math.max(0, Number(input.order_index) || 0),
      ownerUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'exam_packages', pkg.id, 'answer_keys', qId), {
      package_id: pkg.id,
      question_id: qId,
      question_type: input.question_type,
      answer_key: input.answer_key,
      weight: Math.max(0.1, Math.min(100, Number(input.weight) || 1)),
      ownerUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'exam_packages', pkg.id), {
      question_count: increment(1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return qId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `exam_packages/${pkg.id}/questions/${qId}`);
  }
}

export async function updateQuestion(
  pkgId: string,
  qId: string,
  input: {
    question_type: QuestionType;
    prompt: string;
    image_url: string | null;
    audio_url: string | null;
    audio_max_plays: number;
    options: QuestionOptionsPayload;
    answer_key: QuestionAnswerKey;
    weight: number;
  }
): Promise<void> {
  const cleanImageUrl = (input.image_url || '').trim();
  if (cleanImageUrl.length > 200000) {
    throw new Error('Ukuran gambar soal terlalu besar. Gunakan gambar lain yang lebih ringan.');
  }
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'exam_packages', pkgId, 'questions', qId), {
      question_type: input.question_type,
      prompt: input.prompt.trim().slice(0, 15000),
      image_url: cleanImageUrl,
      audio_url: (input.audio_url || '').trim().slice(0, 1000),
      audio_max_plays: Math.max(1, Math.min(10, Number(input.audio_max_plays) || 2)),
      options: input.options,
      weight: Math.max(0.1, Math.min(100, Number(input.weight) || 1)),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'exam_packages', pkgId, 'answer_keys', qId), {
      question_type: input.question_type,
      answer_key: input.answer_key,
      weight: Math.max(0.1, Math.min(100, Number(input.weight) || 1)),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `exam_packages/${pkgId}/questions/${qId}`);
  }
}

export async function deleteQuestion(pkgId: string, qId: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'exam_packages', pkgId, 'questions', qId));
    batch.delete(doc(db, 'exam_packages', pkgId, 'answer_keys', qId));
    batch.update(doc(db, 'exam_packages', pkgId), {
      question_count: increment(-1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `exam_packages/${pkgId}/questions/${qId}`);
  }
}

export async function bulkUpdateQuestionWeights(
  pkgId: string,
  questionIds: string[],
  weight: number
): Promise<void> {
  const safeW = Math.max(0.1, Math.min(100, weight));
  try {
    const batch = writeBatch(db);
    for (const qId of questionIds) {
      batch.update(doc(db, 'exam_packages', pkgId, 'questions', qId), {
        weight: safeW,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'exam_packages', pkgId, 'answer_keys', qId), {
        weight: safeW,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `exam_packages/${pkgId}/questions`);
  }
}

export async function bulkCreateQuestions(
  authSession: AuthSession,
  pkg: ExamPackage,
  drafts: ImportedQuestionDraft[],
  startOrderIndex: number
): Promise<number> {
  const uid = authSession.uid || auth.currentUser?.uid || '';
  const validDrafts = drafts.filter((d) => d.valid);
  if (validDrafts.length === 0) return 0;

  try {
    let order = startOrderIndex;
    for (let i = 0; i < validDrafts.length; i += 100) {
      const chunk = validDrafts.slice(i, i + 100);
      const batch = writeBatch(db);
      for (const d of chunk) {
        order++;
        const qId = crypto.randomUUID();
        batch.set(doc(db, 'exam_packages', pkg.id, 'questions', qId), {
          package_id: pkg.id,
          teacher_email: pkg.teacher_email || '',
          question_type: d.question_type,
          prompt: d.prompt.trim().slice(0, 15000),
          image_url: '',
          audio_url: '',
          audio_max_plays: Math.max(1, Math.min(10, Number(d.audio_max_plays) || 2)),
          options: d.options,
          weight: Math.max(0.1, Math.min(100, Number(d.weight) || 1)),
          order_index: order,
          ownerUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'exam_packages', pkg.id, 'answer_keys', qId), {
          package_id: pkg.id,
          question_id: qId,
          question_type: d.question_type,
          answer_key: d.answer_key,
          weight: Math.max(0.1, Math.min(100, Number(d.weight) || 1)),
          ownerUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      batch.update(doc(db, 'exam_packages', pkg.id), {
        question_count: increment(chunk.length),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    }
    return validDrafts.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `exam_packages/${pkg.id}/questions`);
  }
}

// ================= STUDENT EXAM START & REAL-TIME SYNC =================

export async function startOrResumeStudentExam(
  user: User,
  nisnInput: string,
  tokenInput: string,
  school: SchoolSettings
): Promise<ActiveStudentExamPayload> {
  const cleanNisn = sanitizeId(nisnInput);
  const cleanToken = tokenInput.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');

  if (cleanNisn.length < 4 || !cleanToken) {
    throw new Error('NISN dan Token Ujian wajib diisi.');
  }

  const studentResult = await lookupStudentByNisn(cleanNisn, school.participant_no_template);
  if (!studentResult) {
    throw new Error('NISN tidak ditemukan. Periksa kembali nomor NISN Anda.');
  }
  const { student, participant_number } = studentResult;

  if (student.status !== 'AKTIF') {
    throw new Error(
      'Akses ujian Anda berstatus NONAKTIF / diblokir oleh Admin Sekolah. Hubungi proktor ruang.'
    );
  }

  let pkgId = '';
  try {
    const tokenSnap = await getDoc(doc(db, 'exam_tokens', cleanToken));
    if (!tokenSnap.exists() || !tokenSnap.data().is_active) {
      throw new Error('Token Ujian tidak valid atau paket ujian belum diaktifkan.');
    }
    pkgId = String(tokenSnap.data().package_id);
  } catch (err) {
    if (err instanceof Error && !err.message.includes('permission')) throw err;
    handleFirestoreError(err, OperationType.GET, `exam_tokens/${cleanToken}`);
  }

  let pkg: ExamPackage;
  try {
    const pkgSnap = await getDoc(doc(db, 'exam_packages', pkgId));
    if (!pkgSnap.exists() || !pkgSnap.data().is_active) {
      throw new Error('Paket ujian tidak ditemukan atau belum diaktifkan.');
    }
    pkg = mapPackageDoc(pkgSnap.id, pkgSnap.data());
  } catch (err) {
    if (err instanceof Error && !err.message.includes('permission')) throw err;
    handleFirestoreError(err, OperationType.GET, `exam_packages/${pkgId}`);
  }

  const gradeOk =
    pkg.target_grade === 'SEMUA' ||
    pkg.target_grade
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .includes(student.grade_level.toUpperCase());
  const majorOk =
    pkg.target_major === 'SEMUA' ||
    pkg.target_major
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .includes(student.major.toUpperCase());

  if (!gradeOk || !majorOk) {
    throw new Error(
      `Token ini ditujukan untuk jenjang/jurusan lain (Anda tercatat di ${student.class_name}).`
    );
  }

  const nowMs = Date.now();
  const startMs = parseWibToEpochMs(pkg.start_time);
  const endMs = parseWibToEpochMs(pkg.end_time);

  const sessionId = `${pkg.id}__${student.nisn}`;
  const sessionRef = doc(db, 'exam_sessions', sessionId);
  let existingSessionData: Record<string, unknown> | null = null;
  try {
    const existingSnap = await getDoc(sessionRef);
    if (existingSnap.exists()) {
      existingSessionData = existingSnap.data();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `exam_sessions/${sessionId}`);
  }

  if (existingSessionData && existingSessionData.status !== 'IN_PROGRESS') {
    throw new Error(
      existingSessionData.status === 'DISQUALIFIED'
        ? 'Sesi ujian Anda telah dihentikan otomatis karena pelanggaran tata tertib (3/3).'
        : 'Anda sudah menyelesaikan paket ujian ini. Pengumpulan ganda tidak diperbolehkan.'
    );
  }

  if (!Number.isNaN(startMs) && nowMs < startMs) {
    throw new Error(`Jadwal ujian belum dimulai. Mulai: ${formatWibReadable(pkg.start_time)}.`);
  }
  if (!Number.isNaN(endMs) && nowMs > endMs && !existingSessionData) {
    throw new Error(`Jadwal ujian telah berakhir pada ${formatWibReadable(pkg.end_time)}.`);
  }

  // Load student-safe questions (NO answer keys!)
  let rawQuestions: Array<{
    id: string;
    question_type: QuestionType;
    prompt: string;
    image_url: string | null;
    audio_url: string | null;
    audio_max_plays: number;
    options: QuestionOptionsPayload;
    weight: number;
    order_index: number;
    created_at: string;
  }> = [];
  try {
    const qSnap = await getDocs(query(collection(db, 'exam_packages', pkg.id, 'questions'), limit(300)));
    rawQuestions = qSnap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          question_type: data.question_type as QuestionType,
          prompt: String(data.prompt || ''),
          image_url: data.image_url ? String(data.image_url) : null,
          audio_url: data.audio_url ? String(data.audio_url) : null,
          audio_max_plays: Number(data.audio_max_plays || 2),
          options: data.options as QuestionOptionsPayload,
          weight: Number(data.weight || 1),
          order_index: Number(data.order_index || 0),
          created_at: isoFromFirestore(data.createdAt),
        };
      })
      .sort((a, b) => a.order_index - b.order_index || a.created_at.localeCompare(b.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `exam_packages/${pkg.id}/questions`);
  }

  if (rawQuestions.length === 0) {
    throw new Error('Paket ujian ini belum memiliki soal. Hubungi proktor atau guru.');
  }

  let questionOrder: string[];
  let optionOrderMap: Record<string, string[]>;
  let answers: Record<string, StudentAnswerValue> = {};
  let doubtful: Record<string, boolean> = {};
  let audioPlays: Record<string, number> = {};
  let violations = 0;
  let warningMessage: string | null = null;
  let warningSeq = 0;
  let remainingSeconds = pkg.duration_minutes * 60;

  if (existingSessionData) {
    questionOrder = (existingSessionData.question_order as string[]) || rawQuestions.map((q) => q.id);
    optionOrderMap = (existingSessionData.option_order as Record<string, string[]>) || {};
    answers = (existingSessionData.answers as Record<string, StudentAnswerValue>) || {};
    doubtful = (existingSessionData.doubtful as Record<string, boolean>) || {};
    audioPlays = (existingSessionData.audio_plays as Record<string, number>) || {};
    violations = Number(existingSessionData.violations || 0);
    warningMessage = existingSessionData.warning_message ? String(existingSessionData.warning_message) : null;
    warningSeq = Number(existingSessionData.warning_seq || 0);
    remainingSeconds = Math.max(1, Number(existingSessionData.remaining_seconds || remainingSeconds));
    if (!Number.isNaN(endMs)) {
      const secsUntilEnd = Math.max(0, Math.floor((endMs - nowMs) / 1000));
      if (secsUntilEnd > 0) remainingSeconds = Math.min(remainingSeconds, secsUntilEnd);
    }
  } else {
    const seedBase = `${student.nisn}:${pkg.id}`;
    const orderedQs = pkg.randomize_questions
      ? deterministicShuffle(rawQuestions, `${seedBase}:questions`)
      : rawQuestions;
    questionOrder = orderedQs.map((q) => q.id);

    optionOrderMap = {};
    for (const q of rawQuestions) {
      if (q.question_type === 'PG_BIASA' || q.question_type === 'PG_KOMPLEKS') {
        const items = (q.options as { items: Array<{ key: string; text: string }> }).items || [];
        const keys = items.map((i) => i.key);
        optionOrderMap[q.id] = pkg.randomize_options
          ? deterministicShuffle(keys, `${seedBase}:opt:${q.id}`)
          : keys;
      } else if (q.question_type === 'MENJODOHKAN') {
        const matches = (q.options as { matches: Array<{ id: string; text: string }> }).matches || [];
        const ids = matches.map((m) => m.id);
        optionOrderMap[q.id] = pkg.randomize_options
          ? deterministicShuffle(ids, `${seedBase}:match:${q.id}`)
          : ids;
      }
    }

    if (!Number.isNaN(endMs)) {
      const secsUntilEnd = Math.max(60, Math.floor((endMs - nowMs) / 1000));
      remainingSeconds = Math.min(remainingSeconds, secsUntilEnd);
    }

    const nowIso = new Date().toISOString();
    try {
      await setDoc(sessionRef, {
        ownerUid: user.uid,
        ownerEmail: (user.email || '').toLowerCase(),
        package_id: pkg.id,
        package_title: pkg.title.slice(0, 200),
        subject: pkg.subject.slice(0, 120),
        package_teacher_email: (pkg.teacher_email || '').toLowerCase(),
        student_id: student.id,
        nisn: student.nisn,
        student_name: student.full_name.slice(0, 150),
        class_name: student.class_name.slice(0, 60),
        major: student.major.slice(0, 40),
        room: student.room.slice(0, 60),
        question_order: questionOrder,
        option_order: optionOrderMap,
        answers: {},
        doubtful: {},
        audio_plays: {},
        violations: 0,
        violation_logs: [],
        warning_message: '',
        warning_seq: 0,
        status: 'IN_PROGRESS',
        remaining_seconds: remainingSeconds,
        started_at: nowIso,
        last_sync_at: nowIso,
        finished_at: '',
        score: null,
        max_score: null,
        correct_count: null,
        total_questions: rawQuestions.length,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `exam_sessions/${sessionId}`);
    }
  }

  const qById = new Map(rawQuestions.map((q) => [q.id, q]));
  const studentQuestions: StudentQuestionView[] = [];
  const visualLabels = ['A', 'B', 'C', 'D', 'E'];

  for (const qId of questionOrder) {
    const q = qById.get(qId);
    if (!q) continue;

    if (q.question_type === 'PG_BIASA' || q.question_type === 'PG_KOMPLEKS') {
      const items = (q.options as { items: Array<{ key: string; text: string }> }).items || [];
      const orderKeys = optionOrderMap[q.id] || items.map((i) => i.key);
      const itemMap = new Map(items.map((i) => [i.key, i.text]));
      const visualOptionMap = orderKeys
        .map((origKey, idx) => ({
          visualLabel: visualLabels[idx] || origKey,
          originalKey: origKey,
          text: itemMap.get(origKey) || '',
        }))
        .filter((v) => v.text.length > 0);

      studentQuestions.push({
        id: q.id,
        question_type: q.question_type,
        prompt: q.prompt,
        image_url: q.image_url,
        audio_url: q.audio_url,
        audio_max_plays: q.audio_max_plays || 2,
        options: q.options,
        visual_option_map: visualOptionMap,
        weight: q.weight,
      });
    } else if (q.question_type === 'MENJODOHKAN') {
      const mOpts = q.options as {
        premises: Array<{ id: string; text: string }>;
        matches: Array<{ id: string; text: string }>;
      };
      const orderIds = optionOrderMap[q.id] || mOpts.matches.map((m) => m.id);
      const mMap = new Map(mOpts.matches.map((m) => [m.id, m]));
      const orderedMatches = orderIds.map((id) => mMap.get(id)!).filter(Boolean);

      studentQuestions.push({
        id: q.id,
        question_type: q.question_type,
        prompt: q.prompt,
        image_url: q.image_url,
        audio_url: q.audio_url,
        audio_max_plays: q.audio_max_plays || 2,
        options: { premises: mOpts.premises, matches: orderedMatches },
        weight: q.weight,
      });
    } else {
      studentQuestions.push({
        id: q.id,
        question_type: q.question_type,
        prompt: q.prompt,
        image_url: q.image_url,
        audio_url: q.audio_url,
        audio_max_plays: q.audio_max_plays || 2,
        options: q.options,
        weight: q.weight,
      });
    }
  }

  return {
    session_id: sessionId,
    student,
    participant_number,
    exam_package: {
      id: pkg.id,
      code: pkg.code,
      title: pkg.title,
      subject: pkg.subject,
      duration_minutes: pkg.duration_minutes,
      end_time: pkg.end_time,
    },
    school: {
      school_name: school.school_name,
      header_subtitle: school.header_subtitle,
      logo_url: school.logo_url,
      show_score_to_student: school.show_score_to_student,
    },
    questions: studentQuestions,
    answers,
    doubtful,
    audio_plays: audioPlays,
    violations,
    warning_message: warningMessage,
    warning_seq: warningSeq,
    status: 'IN_PROGRESS',
    remaining_seconds: remainingSeconds,
    score: null,
    correct_count: null,
    total_questions: studentQuestions.length,
  };
}

export function subscribeStudentSession(
  sessionId: string,
  onUpdate: (data: {
    status: ExamSessionRecord['status'];
    warning_message: string | null;
    warning_seq: number;
    score: number | null;
    correct_count: number | null;
    total_questions: number | null;
  }) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'exam_sessions', sessionId),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      onUpdate({
        status: d.status as ExamSessionRecord['status'],
        warning_message: d.warning_message ? String(d.warning_message) : null,
        warning_seq: Number(d.warning_seq || 0),
        score: d.score !== null && d.score !== undefined ? Number(d.score) : null,
        correct_count:
          d.correct_count !== null && d.correct_count !== undefined ? Number(d.correct_count) : null,
        total_questions:
          d.total_questions !== null && d.total_questions !== undefined
            ? Number(d.total_questions)
            : null,
      });
    },
    (err) => {
      handleFirestoreError(err, OperationType.GET, `exam_sessions/${sessionId}`);
    }
  );
}

export async function syncStudentExamProgress(
  sessionId: string,
  payload: {
    answers: Record<string, StudentAnswerValue>;
    doubtful: Record<string, boolean>;
    audio_plays: Record<string, number>;
    remaining_seconds: number;
  }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'exam_sessions', sessionId), {
      answers: payload.answers,
      doubtful: payload.doubtful,
      audio_plays: payload.audio_plays,
      remaining_seconds: Math.max(0, Math.floor(payload.remaining_seconds)),
      last_sync_at: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `exam_sessions/${sessionId}`);
  }
}

export async function registerStudentAudioPlay(
  sessionId: string,
  currentAudioPlays: Record<string, number>,
  questionId: string,
  maxPlays: number
): Promise<number | null> {
  const current = Number(currentAudioPlays[questionId] || 0);
  if (current >= maxPlays) return null;
  const nextMap = { ...currentAudioPlays, [questionId]: current + 1 };
  try {
    await updateDoc(doc(db, 'exam_sessions', sessionId), {
      audio_plays: nextMap,
      last_sync_at: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
    return nextMap[questionId];
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `exam_sessions/${sessionId}`);
  }
}

export async function recordStudentViolation(
  sessionId: string,
  currentViolations: number,
  reason: string,
  answers: Record<string, StudentAnswerValue>
): Promise<{ violations: number; status: ExamSessionRecord['status'] }> {
  const ref = doc(db, 'exam_sessions', sessionId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return { violations: currentViolations, status: 'COMPLETED' };
    const data = snap.data();
    if (data.status !== 'IN_PROGRESS') {
      return {
        violations: Number(data.violations || currentViolations),
        status: data.status as ExamSessionRecord['status'],
      };
    }

    const existingLogs = Array.isArray(data.violation_logs)
      ? (data.violation_logs as ViolationLogEntry[])
      : [];
    const nextLogs = [
      ...existingLogs.slice(-9),
      { timestamp: new Date().toISOString(), reason: reason.slice(0, 200) },
    ];
    const nextViolations = Number(data.violations || 0) + 1;
    const nextStatus: ExamSessionRecord['status'] =
      nextViolations >= 3 ? 'DISQUALIFIED' : 'IN_PROGRESS';
    const nowIso = new Date().toISOString();

    await updateDoc(ref, {
      violations: nextViolations,
      violation_logs: nextLogs,
      answers,
      status: nextStatus,
      ...(nextStatus === 'DISQUALIFIED' ? { finished_at: nowIso } : {}),
      last_sync_at: nowIso,
      updatedAt: serverTimestamp(),
    });

    return { violations: nextViolations, status: nextStatus };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `exam_sessions/${sessionId}`);
  }
}

export async function submitStudentExam(
  sessionId: string,
  payload: {
    answers: Record<string, StudentAnswerValue>;
    doubtful: Record<string, boolean>;
    audio_plays: Record<string, number>;
  }
): Promise<void> {
  const nowIso = new Date().toISOString();
  try {
    await updateDoc(doc(db, 'exam_sessions', sessionId), {
      answers: payload.answers,
      doubtful: payload.doubtful,
      audio_plays: payload.audio_plays,
      status: 'COMPLETED',
      remaining_seconds: 0,
      finished_at: nowIso,
      last_sync_at: nowIso,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `exam_sessions/${sessionId}`);
  }
}

// ================= MONITORING, GRADING & ITEM ANALYSIS =================

function mapSessionDoc(id: string, d: Record<string, unknown>): ExamSessionRecord {
  return {
    id,
    package_id: String(d.package_id || ''),
    package_title: String(d.package_title || ''),
    subject: String(d.subject || ''),
    student_id: String(d.student_id || ''),
    nisn: String(d.nisn || ''),
    student_name: String(d.student_name || ''),
    class_name: String(d.class_name || ''),
    major: String(d.major || ''),
    room: String(d.room || ''),
    answers: (d.answers as Record<string, StudentAnswerValue>) || {},
    doubtful: (d.doubtful as Record<string, boolean>) || {},
    audio_plays: (d.audio_plays as Record<string, number>) || {},
    violations: Number(d.violations || 0),
    violation_logs: Array.isArray(d.violation_logs)
      ? (d.violation_logs as ViolationLogEntry[])
      : [],
    warning_message: d.warning_message ? String(d.warning_message) : null,
    warning_seq: Number(d.warning_seq || 0),
    status: (d.status as ExamSessionRecord['status']) || 'IN_PROGRESS',
    remaining_seconds: Number(d.remaining_seconds || 0),
    started_at: String(d.started_at || ''),
    last_sync_at: String(d.last_sync_at || ''),
    finished_at: d.finished_at ? String(d.finished_at) : null,
    score: d.score !== null && d.score !== undefined ? Number(d.score) : null,
    max_score: d.max_score !== null && d.max_score !== undefined ? Number(d.max_score) : null,
    correct_count:
      d.correct_count !== null && d.correct_count !== undefined ? Number(d.correct_count) : null,
    total_questions:
      d.total_questions !== null && d.total_questions !== undefined
        ? Number(d.total_questions)
        : null,
  };
}

export async function listExamSessions(authSession: AuthSession): Promise<ExamSessionRecord[]> {
  try {
    const q =
      authSession.role === 'TEACHER'
        ? query(
            collection(db, 'exam_sessions'),
            where('package_teacher_email', '==', (authSession.email || '').toLowerCase()),
            limit(300)
          )
        : query(collection(db, 'exam_sessions'), limit(300));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapSessionDoc(d.id, d.data()))
      .sort((a, b) => b.started_at.localeCompare(a.started_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'exam_sessions');
  }
}

export function subscribeExamSessions(
  authSession: AuthSession,
  onData: (sessions: ExamSessionRecord[]) => void
): Unsubscribe {
  const q =
    authSession.role === 'TEACHER'
      ? query(
          collection(db, 'exam_sessions'),
          where('package_teacher_email', '==', (authSession.email || '').toLowerCase()),
          limit(300)
        )
      : query(collection(db, 'exam_sessions'), limit(300));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapSessionDoc(d.id, d.data()))
        .sort((a, b) => b.started_at.localeCompare(a.started_at));
      onData(list);
    },
    (err) => {
      handleFirestoreError(err, OperationType.LIST, 'exam_sessions');
    }
  );
}

export async function gradePendingSessionsForStaff(
  sessions: ExamSessionRecord[]
): Promise<ExamSessionRecord[]> {
  const ungraded = sessions.filter(
    (s) => s.status !== 'IN_PROGRESS' && s.score === null
  );
  if (ungraded.length === 0) return sessions;

  const pkgIds = [...new Set(ungraded.map((s) => s.package_id))];
  const qCache = new Map<string, ScoringQuestionItem[]>();

  for (const pkgId of pkgIds) {
    const qs = await listQuestionsWithKeys(pkgId);
    qCache.set(
      pkgId,
      qs.map((q) => ({
        id: q.id,
        question_type: q.question_type,
        prompt: q.prompt,
        options: q.options,
        answer_key: q.answer_key || { correct: '' },
        weight: q.weight,
        order_index: q.order_index,
      }))
    );
  }

  const gradedById = new Map<
    string,
    { score: number; max_score: number; correct_count: number; total_questions: number }
  >();

  try {
    const batch = writeBatch(db);
    for (const s of ungraded) {
      const qs = qCache.get(s.package_id) || [];
      const res = gradeSessionAnswers(qs, s.answers);
      batch.update(doc(db, 'exam_sessions', s.id), {
        score: res.score,
        max_score: res.maxScore,
        correct_count: res.correctCount,
        total_questions: res.totalQuestions,
        updatedAt: serverTimestamp(),
      });
      gradedById.set(s.id, {
        score: res.score,
        max_score: res.maxScore,
        correct_count: res.correctCount,
        total_questions: res.totalQuestions,
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'exam_sessions');
  }

  return sessions.map((s) => {
    const g = gradedById.get(s.id);
    return g ? { ...s, ...g } : s;
  });
}

export async function sendProctorWarning(
  sessionId: string,
  currentSeq: number,
  message: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'exam_sessions', sessionId), {
      warning_message: message.trim().slice(0, 500),
      warning_seq: currentSeq + 1,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `exam_sessions/${sessionId}`);
  }
}

export async function forceFinishSession(session: ExamSessionRecord): Promise<void> {
  const qs = await listQuestionsWithKeys(session.package_id);
  const scoringQs: ScoringQuestionItem[] = qs.map((q) => ({
    id: q.id,
    question_type: q.question_type,
    prompt: q.prompt,
    options: q.options,
    answer_key: q.answer_key || { correct: '' },
    weight: q.weight,
    order_index: q.order_index,
  }));
  const graded = gradeSessionAnswers(scoringQs, session.answers);
  const nowIso = new Date().toISOString();

  try {
    await updateDoc(doc(db, 'exam_sessions', session.id), {
      status: 'FORCE_FINISHED',
      remaining_seconds: 0,
      finished_at: nowIso,
      last_sync_at: nowIso,
      score: graded.score,
      max_score: graded.maxScore,
      correct_count: graded.correctCount,
      total_questions: graded.totalQuestions,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `exam_sessions/${session.id}`);
  }
}

export async function forceFinishAllSessions(
  activeSessions: ExamSessionRecord[]
): Promise<number> {
  if (activeSessions.length === 0) return 0;
  const pkgIds = [...new Set(activeSessions.map((s) => s.package_id))];
  const qCache = new Map<string, ScoringQuestionItem[]>();

  for (const pkgId of pkgIds) {
    const qs = await listQuestionsWithKeys(pkgId);
    qCache.set(
      pkgId,
      qs.map((q) => ({
        id: q.id,
        question_type: q.question_type,
        prompt: q.prompt,
        options: q.options,
        answer_key: q.answer_key || { correct: '' },
        weight: q.weight,
        order_index: q.order_index,
      }))
    );
  }

  const nowIso = new Date().toISOString();
  try {
    const batch = writeBatch(db);
    for (const s of activeSessions) {
      const qs = qCache.get(s.package_id) || [];
      const graded = gradeSessionAnswers(qs, s.answers);
      batch.update(doc(db, 'exam_sessions', s.id), {
        status: 'FORCE_FINISHED',
        remaining_seconds: 0,
        finished_at: nowIso,
        last_sync_at: nowIso,
        score: graded.score,
        max_score: graded.maxScore,
        correct_count: graded.correctCount,
        total_questions: graded.totalQuestions,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return activeSessions.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'exam_sessions');
  }
}

export async function resetExamSession(sessionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'exam_sessions', sessionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `exam_sessions/${sessionId}`);
  }
}
