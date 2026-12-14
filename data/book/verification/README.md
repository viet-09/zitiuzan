# Source verification evidence

Every answer key in `data/book/*.json` marked `answerSource: "book-key"` was read off the
printed answer key in the Somatome N2 PDFs (`N2_somatome/`, not in the repo: the scans are
the learner's own copies). These files are the evidence; `scripts/apply-source-verification.mjs`
applies them to the original data and regenerates `js/review-migrations.js`.

| File | Book | Scope |
|---|---|---|
| `kanji.json` | 49. Somatome N2 Kanji | all practice keys, text fixes |
| `vocabulary.json` | 50. Somatome N2 Goi | all practice keys, text fixes |
| `grammar.json` | 51. Somatome N2 Bunpo | 練習Ⅰ/Ⅱ keys, text fixes |
| `listening-ch1-2.json`, `listening-ch3-5.json` | 53. Somatome N2 Chokai | question keys, missing questions, scripts |
| `reading-w1-2.json`, `reading-w3-4.json`, `reading-w5-6.json` | 52. Somatome N2 Dokkai | rebuilt questions and keys per day |
| `maintainer.json` | all | hand-checked overrides, each with its page (see below) |

## Entry shape

Each lesson lists `questions[]` keyed by `index`, the question's position in the original
data. Every entry names `pdfPage`, the 0-based page index of the key in the PDF (for Bunpo the
printed page number is the same), and the printed answer:

- `bookAnswer` / `answerIndex`: the printed choice and its option index;
- `blanks` or `replaceWith`: one printed question with several blanks, split into one
  question per blank (`splitOf` on the added questions);
- `type: "order"` with `bookAnswer: "4→1→2→3"`: a 並べ替え item, graded on the whole order;
- `type: "multi"` with `answerIndices`: the key prints both choices as correct ("ab");
- `type: "written"` with `bookAnswer`: a written answer, shown on request, never auto-graded;
- `answerIndex: null` with a `note`: no printed key (the grammar 7日目 実戦 tests say
  答えは別冊, and that booklet is not in the scans). These stay `answerSource: "unverified"`.

`textCorrections` fix a prompt or option that the original extraction misread, with the page.

## Maintainer overrides

`maintainer.json` holds entries a person checked against the scan when an agent's reading was
incomplete or contradicted the page: the ordering items, the ○/× items with their printed
corrections (`explanation`), the both-correct items, multi-blank splits and the few cases where
the key's number contradicts its own printed explanation. A maintainer entry wins over an agent
entry for the same question.

## Rules

- Never add a key that is not printed in the book. A question without one stays
  `unverified` and the app shows its stored answer only as a reference.
- Changing evidence means re-running the script and the tests:
  `node scripts/apply-source-verification.mjs && npm run check`.
  `tests/source-verification.test.mjs` fails if any book key stops matching its evidence.
- A changed key changes learners' review records: the script regenerates the migration
  table, which re-points, resets or retires records graded against the old question.
