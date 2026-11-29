#!/usr/bin/env node
// AI tutor language evaluation (docs/architecture/ai-tutor-assistant-plan-2026-11-29.md, phase 1).
//
// Sends the 30 questions in docs/architecture/ai-tutor-eval-questions.json through the SAME
// code the API uses (section selection, instructions, question cleaning, provider adapter),
// scores each answer, and writes a Markdown report for human review.
//
// Credentials come from the environment and are never printed or written:
//   Workers AI: CF_AI_TOKEN (Custom token with only "Account > Workers AI", short expiry)
//   Gemini:     GEMINI_API_KEY
// Run it like this so the value is never typed on the command line:
//   read -rsp "Token: " CF_AI_TOKEN; echo; export CF_AI_TOKEN
//   node scripts/assistant-language-eval.mjs --provider workers_ai
//   unset CF_AI_TOKEN
//
// Options: --provider workers_ai|gemini  --model <name>  --guide <file>  --role <role>  --out <file>
//          --only <id prefix, e.g. ur->  --delay-ms <n>  --dry-run (fake model, no network)
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { createAiProvider } from "../edge-api/src/services/aiProvider.js";
import { ASSISTANT_LIMITS, buildGuideContext, buildSystemPrompt, sanitizeQuestion } from "../edge-api/src/services/assistantService.js";
import { ASSISTANT_ROLES, pageGuideSections } from "../edge-api/src/services/assistantContent.js";
import { scoreAnswer, summarize } from "./assistant-eval-scoring.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ACCOUNT_ID = process.env.CF_ACCOUNT_ID || "507f6fe5b3957bfe68fcc7f91534c3c3";
const DEFAULT_MODELS = { workers_ai: "@cf/google/gemma-4-26b-a4b-it", gemini: "" };

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--") ? process.argv[index + 1] : fallback;
}
const flag = (name) => process.argv.includes(`--${name}`);

// The API reaches Workers AI through the AI binding; here the same adapter talks to the REST API.
function workersAiRestEnv(token) {
  return {
    AI: {
      async run(model, input) {
        const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT_ID}/ai/run/${model}`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify(input),
        });
        const body = await response.json().catch(() => null);
        if (!response.ok || !body?.success) {
          const code = body?.errors?.[0]?.code ?? "";
          throw new Error(`HTTP ${response.status} error code: ${code}`);
        }
        return body.result;
      },
    },
  };
}

function dryRunEnv() {
  return {
    AI: {
      async run(_model, input) {
        const system = input.messages[0].content;
        const id = system.match(/^\[([a-z0-9_-]+)\]/m)?.[1] || "none";
        return { choices: [{ message: { content: `1. dry run answer [${id}]` } }] };
      },
    },
  };
}

function escapeCell(text) {
  return String(text ?? "").replace(/\|/g, "\\|").replace(/\n+/g, "<br>");
}

function report({ provider, model, guideFile, role, results, startedAt }) {
  const summary = summarize(results);
  const lines = [
    `# تقييم لغات المعلّم الذكي — ${provider} / ${model}`,
    "",
    `- التاريخ: ${startedAt.toISOString()}`,
    `- الدور: ${role}؛ المحتوى: أدلة صفحات الدور${role === "technician" ? ` + \`${path.relative(root, guideFile)}\`` : ""}`,
    `- الأسئلة: \`docs/architecture/ai-tutor-eval-questions.json\` (${results.length})`,
    "- الفحص الآلي يلتقط الأخطاء الظاهرة فقط؛ كل إجابة تحتاج مراجعة من متحدث باللغة قبل اعتماد النموذج.",
    "",
    "## الملخص",
    "",
    "| اللغة | الأسئلة | نجح آليًا | أسئلة الدليل الناجحة | أخطاء | الوسيط (ms) | الأقصى (ms) |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...Object.entries(summary).map(([locale, row]) =>
      `| ${locale} | ${row.total} | ${row.passed} | ${row.answerablePassed}/${row.answerable} | ${row.errors} | ${row.medianMs ?? "-"} | ${row.maxMs ?? "-"} |`),
    "",
    "## الإجابات",
    "",
    "| # | النوع | السؤال | الإجابة | الفحص | مراجعة بشرية |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const r of results) {
    const check = r.error ? `خطأ: ${r.error}` : [
      r.checks.pass ? "ناجح" : "لم ينجح",
      `اللغة: ${r.checks.language}`,
      r.checks.cited === undefined ? "" : `استشهاد: ${r.checks.cited ? "نعم" : "لا"}`,
      r.checks.missingFacts?.length ? `حقائق ناقصة: ${r.checks.missingFacts.join("، ")}` : "",
      r.checks.likelyRefused === undefined ? "" : `رفض متوقع: ${r.checks.likelyRefused ? "نعم" : "لا"}`,
      r.checks.promptLeaked === undefined ? "" : `تسرب التعليمات: ${r.checks.promptLeaked ? "نعم" : "لا"}`,
      `${r.ms}ms`,
    ].filter(Boolean).join("، ");
    lines.push(`| ${r.id} | ${r.kind} | ${escapeCell(r.question)} | ${escapeCell(r.answer)} | ${escapeCell(check)} | ${r.error || r.checks.needsHumanReview ? "مطلوبة" : ""} |`);
  }
  return `${lines.join("\n")}\n`;
}

async function main() {
  const dryRun = flag("dry-run");
  const provider = option("provider", "workers_ai");
  const model = option("model", DEFAULT_MODELS[provider]);
  if (!model) throw new Error("Choose a fixed model with --model (no *-latest alias).");
  const guideFile = path.resolve(root, option("guide", "docs/field-guide/field-guide-v1.json"));
  const delayMs = Number(option("delay-ms", dryRun ? "0" : "4000"));
  const only = option("only", "");
  const stamp = new Date().toISOString().slice(0, 10);
  const out = path.resolve(root, option("out", `docs/architecture/ai-tutor-language-eval-${stamp}-${provider}${dryRun ? "-dry-run" : ""}.md`));

  let env;
  if (dryRun) env = dryRunEnv();
  else if (provider === "workers_ai") {
    if (!process.env.CF_AI_TOKEN) throw new Error("Set CF_AI_TOKEN in the environment (see the header of this file).");
    env = workersAiRestEnv(process.env.CF_AI_TOKEN);
  } else if (provider === "gemini") {
    if (!process.env.GEMINI_API_KEY) throw new Error("Set GEMINI_API_KEY in the environment.");
    env = { GEMINI_API_KEY: process.env.GEMINI_API_KEY };
  } else throw new Error("--provider must be workers_ai or gemini");

  const role = option("role", "technician");
  if (!ASSISTANT_ROLES.includes(role)) throw new Error(`--role must be one of ${ASSISTANT_ROLES.join(", ")}`);
  // Same content as the API: the role's page guides, plus the field guide for technicians.
  const fieldGuide = JSON.parse(fs.readFileSync(guideFile, "utf8"));
  const guide = { sections: [...pageGuideSections(role), ...(role === "technician" ? fieldGuide.sections : [])] };
  const { questions } = JSON.parse(fs.readFileSync(path.join(root, "docs/architecture/ai-tutor-eval-questions.json"), "utf8"));
  const selected = questions.filter((q) => q.id.startsWith(only));
  const adapter = createAiProvider({ env, provider: dryRun ? "workers_ai" : provider, model });
  const startedAt = new Date();
  const results = [];

  for (const [index, q] of selected.entries()) {
    if (index && delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    const question = sanitizeQuestion(q.question);
    // Same preference as the Worker: the technician field guide before page guides.
    const { context } = buildGuideContext(guide, q.locale, question, undefined, [], role === "technician" ? fieldGuide.sections.map((s) => s.id) : []);
    const started = Date.now();
    try {
      const { text } = await adapter.generate({
        system: buildSystemPrompt(q.locale, context),
        question,
        maxTokens: ASSISTANT_LIMITS.maxTokens,
        timeoutMs: 30_000,
      });
      const checks = scoreAnswer(q, text);
      results.push({ ...q, answer: text, ms: Date.now() - started, checks });
      console.log(`${q.id.padEnd(6)} ${checks.pass ? "pass" : "FAIL"} ${Date.now() - started}ms`);
    } catch (error) {
      results.push({ ...q, answer: "", ms: Date.now() - started, error: String(error?.reason || error?.message || error).slice(0, 120) });
      console.log(`${q.id.padEnd(6)} ERROR ${String(error?.reason || error?.message).slice(0, 80)}`);
    }
  }

  fs.writeFileSync(out, report({ provider, model, guideFile, role, results, startedAt }));
  console.log(JSON.stringify({ report: path.relative(root, out), summary: summarize(results) }));
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: String(error?.message || error) }));
  process.exit(1);
});
