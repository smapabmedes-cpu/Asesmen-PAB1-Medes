import type {
  ItemAnalysisOptionStat,
  ItemAnalysisRow,
  QuestionAnswerKey,
  QuestionOptionsPayload,
  QuestionType,
  StudentAnswerValue,
} from '../types/cbt';

export interface ScoringQuestionItem {
  id: string;
  question_type: QuestionType;
  prompt: string;
  options: QuestionOptionsPayload;
  answer_key: QuestionAnswerKey;
  weight: number;
  order_index: number;
}

export interface ScoringSessionItem {
  id: string;
  answers: Record<string, StudentAnswerValue>;
  status: string;
}

// Deterministic FNV-1a hash + Mulberry32 PRNG for consistent per-NISN randomization
function fnv1aHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function deterministicShuffle<T>(items: T[], seedStr: string): T[] {
  const arr = [...items];
  const rand = mulberry32(fnv1aHash(seedStr));
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function generateRandomToken(length = 6): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export function getNowWibDateTimeLocal(): string {
  const now = new Date();
  const wibMs = now.getTime() + 7 * 3600 * 1000;
  const d = new Date(wibMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function offsetWibDateTimeLocal(daysOffset: number): string {
  const now = new Date();
  const wibMs = now.getTime() + 7 * 3600 * 1000 + daysOffset * 24 * 3600 * 1000;
  const d = new Date(wibMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function parseWibToEpochMs(wibDateTimeStr: string): number {
  if (!wibDateTimeStr) return NaN;
  const clean = wibDateTimeStr.trim();
  if (/[Zz]$/.test(clean) || /[+-]\d{2}:\d{2}$/.test(clean)) {
    return Date.parse(clean);
  }
  const normalized = clean.replace(' ', 'T');
  const withSeconds = normalized.length === 16 ? `${normalized}:00` : normalized;
  return Date.parse(`${withSeconds}+07:00`);
}

export function formatWibReadable(wibDateTimeStr: string): string {
  const ms = parseWibToEpochMs(wibDateTimeStr);
  if (Number.isNaN(ms)) return wibDateTimeStr;
  return (
    new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms)) + ' WIB'
  );
}

export function evaluateQuestionScore(
  qType: QuestionType,
  optionsRaw: QuestionOptionsPayload,
  keyRaw: QuestionAnswerKey,
  ans: StudentAnswerValue | undefined
): { earnedRatio: number; isFullyCorrect: boolean } {
  if (ans === undefined || ans === null) {
    return { earnedRatio: 0, isFullyCorrect: false };
  }

  if (qType === 'PG_BIASA') {
    const key = (keyRaw as { correct: string }).correct;
    const isCorrect = typeof ans === 'string' && ans === key;
    return { earnedRatio: isCorrect ? 1 : 0, isFullyCorrect: isCorrect };
  }

  if (qType === 'PG_KOMPLEKS') {
    const correctList = Array.isArray((keyRaw as { correct: string[] }).correct)
      ? (keyRaw as { correct: string[] }).correct
      : [];
    const selectedList = Array.isArray(ans) ? ans : [];
    if (correctList.length === 0) return { earnedRatio: 0, isFullyCorrect: false };

    const correctSet = new Set(correctList);
    const selectedSet = new Set(selectedList);

    const isExact =
      correctSet.size === selectedSet.size &&
      [...correctSet].every((k) => selectedSet.has(k));

    let hits = 0;
    let misses = 0;
    for (const s of selectedSet) {
      if (correctSet.has(s)) hits++;
      else misses++;
    }
    const rawRatio = (hits - misses * 0.5) / correctSet.size;
    const clamped = Math.max(0, Math.min(1, rawRatio));
    return { earnedRatio: isExact ? 1 : clamped, isFullyCorrect: isExact };
  }

  if (qType === 'BENAR_SALAH') {
    const correctMap = (keyRaw as { correct: Record<string, 'BENAR' | 'SALAH'> }).correct || {};
    const statements = (optionsRaw as { statements: Array<{ id: string; text: string }> }).statements || [];
    const ansMap = (typeof ans === 'object' && !Array.isArray(ans) ? ans : {}) as Record<string, string>;
    if (statements.length === 0) return { earnedRatio: 0, isFullyCorrect: false };

    let correctCount = 0;
    for (const st of statements) {
      if (ansMap[st.id] && ansMap[st.id] === correctMap[st.id]) {
        correctCount++;
      }
    }
    const ratio = correctCount / statements.length;
    return {
      earnedRatio: ratio,
      isFullyCorrect: correctCount === statements.length,
    };
  }

  if (qType === 'MENJODOHKAN') {
    const correctMap = (keyRaw as { correct: Record<string, string> }).correct || {};
    const premises = (optionsRaw as { premises: Array<{ id: string; text: string }> }).premises || [];
    const ansMap = (typeof ans === 'object' && !Array.isArray(ans) ? ans : {}) as Record<string, string>;
    if (premises.length === 0) return { earnedRatio: 0, isFullyCorrect: false };

    let correctCount = 0;
    for (const pr of premises) {
      if (ansMap[pr.id] && ansMap[pr.id] === correctMap[pr.id]) {
        correctCount++;
      }
    }
    const ratio = correctCount / premises.length;
    return {
      earnedRatio: ratio,
      isFullyCorrect: correctCount === premises.length,
    };
  }

  return { earnedRatio: 0, isFullyCorrect: false };
}

export function gradeSessionAnswers(
  questions: ScoringQuestionItem[],
  answers: Record<string, StudentAnswerValue>
): { score: number; maxScore: number; correctCount: number; totalQuestions: number } {
  let earnedWeight = 0;
  let totalWeight = 0;
  let correctCount = 0;

  for (const q of questions) {
    const w = Number(q.weight) > 0 ? Number(q.weight) : 1;
    totalWeight += w;
    const { earnedRatio, isFullyCorrect } = evaluateQuestionScore(
      q.question_type,
      q.options,
      q.answer_key,
      answers[q.id]
    );
    earnedWeight += w * earnedRatio;
    if (isFullyCorrect) correctCount++;
  }

  const normalizedScore = totalWeight > 0 ? Math.round((earnedWeight / totalWeight) * 10000) / 100 : 0;

  return {
    score: normalizedScore,
    maxScore: 100,
    correctCount,
    totalQuestions: questions.length,
  };
}

export function buildItemAnalysis(
  questions: ScoringQuestionItem[],
  sessions: ScoringSessionItem[]
): ItemAnalysisRow[] {
  const finished = sessions.filter((s) => s.status !== 'IN_PROGRESS');
  const parsedAnswers = finished.map((s) => s.answers || {});

  return questions.map((q, idx) => {
    const options = q.options;
    const key = q.answer_key;
    const attemptCount = parsedAnswers.length;
    let correctCount = 0;

    const optionStats: ItemAnalysisOptionStat[] = [];

    if (q.question_type === 'PG_BIASA' || q.question_type === 'PG_KOMPLEKS') {
      const items = (options as { items: Array<{ key: string; text: string }> }).items || [];
      const correctKeys =
        q.question_type === 'PG_BIASA'
          ? new Set([(key as { correct: string }).correct])
          : new Set((key as { correct: string[] }).correct || []);

      const counts: Record<string, number> = {};
      for (const it of items) counts[it.key] = 0;

      for (const ansMap of parsedAnswers) {
        const val = ansMap[q.id];
        const { isFullyCorrect } = evaluateQuestionScore(q.question_type, options, key, val);
        if (isFullyCorrect) correctCount++;

        if (q.question_type === 'PG_BIASA' && typeof val === 'string') {
          if (counts[val] !== undefined) counts[val]++;
        } else if (q.question_type === 'PG_KOMPLEKS' && Array.isArray(val)) {
          for (const k of val) {
            if (counts[k] !== undefined) counts[k]++;
          }
        }
      }

      for (const it of items) {
        const c = counts[it.key] || 0;
        optionStats.push({
          label: `Opsi ${it.key}`,
          key: it.key,
          count: c,
          percentage: attemptCount > 0 ? Math.round((c / attemptCount) * 100) : 0,
          is_correct: correctKeys.has(it.key),
        });
      }
    } else if (q.question_type === 'BENAR_SALAH') {
      const statements = (options as { statements: Array<{ id: string; text: string }> }).statements || [];
      const correctMap = (key as { correct: Record<string, 'BENAR' | 'SALAH'> }).correct || {};
      const stHits: Record<string, number> = {};
      for (const st of statements) stHits[st.id] = 0;

      for (const ansMap of parsedAnswers) {
        const val = ansMap[q.id];
        const { isFullyCorrect } = evaluateQuestionScore(q.question_type, options, key, val);
        if (isFullyCorrect) correctCount++;

        if (val && typeof val === 'object' && !Array.isArray(val)) {
          for (const st of statements) {
            if ((val as Record<string, string>)[st.id] === correctMap[st.id]) {
              stHits[st.id]++;
            }
          }
        }
      }

      statements.forEach((st, sIdx) => {
        const c = stHits[st.id] || 0;
        optionStats.push({
          label: `Pernyataan ${sIdx + 1} (${correctMap[st.id] || '-'})`,
          key: st.id,
          count: c,
          percentage: attemptCount > 0 ? Math.round((c / attemptCount) * 100) : 0,
          is_correct: true,
        });
      });
    } else if (q.question_type === 'MENJODOHKAN') {
      const premises = (options as { premises: Array<{ id: string; text: string }> }).premises || [];
      const correctMap = (key as { correct: Record<string, string> }).correct || {};
      const prHits: Record<string, number> = {};
      for (const pr of premises) prHits[pr.id] = 0;

      for (const ansMap of parsedAnswers) {
        const val = ansMap[q.id];
        const { isFullyCorrect } = evaluateQuestionScore(q.question_type, options, key, val);
        if (isFullyCorrect) correctCount++;

        if (val && typeof val === 'object' && !Array.isArray(val)) {
          for (const pr of premises) {
            if ((val as Record<string, string>)[pr.id] === correctMap[pr.id]) {
              prHits[pr.id]++;
            }
          }
        }
      }

      premises.forEach((pr, pIdx) => {
        const c = prHits[pr.id] || 0;
        optionStats.push({
          label: `Pasangan ${pIdx + 1} tepat`,
          key: pr.id,
          count: c,
          percentage: attemptCount > 0 ? Math.round((c / attemptCount) * 100) : 0,
          is_correct: true,
        });
      });
    }

    const correctRate = attemptCount > 0 ? Math.round((correctCount / attemptCount) * 1000) / 10 : 0;
    let difficulty: ItemAnalysisRow['difficulty'] = 'Sedang';
    if (attemptCount > 0) {
      if (correctRate >= 70) difficulty = 'Mudah';
      else if (correctRate < 30) difficulty = 'Sukar / Perlu Revisi';
    }

    const plainPrompt = q.prompt.replace(/\$\$?[^$]+\$\$?/g, '[Rumus]').replace(/\s+/g, ' ').trim();

    return {
      question_id: q.id,
      number: idx + 1,
      question_type: q.question_type,
      prompt_preview: plainPrompt.length > 110 ? `${plainPrompt.slice(0, 110)}...` : plainPrompt,
      attempt_count: attemptCount,
      correct_count: correctCount,
      correct_rate: correctRate,
      difficulty,
      option_stats: optionStats,
    };
  });
}
