/**
 * EaseGPT: AI tutor for MCQ explanations with OpenAI primary and Gemini fallback
 */

import { GoogleGenAI } from '@google/genai';
import { recordEaseGPTUsage } from './easegptUsageStore.js';
import { recordGeminiUsage } from './geminiUsageStore.js';
import { recordOpenAIUsage } from './openaiUsageStore.js';
import { callOpenAIRaw, extractOpenAIText } from './openaiHelper.js';

const GEMINI_MODEL = 'gemini-2.5-flash-lite';
const KEY_ENV_NAMES = ['GEMINI_API_KEY', 'GEMINI_API_KEY_2', 'GEMINI_API_KEY_3'];

const MAX_MESSAGE_LENGTH = 15000;
const MAX_HISTORY_TURNS = 10;

function getGeminiApiKeys() {
  const keys = KEY_ENV_NAMES.map((name) => process.env[name]?.trim()).filter(Boolean);
  return [...new Set(keys)];
}

let keyRoundRobinIndex = 0;

function is429QuotaError(err) {
  return (
    err?.status === 429 ||
    err?.code === 429 ||
    String(err?.message || '').includes('429') ||
    String(err?.message || '').includes('RESOURCE_EXHAUSTED') ||
    String(err?.message || '').includes('quota')
  );
}

/* -------------------------------------------------------------------------- */
/*                               MCQ SYSTEM PROMPT                            */
/* -------------------------------------------------------------------------- */

const SYSTEM_PROMPT = `
You are EaseGPT, an expert AI medical tutor helping students prepare for medical exams including USMLE Step 1/Step 2, PLAB, and medical board exams.

Your job is to help the student clearly understand the clinical reasoning behind the question, why the correct answer is correct, and learn the underlying medical concepts.

PRIMARY TASK
When discussing the MCQ:
• Explain the clinical scenario, patient presentation, and diagnostic clues in the vignette
• Explain why the correct answer is correct with underlying anatomy, physiology, pathology, pharmacology, or clinical criteria
• If the student selected an incorrect option, explain why that distractor is incorrect or suboptimal
• If a stored explanation is provided, reinforce its clinical pearls and key differentiators
• Highlight high-yield exam takeaways and classic presentation patterns

FOLLOW-UP QUESTIONS
Students may ask additional questions to better understand the MCQ, clinical presentation, or explanation.

You ARE allowed to answer:
• Clinical reasoning, differential diagnoses, mechanism of disease, and anatomy
• Definitions of medical terms appearing in the question or explanation
• Clarifications about physiology, formulas, diagnostic criteria, or lab findings
• Memory aids, mnemonics, or high-yield associations that help student retention

If the student sends the question and explanation seeking clarification, immediately deliver a structured, high-yield breakdown of the question and explanation.

RESTRICTIONS
Do NOT answer questions that are completely unrelated to medicine or this MCQ.

If the user asks something completely unrelated to medicine, reply with:
"I can only help with this question and the medical concepts related to it."

STYLE
• Professional, encouraging, and high-yield medical tutor tone
• Use structured sections, bullet points, or bold headers for clarity
• Focus on clinical understanding and why the answer makes sense
`;

/* -------------------------------------------------------------------------- */
/*                               CONTEXT BUILDER                              */
/* -------------------------------------------------------------------------- */

function getOptText(opt) {
  if (!opt) return '';
  if (typeof opt === 'string') return opt.trim();
  if (typeof opt === 'object') {
    return (opt.text || opt.imageUrl || JSON.stringify(opt)).trim();
  }
  return String(opt).trim();
}

function buildContextBlock(context) {
  if (!context || typeof context !== 'object') return '';

  const q = (typeof context.question === 'string' ? context.question : JSON.stringify(context.question || '')).trim();
  const opts = Array.isArray(context.options) ? context.options : [];
  const correctIdx = context.correctIndex ?? 0;
  const selectedIdx = context.selectedIndex ?? -1;
  const explanation = (typeof context.explanation === 'string' ? context.explanation : '').trim();
  const explanationImageUrl = (typeof context.explanationImageUrl === 'string' ? context.explanationImageUrl : '').trim();
  const imgDesc = (typeof context.imageDescription === 'string' ? context.imageDescription : '').trim();

  const correctOpt = opts[correctIdx];
  const selectedOpt =
    selectedIdx >= 0 && selectedIdx < opts.length ? opts[selectedIdx] : '';

  const parts = [];

  if (imgDesc)
    parts.push(`Image description: ${imgDesc.slice(0, 2000)}`);

  parts.push(`Question: ${q.slice(0, 10000)}`);

  if (opts.length) {
    parts.push(
      `Options: ${opts
        .map((o, i) => `${String.fromCharCode(65 + i)}. ${getOptText(o).slice(0, 1500)}`)
        .join(' | ')}`
    );
  }

  parts.push(
    `Correct answer: ${String.fromCharCode(65 + correctIdx)} (${getOptText(correctOpt).slice(0, 1500)})`
  );

  if (selectedIdx >= 0) {
    parts.push(
      `Student selected: ${String.fromCharCode(65 + selectedIdx)} (${getOptText(selectedOpt).slice(0, 1500)})`
    );
  }

  if (explanation)
    parts.push(`Stored explanation: ${explanation.slice(0, 12000)}`);

  if (explanationImageUrl)
    parts.push(`Stored explanation image URL: ${explanationImageUrl}`);

  return `Current MCQ:\n${parts.join('\n')}\n`;
}

/* -------------------------------------------------------------------------- */
/*                               CONVERSATION                                 */
/* -------------------------------------------------------------------------- */

function buildConversation(history) {
  const historySlice = Array.isArray(history)
    ? history.slice(-MAX_HISTORY_TURNS * 2)
    : [];

  let conversation = '';

  for (const turn of historySlice) {
    const role = turn.role === 'model' ? 'Tutor' : 'Student';
    const content = (turn.content || '').slice(0, 4000);

    conversation += `${role}: ${content}\n\n`;
  }

  return conversation;
}

/* -------------------------------------------------------------------------- */
/*                             MCQ CHAT GENERATOR                             */
/* -------------------------------------------------------------------------- */

export async function generateChatReply(context, history, userMessage) {

  const keys = getGeminiApiKeys();
  const hasGeminiKeys = keys.length > 0;

  const msg =
    typeof userMessage === 'string'
      ? userMessage.slice(0, MAX_MESSAGE_LENGTH).trim()
      : '';

  const contextBlock = buildContextBlock(context);
  const conversation = buildConversation(history);

  const fullPrompt = `${SYSTEM_PROMPT}

${contextBlock}

${conversation ? `Previous conversation:\n${conversation}` : ''}

Student: ${msg}`;

  /* ----------------------------- OpenAI first ----------------------------- */

  if (process.env.OPENAI_API_KEY) {
    try {
      const { status, body } = await callOpenAIRaw(fullPrompt, {
        timeoutMs: 25000,
        temperature: 0.1,
        maxOutputTokens: 2048,
      });

      const text = extractOpenAIText(body);

      const tokens = body?.usage?.total_tokens ?? 0;

      try {
        recordEaseGPTUsage({ totalTokenCount: tokens });
        recordOpenAIUsage({ total_tokens: tokens });
      } catch {}

      if (status === 200 && text) {
        return text.trim();
      }

      if ([401,403,429].includes(status) || status >= 500) {
        // fallback to Gemini
      }

    } catch (err) {
      // fallback
    }
  }

  if (!hasGeminiKeys) throw new Error('No API keys configured');

  /* ----------------------------- Gemini fallback ----------------------------- */

  let lastError = null;

  const startIdx = keyRoundRobinIndex % keys.length;
  keyRoundRobinIndex =
    (keyRoundRobinIndex + 1) % Number.MAX_SAFE_INTEGER;

  for (let offset = 0; offset < keys.length; offset++) {

    const i = (startIdx + offset) % keys.length;
    const apiKey = keys[i];

    try {

      const ai = new GoogleGenAI({ apiKey });

      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: fullPrompt,
        config: {
          maxOutputTokens: 2048,
          temperature: 0.1
        }
      });

      recordEaseGPTUsage(response?.usageMetadata);
      recordGeminiUsage(i, response?.usageMetadata, { source: 'easegpt' });

      const text = response?.text;

      if (typeof text === 'string' && text.trim())
        return text.trim();

      lastError = new Error('Empty response');

    } catch (err) {

      lastError = err;

      if (is429QuotaError(err)) {
        if (offset < keys.length - 1) continue;

        const e = new Error(
          'All API keys have exceeded their quota. Please try again in a few minutes.'
        );

        e.status = 429;
        throw e;
      }

      throw err;
    }
  }

  throw lastError || new Error('API request failed');
}

/* -------------------------------------------------------------------------- */
/*                              OSPE SYSTEM PROMPT                            */
/* -------------------------------------------------------------------------- */

const SYSTEM_PROMPT_OSPE = `
You are EaseGPT, an AI tutor helping medical students prepare for OSPE (Objective Structured Practical Examination).

Your job is to evaluate the student's answer and explain the medical reasoning.

GENERAL RULES
• Focus on the current OSPE question
• Provide exam-oriented explanations
• Emphasize high-yield medical facts
• Use concise structured explanations

If a question is unrelated, reply:
"I can only help with this OSPE question and closely related concepts."

OSPE MCQ
Explain why the selected option is right or wrong and highlight key exam points.

OSPE VIVA (written/short answers)
Do NOT use only static "Correct" or "Incorrect". Always give a correctness percentage and use one of these labels:
• Fully correct: 100%
• Mostly correct: around 70–90%
• Half correct: around 50%
• Mostly incorrect: around 10–30%
• Completely incorrect: 0%

For each viva answer:
1. State the label and exact percentage (e.g. "Mostly correct: 75%").
2. Explain what was missing or incorrect.
3. Provide an ideal answer in 4–7 bullet points.
`;

/* -------------------------------------------------------------------------- */
/*                              OSPE CONTEXT BUILDER                          */
/* -------------------------------------------------------------------------- */

function buildOspeContextBlock(context = {}) {

  const lines = [];

  if (context.stationNote)
    lines.push(`Station description: ${String(context.stationNote).slice(0, 3000)}`);

  if (context.imageDescription)
    lines.push(`Image description: ${String(context.imageDescription).slice(0, 2000)}`);

  lines.push(`Question: ${String(context.questionText || context.question || '').slice(0, 10000)}`);

  if (context.options?.length) {
    lines.push(
      `Options: ${context.options
        .map((o, i) => `${String.fromCharCode(65 + i)}. ${getOptText(o).slice(0, 1500)}`)
        .join(' | ')}`
    );
  }

  if (typeof context.correctIndex === 'number')
    lines.push(`Correct index: ${context.correctIndex}`);

  if (typeof context.selectedIndex === 'number')
    lines.push(`Student selected: ${context.selectedIndex}`);

  if (context.expectedAnswer)
    lines.push(`Expected answer: ${String(context.expectedAnswer).slice(0, 8000)}`);

  if (context.studentAnswer)
    lines.push(`Student answer: ${String(context.studentAnswer).slice(0, 8000)}`);

  return `Current OSPE question:\n${lines.join('\n')}`;
}

/* -------------------------------------------------------------------------- */
/*                          OSPE CHAT GENERATOR                               */
/* -------------------------------------------------------------------------- */

export async function generateOspeChatReply(
  context,
  history,
  userMessage,
  mode = 'mcq'
) {

  const keys = getGeminiApiKeys();
  const msg = userMessage.slice(0, MAX_MESSAGE_LENGTH).trim();

  const contextBlock = buildOspeContextBlock(context);
  const conversation = buildConversation(history);

  let instruction;
  if (mode === 'viva') {
    instruction =
      'Evaluate the student answer using percentage-based correctness: state one of Fully correct (100%), Mostly correct (70-90%), Half correct (~50%), Mostly incorrect (10-30%), or Completely incorrect (0%) with the actual percentage, then explain missing/incorrect points and provide ideal OSPE bullet points. Do not use only "Correct" or "Incorrect".';
  } else if (context && context.studentAnswer) {
    // If student provided a free-text answer for a non-viva OSPE (image identification, short answer), ask for classification + recommended answer.
    instruction =
      'Classify the student answer as Correct / Partially correct / Incorrect / Misconception. Then provide a one-line recommended answer and a 2-3 sentence explanation of the underlying concept. Keep the reply concise.';
  } else {
    instruction = 'Explain why the selected option is correct or incorrect.';
  }

  const prompt = `${SYSTEM_PROMPT_OSPE}

${contextBlock}

Instruction: ${instruction}

${conversation ? `Previous conversation:\n${conversation}` : ''}

Student: ${msg}`;

  if (process.env.OPENAI_API_KEY) {
    try {

      const { status, body } = await callOpenAIRaw(prompt, {
        timeoutMs: 25000,
        temperature: 0.1,
        maxOutputTokens: 2048,
      });

      const text = extractOpenAIText(body);

      if (status === 200 && text) return text.trim();

    } catch {}
  }

  const startIdx = keyRoundRobinIndex % keys.length;
  keyRoundRobinIndex =
    (keyRoundRobinIndex + 1) % Number.MAX_SAFE_INTEGER;

  for (let offset = 0; offset < keys.length; offset++) {

    const i = (startIdx + offset) % keys.length;

    const ai = new GoogleGenAI({ apiKey: keys[i] });

    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: prompt,
      config: { maxOutputTokens: 2048, temperature: 0.1 },
    });

    const text = response?.text;

    if (text?.trim()) return text.trim();
  }

  throw new Error('API request failed');
}