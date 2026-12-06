const { createHash } = require("crypto");

const EXPRESSIONS_HEADING = "已保存的表达";
const SENTENCES = new Intl.Segmenter("en", { granularity: "sentence" });

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function selectionContext(paragraph, start, length, block, previousBlock = "") {
  const selected = paragraph.slice(start, start + length);
  const text = selected.trim();
  const from = start + selected.length - selected.trimStart().length;
  const to = from + text.length;
  const sentences = [...SENTENCES.segment(paragraph)];
  const first = sentences.findIndex(sentence => from < sentence.index + sentence.segment.length);
  const enclosing = sentences[first];
  const preceding = first > 0 ? sentences[first - 1] : [...SENTENCES.segment(previousBlock)].at(-1);
  const sentence = enclosing?.segment.trim() || text;
  const sentenceStart = enclosing ? enclosing.index + enclosing.segment.length - enclosing.segment.trimStart().length : from;
  const singleSentence = to <= sentenceStart + sentence.length && from >= sentenceStart;
  const quote = singleSentence ? sentence : text;
  const quoteStart = singleSentence ? sentenceStart : from;
  const request = { kind: "selection", text };
  if (singleSentence && sentence !== text) request.sentence = sentence;
  return {
    request,
    location: Number.isInteger(block) ? { block, quote, quoteStart, start: from - quoteStart, length: text.length } : null,
    previous: preceding?.segment.trim() || "",
  };
}

function findLocation(paragraphs, location) {
  const { block, quote, quoteStart, start, length } = location || {};
  if (!quote || !Number.isInteger(start) || !Number.isInteger(length) || start < 0 || length < 1 || start + length > quote.length) return null;
  if (paragraphs[block]?.slice(quoteStart, quoteStart + quote.length) === quote) {
    return { block, start: quoteStart + start, end: quoteStart + start + length };
  }
  const matches = [];
  for (const [index, paragraph] of paragraphs.entries()) {
    const offset = paragraph.indexOf(quote);
    if (offset < 0) continue;
    if (paragraph.indexOf(quote, offset + 1) >= 0) return null;
    matches.push({ block: index, start: offset + start, end: offset + start + length });
  }
  return matches.length === 1 ? matches[0] : null;
}

function expressionSection(markdown) {
  let fence = "";
  let bodyStart = -1;
  for (const line of markdown.matchAll(/^[^\r\n]*(?:\r?\n|$)/gm)) {
    const content = line[0].trimEnd();
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)/.exec(content);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = "";
      continue;
    }
    if (marker) {
      fence = marker[1];
      continue;
    }
    if (!content.startsWith("## ")) continue;
    if (bodyStart >= 0) return { bodyStart, end: line.index };
    if (content === `## ${EXPRESSIONS_HEADING}`) bodyStart = line.index + line[0].length;
  }
  return bodyStart >= 0 ? { bodyStart, end: markdown.length } : null;
}

function parseExpressions(markdown) {
  const bounds = expressionSection(markdown);
  const section = bounds && markdown.slice(bounds.bodyStart, bounds.end);
  if (!section) return [];
  const expressions = [];
  const seen = new Set();
  for (const line of section.split(/\r?\n/)) {
    if (!line.startsWith("<!-- rc-expression:") || !line.endsWith(" -->")) continue;
    try {
      const entry = JSON.parse(line.slice("<!-- rc-expression:".length, -" -->".length));
      if (!/^expr_[a-f0-9]{20}$/.test(entry.id) || seen.has(entry.id)) continue;
      if (typeof entry.expression !== "string" || typeof entry.meaning !== "string" || typeof entry.location?.quote !== "string") continue;
      seen.add(entry.id);
      expressions.push({ ...entry, type: "expression", quote: entry.location.quote, note: entry.thought || "" });
    } catch { /* Ignore unreadable entries while showing the remaining record. */ }
  }
  return expressions;
}

function appendExpression(markdown, entry) {
  const { expression, location } = entry;
  const id = "expr_" + sha256(JSON.stringify([expression.toLowerCase(), location.block, location.quote,
    location.quoteStart, location.start])).slice(0, 20);
  if (parseExpressions(markdown).some(saved => saved.id === id)) return markdown;
  const data = JSON.stringify({ id, ...entry }).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
  const oneLine = value => value.replace(/[\r\n]+/g, " ").replace(/[\\<>`\[\]*_|!]/g, "\\$&");
  const block = [
    `### ${id}`,
    `- 表达：${oneLine(entry.expression)}`,
    `- 释义：${oneLine(entry.meaning)}`,
    `> ${oneLine(location.quote)}`,
    ...(entry.thought ? [`- 我的想法：${oneLine(entry.thought)}`] : []),
    `<!-- rc-expression:${data} -->`,
    "",
  ].join("\n");
  const section = expressionSection(markdown);
  if (!section) return `${markdown.trimEnd()}\n\n## ${EXPRESSIONS_HEADING}\n\n${block}`;
  const following = markdown.slice(section.end);
  return `${markdown.slice(0, section.end).trimEnd()}\n\n${block}${following ? "\n" + following : ""}`;
}

module.exports = { sha256, selectionContext, findLocation, parseExpressions, appendExpression };
