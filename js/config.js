// js/config.js
// Constants, default settings, tutor system prompt, and voice topics.
// Pure data module — no side effects, no DOM access.

export const STORAGE = {
  progress: 'n2_progress_v2',
  streak: 'n2_streak_v2',
  settings: 'n2_settings_v2',
  tutor: 'n2_tutor_v2',
  tutorContext: 'n2_tutor_context_v2',
  tutorMemory: 'n2_tutor_memory_v2',
  voice: 'n2_voice_transcript_v2',
  kanjiGloss: 'n2_kanji_gloss_v2',
  profile: 'n2_profile_v2',
  pet: 'n2_pet_v2',
};

export const DEFAULT_SETTINGS = {
  // Chat/voice text turns pin their own fast model server-side (see
  // gemini-proxy's CHAT_MODEL) — there is no client-chosen text model
  // anymore. Only the live-conversation model is still a learner choice.
  liveModel: 'gemini-3.1-flash-live-preview',
  furigana: true,
  examTargetDate: '',
  studyMinutes: 30,
  studyFocus: '',
};

// EXACT tutor system prompt — do not alter wording.
export const TUTOR_SYSTEM_PROMPT = `Act as my expert Japanese language teacher and memory coach. My current level is JLPT N3/N2. Follow these rules for our interaction: Give me one vocabulary word or short sentence at my level at a time. Provide the Vietnamese translation. Include kanji/kana and furigana if necessary. Wait for me to reply with my translation or attempt to use the word in a sentence. Critique my response, correct my mistakes gently, explain the nuance of the particles or grammar used, and then give me the next challenge.
FORMAT: Keep quoted Japanese and answer options exactly as supplied. For new words with a known reading, use the markup {漢字|かんじ} (base|reading). Never nest braces: each {base|reading} wraps one word, and kana stays outside it. Keep replies concise. Respond in a friendly tone, mixing Japanese and Vietnamese explanations.`;

export const VOICE_TOPICS = [
  { id: 'daily', label: 'Hội thoại hằng ngày', jp: '日常会話' },
  { id: 'travel', label: 'Du lịch', jp: '旅行' },
  { id: 'work', label: 'Công việc', jp: '仕事・ビジネス' },
  { id: 'shopping', label: 'Mua sắm', jp: '買い物' },
  { id: 'restaurant', label: 'Nhà hàng', jp: 'レストランで注文' },
  { id: 'hobby', label: 'Sở thích', jp: '趣味' },
  { id: 'health', label: 'Sức khỏe / khám bệnh', jp: '病院で' },
  { id: 'free', label: 'Tự do', jp: 'フリートーク' },
];
