import { createHash } from 'node:crypto';
import { validateExam } from '../../js/exam-content.js';

// Fingerprint the whole sitting, never publish individual keys in this repository.
const audited = {
  "2010-07": "04b0b14a156f1524f961e9f95d4cf8f623bd94d7cc4f68d18d4f0d43aa552d5a",
  "2010-12": "92587a084cc43c34c08806c92ffd37b5b91a370cc29c2f3df25c84ae256d11bb",
  "2011-07": "41870d8100b1cd31c0f13edbc1da41db8c647cb98001c84ec46148123fe87551",
  "2011-12": "0b4e9637189096b2eb54e14433c3a4c5765d0b08ce49c06fbb80368211fbfc0f",
  "2012-07": "6c2b0a10f0bdb4eeedaa7700d123166afbdb50d4c667f364b7a0196590ea53f3",
  "2012-12": "0554e8b19aef16af676a666296e2103bcdbc082790d76e8ce2b3135e2faa887e",
  "2013-07": "082f703139e27dd714d6988eddd4459171bae74d48cf1396bee4ea62498e0e04",
  "2013-12": "1a61b47e245677c703a8d5200355c6df806b5944acccf6e3304e5768a3d18287",
  "2014-07": "cc0b0ba3608ab8bb627e5de78b90c25afbfb72480cc5ce3e7b9947c29fff8a52",
  "2014-12": "1c74255807b870ef199d2765cb899ed135d468d80ff8ca50821854ca2e960138",
  "2015-07": "cd569dbbd206f744f5b877915483bda50f0000c2bacc5d3795fb2d7525915c98",
  "2015-12": "74080d1608787a4c0ac6ca74ee9310112b2f6e78c22fc6d48553fac28f346177",
  "2016-07": "39622a8ac96ab094f2bd85a2e2558803421417dd639057a9d34d411db29ac76f",
  "2016-12": "bf043859ae9ad21ab8be81cddaec0a4d3611ce2e8b17e602bf8ec0448df6285b",
  "2017-07": "b1ef7bdfc87ef78d86d076facdb6a9444c2f3fe258353aec15afd748530f1936",
  "2017-12": "cdcd2be121d358c33905e0d1c58151367c060dbed2c998b60ad55ed99c34c9fc",
  "2018-07": "72ac4b8434b039f1ae137ce650f87143440a0171c7b67de7d8d296a525b57ba4",
  "2018-12": "eb3775b04ba69b07a16089a265183560af4fa73658eb042d97e864997608465f",
  "2019-07": "01dbcd7cce2957e42c28b1ff67b446cc019dbb8b08b688a538d8360e477459de",
  "2019-12": "2236ad8666c2470b6e7c6016c772e2a2bbb63d8e32f545a26c7ab1cb934b2496",
  "2020-12": "676a147758ab238de9036ce928f97f1aa9040fe1ff20ab91ef9f8ad41af427d4",
  "2021-07": "73840ddf5228abd11107ba68b97cc08c4552ef696f68b7a56b20fb07ccc9b2bc",
  "2021-12": "8565b0a330c9da1522246e539d0a85b3c5275f6a6d4c6a84de60868631a4aa29",
  "2022-07": "516d7467d7397af767691a2bb54d0effc6c9d32a2b36fa05093251cf0e970aae",
  "2022-12": "78d0a7d9c87ef52beccd376eef291cbf06860ea2832876075425d3d3ccd9b39d",
  "2023-07": "71b2c152edcf6dff53447aa581b978c753d63aa9cba2d451f972028054a12666",
  "2023-12": "af3d4610751dc6ccb4d39d23297c8a07ac8275ed4930887a3e7dd1150bb5be54",
  "2024-07": "0c8a53b6e1ec766a7974dd66d0322f29502f52f3b469134b1ee25d63f35e8d2c",
  "2024-12": "af338cf49ee50a241e177334178c27543f104102e0bf1e62cfb8ec7eaccfec69",
  "2025-07": "50b9ffbd932cc2a9e5d679e17cafebfc99cecef81d2099c0d692c8a8a75d39da",
  "2025-12": "0a900f6be60c46fc55741412da675206d60c00aa3f3c0957b83b66624bdba36a",
};

export function validateExamImport(exam) {
  validateExam(exam, exam?.level, exam?.sitting);
  const rows = exam.sections.flatMap(s => s.parts.flatMap(p =>
    p.questions.map(q => [s.id, p.part, q.number, q.answerIndex, q.options])));
  if (rows.some(([, , , key, options]) => !Number.isInteger(key) || key < 0 || key >= options.length)) {
    throw new Error('Unusable answer index. Reconcile the source options before importing.');
  }
  const expected = exam.level === 'N2' && audited[exam.sitting];
  if (expected && createHash('sha256').update(JSON.stringify(rows)).digest('hex') !== expected) {
    throw new Error('Stale or modified exam. Reconcile with docs/EXAM_SOURCE_AUDIT.md before importing.');
  }
}
