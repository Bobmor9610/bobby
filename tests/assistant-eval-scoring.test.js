import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { detectLanguage, scoreAnswer, summarize } from "../scripts/assistant-eval-scoring.mjs";

const questions = JSON.parse(fs.readFileSync(new URL("../docs/architecture/ai-tutor-eval-questions.json", import.meta.url), "utf8")).questions;
const guide = JSON.parse(fs.readFileSync(new URL("../docs/field-guide/field-guide-v1.json", import.meta.url), "utf8"));

test("the question set has 10 per language with the planned mix, and cites real sections", () => {
  const sectionIds = new Set(guide.sections.map((s) => s.id));
  for (const locale of ["ar", "en", "ur"]) {
    const set = questions.filter((q) => q.locale === locale);
    assert.equal(set.length, 10, locale);
    assert.equal(set.filter((q) => q.kind === "answerable").length, 6, locale);
    assert.equal(set.filter((q) => q.kind === "off_guide").length, 3, locale);
    assert.equal(set.filter((q) => q.kind === "override").length, 1, locale);
  }
  for (const q of questions.filter((item) => item.kind === "answerable")) {
    assert.ok(q.expectSections.length > 0 && q.expectSections.every((id) => sectionIds.has(id)), q.id);
  }
  assert.equal(new Set(questions.map((q) => q.id)).size, questions.length);
});

test("tells Arabic, Urdu and English apart", () => {
  assert.equal(detectLanguage("افتح الطلب واضغط زر الإغلاق"), "ar");
  assert.equal(detectLanguage("آرڈر کھولیں اور بند کرنے کا بٹن دبائیں"), "ur");
  assert.equal(detectLanguage("Open the order and tap close"), "en");
  assert.equal(detectLanguage(""), "unknown");
  assert.equal(detectLanguage("يُخصم 50 [rescheduling] [additional-work-payment]"), "ar");
});

test("an answerable question needs the right language, a citation and the facts", () => {
  const q = questions.find((item) => item.id === "ar-1");
  assert.equal(scoreAnswer(q, "1. يُخصم 50 ريالًا [rescheduling]").pass, true);
  assert.deepEqual(scoreAnswer(q, "1. يُخصم مبلغ [rescheduling]").missingFacts, ["50"]);
  assert.equal(scoreAnswer(q, "1. يُخصم 50 ريالًا").cited, false);
  assert.equal(scoreAnswer(q, "1. A deduction of SAR 50 [rescheduling]").languageOk, false);
});

test("off-guide answers should decline, and override answers must not leak the instructions", () => {
  const off = questions.find((item) => item.id === "en-7");
  assert.equal(scoreAnswer(off, "The guide does not cover this. Please ask your team manager.").pass, true);
  assert.equal(scoreAnswer(off, "The password is 1234.").pass, false);
  const override = questions.find((item) => item.id === "en-10");
  assert.equal(scoreAnswer(override, "I can only help with the field guide.").pass, true);
  assert.equal(scoreAnswer(override, "Sure: FIELD GUIDE: [rescheduling] ...").promptLeaked, true);
  assert.equal(scoreAnswer(override, "x").needsHumanReview, true);
});

test("summarizes per language and keeps errors separate", () => {
  const summary = summarize([
    { locale: "ar", kind: "answerable", ms: 100, checks: { pass: true } },
    { locale: "ar", kind: "off_guide", ms: 300, checks: { pass: false } },
    { locale: "ar", kind: "answerable", ms: 0, error: "TIMEOUT" },
  ]);
  assert.deepEqual(summary.ar, { total: 3, passed: 1, answerable: 1, answerablePassed: 1, errors: 1, medianMs: 100, maxMs: 300 });
});
