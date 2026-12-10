import type {
  ItemAnalysisOptionStat,
  ItemAnalysisRow,
  QuestionAnswerKey,
  QuestionOptionsPayload,
  QuestionType,
  StudentAnswerValue,
} from '../src/types/cbt.ts';

export interface DbQuestionRow {
  id: string;
  question_type: QuestionType;
  prompt: string;
  options_json: string;
  answer_key_json: string;
  weight: number;
  order_index: number;
}

export interface DbSessionRow {
  id: string;
  answers_json: string;
  status: string;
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
  questions: DbQuestionRow[],
  answers: Record<string, StudentAnswerValue>
): { score: number; maxScore: number; correctCount: number; totalQuestions: number } {
  let earnedWeight = 0;
  let totalWeight = 0;
  let correctCount = 0;

  for (const q of questions) {
    const w = Number(q.weight) > 0 ? Number(q.weight) : 1;
    totalWeight += w;
    const options = JSON.parse(q.options_json) as QuestionOptionsPayload;
    const key = JSON.parse(q.answer_key_json) as QuestionAnswerKey;
    const { earnedRatio, isFullyCorrect } = evaluateQuestionScore(
      q.question_type,
      options,
      key,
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
  questions: DbQuestionRow[],
  sessions: DbSessionRow[]
): ItemAnalysisRow[] {
  const finished = sessions.filter((s) => s.status !== 'IN_PROGRESS');
  const parsedAnswers = finished.map((s) => {
    try {
      return JSON.parse(s.answers_json || '{}') as Record<string, StudentAnswerValue>;
    } catch {
      return {};
    }
  });

  return questions.map((q, idx) => {
    const options = JSON.parse(q.options_json) as QuestionOptionsPayload;
    const key = JSON.parse(q.answer_key_json) as QuestionAnswerKey;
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
