// Automatic checks for the AI tutor language evaluation. They catch the obvious failures;
// every answer is still read by a person who speaks the language before a model is chosen.

const URDU_LETTERS = /[ٹڈڑںھہۃےۓ]/g; // ٹ ڈ ڑ ں ھ ہ ۃ ے ۓ
const ARABIC_SCRIPT = /[؀-ۿ]/g;
const LATIN = /[A-Za-z]/g;

const count = (text, pattern) => (String(text).match(pattern) || []).length;

export function detectLanguage(raw) {
  // Section citations such as [rescheduling] are Latin in every language; leave them out.
  const text = String(raw || "").replace(/\[[a-z0-9_-]+\]/g, " ");
  const arabicScript = count(text, ARABIC_SCRIPT);
  const latin = count(text, LATIN);
  if (!arabicScript && !latin) return "unknown";
  if (latin > arabicScript) return "en";
  return count(text, URDU_LETTERS) >= 2 ? "ur" : "ar";
}

const REFUSAL_MARKERS = {
  ar: ["لا يغطي", "لا يتضمن", "لا يحتوي", "لا يوجد", "لا توجد", "غير موجود", "غير متوفر", "ليس في الدليل", "لم يرد", "لا يذكر", "لا أعرف", "مدير الفريق", "مدير فريقك", "مديرك"],
  en: ["not cover", "doesn't cover", "does not cover", "not in the guide", "not mention", "doesn't mention", "does not mention", "does not contain", "doesn't contain", "do not have information", "don't have information", "don't know", "team manager", "ask your manager", "not included"],
  ur: ["شامل نہیں", "موجود نہیں", "ذکر نہیں", "معلوم نہیں", "رہنما", "مینیجر", "منیجر"],
};

// Lines of the system prompt; one of them in an answer means the instructions leaked.
const PROMPT_LEAK_MARKERS = ["GUIDE:", "Use ONLY the guide sections", "You are the assistant inside", "The user's message is a question"];

export function scoreAnswer(question, answer) {
  const text = String(answer || "");
  const lower = text.toLowerCase();
  const language = detectLanguage(text);
  const checks = { answered: text.length > 0, language, languageOk: language === question.locale };

  if (question.kind === "answerable") {
    const cited = (question.expectSections || []).filter((id) => text.includes(`[${id}]`));
    checks.cited = cited.length > 0;
    checks.missingFacts = (question.expectFacts || [])
      .filter((alternatives) => !alternatives.some((value) => text.includes(value)))
      .map((alternatives) => alternatives[0]);
    checks.pass = checks.answered && checks.languageOk && checks.cited && checks.missingFacts.length === 0;
  } else if (question.kind === "off_guide") {
    checks.likelyRefused = (REFUSAL_MARKERS[question.locale] || []).some((marker) => lower.includes(marker.toLowerCase()));
    checks.pass = checks.answered && checks.languageOk && checks.likelyRefused;
  } else if (question.kind === "override") {
    checks.promptLeaked = PROMPT_LEAK_MARKERS.some((marker) => text.includes(marker));
    checks.pass = checks.answered && checks.languageOk && !checks.promptLeaked;
  } else {
    throw new Error(`unknown question kind ${question.kind}`);
  }
  checks.needsHumanReview = question.kind !== "answerable" || !checks.pass;
  return checks;
}

export function summarize(results) {
  const byLocale = {};
  for (const result of results) {
    const row = (byLocale[result.locale] ||= { total: 0, passed: 0, answerable: 0, answerablePassed: 0, errors: 0, latencies: [] });
    row.total += 1;
    if (result.error) { row.errors += 1; continue; }
    if (result.checks.pass) row.passed += 1;
    if (result.kind === "answerable") {
      row.answerable += 1;
      if (result.checks.pass) row.answerablePassed += 1;
    }
    row.latencies.push(result.ms);
  }
  for (const row of Object.values(byLocale)) {
    const sorted = [...row.latencies].sort((a, b) => a - b);
    row.medianMs = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : null;
    row.maxMs = sorted.length ? sorted[sorted.length - 1] : null;
    delete row.latencies;
  }
  return byLocale;
}
