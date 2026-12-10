import { createHash } from 'node:crypto';
import { normalizeMcqOption } from './mcqUtils.js';

const normalizeText = (value) => String(value ?? '')
  .normalize('NFKC')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>')
  .replace(/&quot;/gi, '"')
  .replace(/&#39;|&apos;/gi, "'")
  .toLowerCase()
  .replace(/\s+/g, ' ')
  .replace(/\s+([,.;:!?])/g, '$1')
  .trim();

const normalizeImageUrl = (value) => String(value ?? '')
  .trim()
  .replace(/\s+/g, '')
  .replace(/^(https?:\/\/)([^/]+)/i, (_match, scheme, host) => `${scheme.toLowerCase()}${host.toLowerCase()}`);

const stableValue = (value) => {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value instanceof Date) return value.toISOString();
  if (value?._bsontype === 'ObjectId') return String(value);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map((key) => [key, stableValue(value[key])])
    );
  }
  if (typeof value === 'string') return normalizeText(value);
  return value ?? null;
};

export function getMcqFingerprint(mcq) {
  const options = (Array.isArray(mcq?.options) ? mcq.options : []).map((option) => {
    const normalized = normalizeMcqOption(option);
    return {
      text: normalizeText(normalized.text),
      imageUrl: normalizeImageUrl(normalized.imageUrl),
    };
  });
  const content = {
    question: normalizeText(mcq?.question),
    caseVignette: normalizeText(mcq?.caseVignette),
    options,
    table: stableValue(mcq?.table ?? mcq?.tableData),
    imageDescription: normalizeText(mcq?.imageDescription),
    imageUrl: normalizeImageUrl(mcq?.imageUrl),
  };
  if (!content.question && !content.caseVignette && !content.table &&
      !content.imageDescription && !content.imageUrl) {
    content.nonDeduplicableSource = `${mcq?.modelName || 'Mcq'}:${mcq?._id || ''}`;
  }
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

export function getMcqSourceContext(mcq, modelName) {
  return {
    topic: mcq?.topic || null,
    subject: modelName === 'ProffMcq' ? null : mcq?.subject || null,
    proffYear: modelName === 'ProffMcq' ? mcq?.proffYear || null : null,
    proffPaper: modelName === 'ProffMcq' ? mcq?.proffPaper || null : null,
    proffSubject: modelName === 'ProffMcq' ? mcq?.proffSubject || null : null,
    university: modelName === 'ProffMcq' ? mcq?.university || null : null,
  };
}

export function parseAndValidateMcqAssessment(rawText, mcq) {
  const match = String(rawText || '').match(/\{[\s\S]*\}/);
  if (!match) throw new Error('AI response did not contain a JSON object');
  const parsed = JSON.parse(match[0]);
  const options = (Array.isArray(mcq?.options) ? mcq.options : []).map((option) => normalizeMcqOption(option).text);
  const confidence = parsed.confidence;
  const correctIndex = parsed.correctIndex;
  const reasoning = typeof parsed.reasoning === 'string' ? parsed.reasoning.trim() : '';
  const requestedCategory = String(parsed.category || '').toLowerCase();
  if (!Array.isArray(parsed.improvements) ||
      parsed.improvements.some((item) => typeof item !== 'string' || !item.trim())) {
    throw new Error('AI response improvements must be an array of non-empty strings');
  }
  const improvements = parsed.improvements.map((item) => item.trim()).slice(0, 10);
  const originalIndex = mcq?.correctIndex !== null && mcq?.correctIndex !== undefined && mcq?.correctIndex !== ''
    ? Number(mcq.correctIndex)
    : Number.NaN;

  if (parsed.confidence === null || parsed.confidence === undefined ||
      !Number.isFinite(confidence) || confidence < 0 || confidence > 100) {
    throw new Error('AI confidence must be a number from 0 to 100');
  }
  if (typeof confidence !== 'number') throw new Error('AI confidence must be a number from 0 to 100');
  if (!reasoning) throw new Error('AI response is missing its reasoning');
  if (!['correct', 'incorrect', 'needs_improvement'].includes(requestedCategory)) {
    throw new Error('AI response contains an invalid category');
  }
  if (requestedCategory !== 'needs_improvement' &&
      (typeof correctIndex !== 'number' || !Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length)) {
    throw new Error('AI response contains an invalid correct option index');
  }
  if (requestedCategory === 'needs_improvement' && correctIndex !== null &&
      (typeof correctIndex !== 'number' || !Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length)) {
    throw new Error('AI response contains an invalid suggested option index');
  }

  const category = requestedCategory === 'needs_improvement'
    ? 'needs_improvement'
    : correctIndex === originalIndex
      ? 'correct'
      : 'incorrect';

  return {
    category,
    confidence,
    reasoning,
    suggestedCorrectIndex: correctIndex,
    suggestedAnswer: Number.isInteger(correctIndex) ? options[correctIndex] : '',
    improvements,
  };
}

export function compareMcqSources(left, right) {
  const leftDate = left.createdAt ? new Date(left.createdAt).getTime() : Number.NEGATIVE_INFINITY;
  const rightDate = right.createdAt ? new Date(right.createdAt).getTime() : Number.NEGATIVE_INFINITY;
  if (leftDate !== rightDate) return leftDate - rightDate;
  const idCompare = String(left._id).localeCompare(String(right._id));
  if (idCompare !== 0) return idCompare;
  return String(left.modelName).localeCompare(String(right.modelName));
}
