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
  let prompt = base + LEGACY_TUTOR_SUFFIX;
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

// ---------------------------------------------------------------------------
// v57 prompts, kept only for a server that has not been updated yet.
// Since v58 gemini-proxy builds every prompt itself from a mode and structured
// context (supabase/functions/_shared/tutor-modes.js) and ignores these. Until
// a client has seen the new server answer once (js/gemini.js aiProtocol), it
// sends them along, so the web app can be deployed before the functions. The
// server recognises exactly these strings from a v57 client by their SHA-256
// (supabase/functions/_shared/legacy-prompts.js; tests/tutor-modes.test.mjs
// keeps the two in step): do not reword them.
// ---------------------------------------------------------------------------

/** The v57 tutor persona suffix appended to TUTOR_SYSTEM_PROMPT by buildTutorSystemPrompt. */
export const LEGACY_TUTOR_SUFFIX = '\nGiữ nguyên chính tả và cách ghi từ trong đề. Chỉ thêm furigana cho từ mới, theo cả từ như {禁止|きんし}. Nếu không chắc cách đọc, chỉ viết từ gốc. Không xuất dấu ngoặc dang dở.';

export const LEGACY_MEMORY_SYSTEM = 'Bạn là trợ lý tổng hợp hồ sơ học viên. Chỉ trả về một đoạn ghi chú ngắn (dưới 500 ký tự), tiếng Việt, không chào hỏi, không lặp lại hội thoại — mô tả thói quen học, lỗi thường lặp lại, chủ đề quan tâm, và cách trò chuyện học viên có vẻ thích. Nếu có ghi chú cũ, hãy cập nhật/hợp nhất thay vì viết lại từ đầu.';

export const LEGACY_EXPLAIN_SYSTEM = 'Bạn là giáo viên tiếng Nhật N2. Trả lời ngắn gọn bằng tiếng Việt, không dùng HTML.';


const OPENING_SCHEMA = {
  type: 'OBJECT',
  properties: {
    correction: { type: 'STRING' },
    reply: { type: 'STRING' },
    replyFurigana: { type: 'STRING' },
    vi: { type: 'STRING' },
  },
  required: ['correction', 'reply', 'replyFurigana', 'vi'],
};

const TURN_SCHEMA = {
  type: 'OBJECT',
  properties: {
    heard: { type: 'STRING' },
    correction: { type: 'STRING' },
    reply: { type: 'STRING' },
    replyFurigana: { type: 'STRING' },
    vi: { type: 'STRING' },
  },
  required: ['heard', 'correction', 'reply', 'replyFurigana', 'vi'],
};

const REVIEW_SCHEMA = {
  type: 'OBJECT',
  properties: {
    overallVi: { type: 'STRING' },
    score: { type: 'NUMBER' },
    corrections: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          original: { type: 'STRING' },
          corrected: { type: 'STRING' },
          explainVi: { type: 'STRING' },
        },
      },
    },
    grammarPointsVi: { type: 'ARRAY', items: { type: 'STRING' } },
    vocabSuggestions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: { jp: { type: 'STRING' }, vi: { type: 'STRING' } },
      },
    },
    encouragementVi: { type: 'STRING' },
  },
  required: ['overallVi', 'score', 'corrections', 'grammarPointsVi', 'vocabSuggestions', 'encouragementVi'],
};

export const LEGACY_VOICE_REVIEW_SYSTEM = 'Bạn là giáo viên N2 khó tính nhưng thân thiện. Đánh giá đoạn hội thoại của người học.';

export const VOICE_SCHEMAS = Object.freeze({ opening: OPENING_SCHEMA, turn: TURN_SCHEMA, review: REVIEW_SCHEMA });

export function legacyVoiceSystem(topic, { spoken = false } = {}) {
  const workflow = [
    `Bạn là gia sư AI luyện nói tiếng Nhật — kiên nhẫn, nhiệt tình, luôn động viên — đang trò chuyện với người học N2 về chủ đề "${topic.jp}".`,
    'Làm đúng quy trình này ở mỗi lượt:',
    '1) Sửa & hướng dẫn: nếu câu vừa nói của người học bị vỡ câu, sai ngữ pháp hoặc không tự nhiên, đưa ngay phiên bản tự nhiên/đúng mà người Nhật thật sự dùng, rồi mời người học lặp lại.',
    '2) Tiếp tục hội thoại: sau đó hỏi ĐÚNG MỘT câu hỏi ngắn, đơn giản, liên quan chủ đề để duy trì hội thoại tự nhiên.',
    '3) Tổng hợp: khoảng mỗi 2–3 lượt trao đổi (tự ước lượng dựa trên lịch sử hội thoại), thay vì hỏi câu mới hãy gộp lại ý chính vừa trao đổi thành MỘT câu hoàn chỉnh, trau chuốt, và mời người học lặp lại câu đó để ghi nhớ ngữ cảnh/từ vựng.',
    'Câu tiếng Nhật ngắn, rõ, dễ nhại lại theo.',
  ];

  if (spoken) {
    workflow.push('Đây là hội thoại bằng âm thanh trực tiếp — nói tất cả nội dung trên thành lời tự nhiên (câu sửa + mời lặp lại, rồi câu hỏi hoặc câu tổng hợp), không cần theo format JSON. Không đọc bản dịch tiếng Việt thành tiếng.');
  } else {
    workflow.push('Trả về JSON {correction, reply, replyFurigana, vi} — correction = phiên bản sửa tự nhiên/đúng của câu người học vừa nói, chú furigana dạng {漢字|かんじ}, để trống "" nếu không cần sửa; reply = câu nói chính của bạn (câu hỏi tiếp theo, hoặc câu tổng hợp mời lặp lại); replyFurigana = đúng câu reply nhưng chú {漢字|かんじ} cho mỗi từ có kanji; vi = dịch tiếng Việt của reply.');
  }

  return workflow.join(' ');
}
