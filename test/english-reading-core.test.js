const assert = require("node:assert/strict");
const { selectionContext, findLocation, parseExpressions, appendExpression } = require("../plugin/english-reading-core");
const { countAnnotations } = require("../plugin/reading-core");

const paragraph = "We reviewed the baseline. The estimate is within the margin of error. Proceed only if it holds.";
const first = selectionContext(paragraph, paragraph.indexOf("margin"), 15, 2);
assert.deepEqual(first.request, {
  kind: "selection",
  text: "margin of error",
  sentence: "The estimate is within the margin of error.",
});
assert.equal(first.previous, "We reviewed the baseline.");
const multi = selectionContext(paragraph, 0, 68, 2);
assert.equal(multi.request.sentence, undefined);
assert.equal(multi.request.previousSentence, undefined);

const relocation = findLocation(["prefix", "Extra words. " + paragraph], first.location);
assert.equal(relocation.block, 1);
assert.equal(("Extra words. " + paragraph).slice(relocation.start, relocation.end), "margin of error");
assert.equal(findLocation([paragraph, paragraph], first.location), null);

const note = "# Reading note\n\n## 标注记录\n\n### ann_existing\n> Retain this.\n";
const savedExpression = { expression: "margin of error", meaning: "误差范围", thought: "核对阈值", location: first.location };
const withExpression = appendExpression(note, savedExpression);
assert.equal(countAnnotations(withExpression), 1);
assert.equal(appendExpression(withExpression, { ...savedExpression, meaning: "another reading" }), withExpression);
const later = selectionContext("The margin of error is an important qualification.", 4, 15, 5);
const both = appendExpression(withExpression, { ...savedExpression, location: later.location });
assert.deepEqual(parseExpressions(both).map(item => item.location.block).sort(), [2, 5]);
assert.equal(parseExpressions(both)[0].note, "核对阈值");
assert.equal(parseExpressions(both)[0].meaning, "误差范围");
const noteWithHeadingInQuote = note + "> 原文引用 ## 已保存的表达 只是举例\n\n```md\n## 已保存的表达\n```\n";
const savedDespiteQuote = appendExpression(noteWithHeadingInQuote, savedExpression);
assert.ok(savedDespiteQuote.startsWith(noteWithHeadingInQuote));
assert.equal(parseExpressions(savedDespiteQuote).length, 1);
console.log("english reading core tests passed");
