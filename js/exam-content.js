// Both the answer sheet and the server identify answers by this same triple.
export function validateExam(content, level, sitting) {
  const invalid = () => { throw new Error('Dữ liệu đề thi chưa đầy đủ. Vui lòng chọn đề khác.'); };
  if (!level || !sitting || content?.level !== level || content.sitting !== sitting
    || !Array.isArray(content.sections)) invalid();
  const seen = new Set();
  for (const section of content.sections) {
    if (!['vocab_grammar', 'reading', 'listening'].includes(section?.id) || !Array.isArray(section.parts)) invalid();
    for (const part of section.parts) {
      if (typeof part?.part !== 'string' || !part.part.trim() || part.part.includes(':') || !Array.isArray(part.questions)) invalid();
      for (const q of part.questions) {
        if (!Number.isSafeInteger(q?.number) || q.number < 1 || !Array.isArray(q.options)
          || !q.options.length || q.options.some(option => typeof option !== 'string')) invalid();
        const key = [section.id, part.part, q.number].join(':');
        if (seen.has(key)) throw new Error('Đề có số câu trùng trong cùng một phần. Vui lòng chọn đề khác để tránh chấm sai.');
        seen.add(key);
      }
    }
  }
  if (!seen.size) invalid();
}
