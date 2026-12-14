export type QuestionType = 'PG_BIASA' | 'PG_KOMPLEKS' | 'BENAR_SALAH' | 'MENJODOHKAN';

export type StudentStatus = 'AKTIF' | 'NONAKTIF';

export type ExamSessionStatus =
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'DISQUALIFIED'
  | 'FORCE_FINISHED';

export interface SchoolSettings {
  school_name: string;
  header_subtitle: string;
  portal_title: string;
  logo_url: string;
  participant_no_template: string;
  default_token: string;
  default_duration: number;
  show_score_to_student: boolean;
  admin_pin_configured: boolean;
  admin_env_override: boolean;
}

export interface Teacher {
  id: string;
  nip: string;
  name_with_title: string;
  subject: string;
  email?: string;
  pin_code?: string;
  allow_image_upload: boolean;
  created_at: string;
}

export interface Student {
  id: string;
  nisn: string;
  full_name: string;
  grade_level: string;
  major: string;
  class_name: string;
  room: string;
  session_shift: string;
  status: StudentStatus;
  seat_order: number;
  created_at: string;
}

export interface ExamPackage {
  id: string;
  code: string;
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
  teacher_id: string | null;
  teacher_email?: string;
  teacher_name?: string | null;
  is_active: boolean;
  question_count?: number;
  created_at: string;
}

export interface OptionItem {
  key: string; // 'A' | 'B' | 'C' | 'D' | 'E'
  text: string;
}

export interface StatementItem {
  id: string;
  text: string;
}

export interface MatchingItem {
  id: string;
  text: string;
}

export type QuestionOptionsPayload =
  | { items: OptionItem[] }
  | { statements: StatementItem[] }
  | { premises: MatchingItem[]; matches: MatchingItem[] };

export type QuestionAnswerKey =
  | { correct: string } // PG_BIASA
  | { correct: string[] } // PG_KOMPLEKS
  | { correct: Record<string, 'BENAR' | 'SALAH'> } // BENAR_SALAH
  | { correct: Record<string, string> }; // MENJODOHKAN (premiseId -> matchId)

export interface Question {
  id: string;
  package_id: string;
  teacher_id: string | null;
  question_type: QuestionType;
  prompt: string;
  image_url: string | null;
  audio_url: string | null;
  audio_max_plays: number;
  options: QuestionOptionsPayload;
  answer_key?: QuestionAnswerKey; // Hidden from student payload during exam
  weight: number;
  order_index: number;
  created_at: string;
}

export interface StudentQuestionView {
  id: string;
  question_type: QuestionType;
  prompt: string;
  image_url: string | null;
  audio_url: string | null;
  audio_max_plays: number;
  options: QuestionOptionsPayload;
  // For PG_BIASA / PG_KOMPLEKS when options are shuffled:
  // visualItems maps index 0..4 to visual label ('A'..'E') and originalKey
  visual_option_map?: Array<{ visualLabel: string; originalKey: string; text: string }>;
  weight: number;
}

export type StudentAnswerValue =
  | string // PG_BIASA originalKey
  | string[] // PG_KOMPLEKS originalKeys
  | Record<string, 'BENAR' | 'SALAH'> // BENAR_SALAH
  | Record<string, string>; // MENJODOHKAN

export interface ViolationLogEntry {
  timestamp: string;
  reason: string;
}

export interface ExamSessionRecord {
  id: string;
  package_id: string;
  package_title?: string;
  subject?: string;
  student_id: string;
  nisn: string;
  student_name: string;
  class_name: string;
  major: string;
  room: string;
  answers: Record<string, StudentAnswerValue>;
  doubtful: Record<string, boolean>;
  audio_plays: Record<string, number>;
  violations: number;
  violation_logs: ViolationLogEntry[];
  warning_message: string | null;
  warning_seq: number;
  status: ExamSessionStatus;
  remaining_seconds: number;
  started_at: string;
  last_sync_at: string;
  finished_at: string | null;
  score: number | null;
  max_score: number | null;
  correct_count: number | null;
  total_questions: number | null;
}

export interface ActiveStudentExamPayload {
  session_id: string;
  student: Student;
  participant_number: string;
  exam_package: {
    id: string;
    code: string;
    title: string;
    subject: string;
    duration_minutes: number;
    end_time: string;
  };
  school: {
    school_name: string;
    header_subtitle: string;
    logo_url: string;
    show_score_to_student: boolean;
  };
  questions: StudentQuestionView[];
  answers: Record<string, StudentAnswerValue>;
  doubtful: Record<string, boolean>;
  audio_plays: Record<string, number>;
  violations: number;
  warning_message: string | null;
  warning_seq: number;
  status: ExamSessionStatus;
  remaining_seconds: number;
  score: number | null;
  correct_count: number | null;
  total_questions: number | null;
}

export interface ItemAnalysisOptionStat {
  label: string;
  key: string;
  count: number;
  percentage: number;
  is_correct: boolean;
}

export interface ItemAnalysisRow {
  question_id: string;
  number: number;
  question_type: QuestionType;
  prompt_preview: string;
  attempt_count: number;
  correct_count: number;
  correct_rate: number;
  difficulty: 'Mudah' | 'Sedang' | 'Sukar / Perlu Revisi';
  option_stats: ItemAnalysisOptionStat[];
}

export interface AuthSession {
  token: string;
  role: 'ADMIN' | 'TEACHER';
  uid?: string;
  email?: string;
  teacherId?: string;
  teacherName?: string;
  subject?: string;
  allowImageUpload?: boolean;
}

export interface ImportedQuestionDraft {
  question_type: QuestionType;
  prompt: string;
  options: QuestionOptionsPayload;
  answer_key: QuestionAnswerKey;
  weight: number;
  audio_max_plays: number;
  valid: boolean;
  key_configured?: boolean;
  error?: string;
}
