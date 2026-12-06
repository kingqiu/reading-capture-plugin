const assert = require("node:assert/strict");
const { isEnglishMarkdown, selectEnglishVersion } = require("../plugin/english-language");

const english = "An engineer can use this evaluation to check that the change still behaves as it did before.";
const chinese = "工程师可以在改动后运行这套评估，确认系统在实际使用中的表现仍然符合预期。";
const mixed = [
  "---",
  "language: en",
  "description: An engineer can read this metadata in the file.",
  "---",
  "# An English Title With Proper Nouns",
  "",
  chinese,
  "",
  "> " + english,
  "",
  "```js",
  english,
  "```",
  "",
  "原文：[Source](https://example.invalid/an-entire-english-sentence-as-a-link)",
  "",
  "这里会看到 Claude Code、Anthropic、OpenAI Codex 等术语。",
].join("\n");

assert.equal(isEnglishMarkdown(mixed, "article.en.md"), false);
assert.equal(isEnglishMarkdown("# " + english + "\n\n[Source](https://example.invalid)", "article.en.md"), false);
assert.equal(isEnglishMarkdown(`[${english}](https://example.invalid)\n\n${chinese}`, "article.en.md"), false);
assert.equal(isEnglishMarkdown(english + "\n==========\n\n" + chinese, "article.en.md"), false);
assert.equal(isEnglishMarkdown(english + "\n\n" + chinese + chinese + chinese, "article.zh-CN.md"), false);
assert.equal(isEnglishMarkdown(english, "article.md"), true);
assert.equal(isEnglishMarkdown(english, "article.pdf"), false);
assert.equal(isEnglishMarkdown("This is short prose.", "article.en.md"), false);
assert.equal(isEnglishMarkdown("This is some short prose.", "article.en.md"), true);
assert.equal(isEnglishMarkdown("En este momento, la lectura es esencial para aprender a escribir."),
  false);
const transcriptBody = [
  "# Interview",
  "",
  "**Jim (00:00)**: " + english,
  "",
  "**Guest (00:30)**: Before we open this test to users, we will confirm that the output still matches our records.",
].join("\n");
assert.equal(isEnglishMarkdown(transcriptBody, "transcript.md"), true);
const captions = [
  "[0:00](https://example.invalid/video?t=0) The new model",
  "[0:02](https://example.invalid/video?t=2) is not yet ready",
  "[0:04](https://example.invalid/video?t=4) for all of our readers.",
].join("\n\n");
assert.equal(isEnglishMarkdown(captions, "transcript.md"), true);
assert.equal(isEnglishMarkdown("# Reading notes\n\n" + english + "\r\n\r\n" + english, "article.en-US.md"), true);

const article = { path: "Reading/Story/article.en.md" };
const transcript = { path: "Reading/Story/full-transcript.md", role: "transcript" };
const another = { path: "Reading/Story/article.md", role: "original" };
assert.equal(selectEnglishVersion([], transcript.path), null);
assert.equal(selectEnglishVersion([transcript]), transcript);
assert.equal(selectEnglishVersion([transcript, article]), article);
assert.equal(selectEnglishVersion([{ path: "appendix.en.md", role: "original" }, article]), article);
assert.equal(selectEnglishVersion([transcript, article], transcript.path), transcript);
assert.equal(selectEnglishVersion([article], transcript.path), article);
assert.equal(selectEnglishVersion([transcript, article, another]), null);
assert.equal(selectEnglishVersion([{ path: "notes-one.md" }, { path: "notes-two.md" }]), null);

console.log("ok - English version eligibility, editorial priority and remembered selection");
