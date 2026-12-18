// js/tutor-prompt.js
// What the AI tutor is told, as pure functions with no DOM or storage access,
// so the evaluation set (data/ai-eval, scripts/eval-tutor.mjs) and its
// regression test build exactly the prompts the app sends.

/** Cap on the lesson JSON handed to the tutor. The largest book lesson (l5d1, with furigana) is ~14.6k characters. */
export const TUTOR_CONTEXT_MAX_CHARS = 16000;

const FIRST_CHALLENGE_PROMPT = '始めましょう。最初の課題をください。';

const REFERENCE_ONLY = 'gợi ý tham khảo — sách không in đáp án cho câu này, không khẳng định như đáp án chính thức';
const SOURCE_PHRASE = { 'book-key': 'đáp án in trong sách — giải thích theo đúng đáp án này', 'ai-reference': REFERENCE_ONLY, unverified: REFERENCE_ONLY };

const SOURCE_FOR_TUTOR = { 'book-key': 'sách in đáp án', 'ai-solved': 'sách không in đáp án', unverified: 'sách không in đáp án' };

/** Lesson JSON for the tutor: capped, with provenance values spelled out so internal labels never reach a reply. */
export function lessonContentForTutor(content) {
  return JSON.stringify(content || {}, (key, value) => (key === 'answerSource' ? SOURCE_FOR_TUTOR[value] || value : value))
    .slice(0, TUTOR_CONTEXT_MAX_CHARS);
}

/** The focused question as readable lines: raw JSON invited the model to paste it, field names and all. */
export function describeFocusedQuestion(question) {
  return [
    `Đề: ${question.prompt || ''}`,
    question.options?.length ? `Các lựa chọn: ${question.options.join(' / ')}` : '',
    question.selectedAnswer ? `Người học đã chọn: ${question.selectedAnswer}` : '',
    question.correctAnswer
      ? `Đáp án: ${question.correctAnswer} (${SOURCE_PHRASE[question.source] || REFERENCE_ONLY})`
      : 'Đáp án: không có trong dữ liệu gửi kèm — không tự khẳng định đáp án',
  ].filter(Boolean).join('\n');
}

/** The learner-side opening message of a fresh tutor conversation. */
export function firstTutorRequest({ lessonContext = null, hasWeakness = false } = {}) {
  if (lessonContext?.focusedQuestion) {
    return 'Giải thích ngay câu cụ thể trong ngữ cảnh, lý do tôi chọn sai và cách nhận biết đáp án. Nếu chưa có nguồn xác minh, nói rõ.';
  }
  if (hasWeakness) {
    return 'Hãy bắt đầu ngay bằng một câu hỏi ngắn nhắm vào điểm yếu ưu tiên số 1 trong hồ sơ; chưa đưa đáp án trước khi tôi trả lời.';
  }
  if (lessonContext) return 'Hãy bắt đầu bằng một câu hỏi hoặc thử thách ngắn dựa đúng vào bài học trong ngữ cảnh.';
  return FIRST_CHALLENGE_PROMPT;
}

/**
 * System prompt: the tutor persona, then the learner memory, the focused
 * question with its answer provenance, the open lesson, and the weaknesses.
 * The learner's display name is never an input: it is seeded from the Google
 * account's full name, which the learner never agreed to send to an LLM.
 * @param {{ base: string, memory?: string, lessonContext?: object|null, weaknessContext?: string }} input
 * @returns {string}
 */
export function buildTutorSystemPrompt({ base, memory = '', lessonContext = null, weaknessContext = '' }) {
  let prompt = base + '\nGiữ nguyên chính tả và cách ghi từ trong đề. Chỉ thêm furigana cho từ mới, theo cả từ như {禁止|きんし}. Nếu không chắc cách đọc, chỉ viết từ gốc. Không xuất dấu ngoặc dang dở.';
  if (memory) {
    prompt += `\n\nGhi nhớ về người học từ các buổi học trước (thói quen, lỗi thường gặp, chủ đề quan tâm, cách trò chuyện họ thích) — áp dụng một cách tự nhiên khi phù hợp, không đọc lại nguyên văn: ${memory}`;
  }
  if (lessonContext?.focusedQuestion) {
    prompt += `\n\nCâu cần giải thích trước tiên:\n${describeFocusedQuestion(lessonContext.focusedQuestion)}\nDùng tiếng Việt, chỉ ra lý do lựa chọn sai, giải thích các lựa chọn. Nếu đáp án là gợi ý tham khảo, nói rõ với người học rằng sách không in đáp án cho câu này. Không chép lại nguyên khối thông tin trên; khi nhắc nguồn, chỉ nói "đáp án in trong sách" hoặc "gợi ý tham khảo".`;
  }
  if (lessonContext) {
    prompt += `\n\nNgữ cảnh bài học đang mở (nội dung nguồn sách, không được thay thế hoặc bịa thêm):\nDanh mục: ${lessonContext.category || ''}\nTiêu đề: ${lessonContext.title || ''}\nTiêu đề tiếng Anh: ${lessonContext.titleEn || ''}\nDữ liệu: ${lessonContext.content || ''}\nHãy tập trung câu hỏi và giải thích vào đúng bài này.`;
  }
  if (weaknessContext) {
    prompt += `\n\nHồ sơ luyện tập và mức bao phủ từ các hoạt động đã ghi (dùng đúng dữ liệu này, không bịa thêm):\n${weaknessContext}\nƯu tiên điểm yếu đang đến hạn và hỏi từng câu ngắn một. Sau mỗi câu, giải thích vì sao đáp án cũ dễ nhầm rồi mới chuyển sang thử thách tiếp theo.`;
  }
  return prompt;
}

// Keep the written form if a model starts another ruby before closing the
// previous one, or truncates its reading. Never infer the missing pronunciation.
export function normalizeTutorReply(text) {
  return String(text).replace(/\{([\p{Script=Han}々ぁ-んァ-ヶー]+)\|([ぁ-んァ-ヶー]*)(\}?)/gu,
    (token, base, reading, closed) => closed && reading ? token : base);
}
