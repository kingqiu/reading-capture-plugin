const assert = require("node:assert/strict");
const { describeFile, groupFiles } = require("../plugin/library-grouping");
const canonical = name => /^article(?:$|[_-]|\.[a-z]{2}(?:-[\w]+)*$)/i.test(name.replace(/\.[^.]+$/, ""));
function groups(contents) {
  const files = Object.keys(contents).map(path => ({ path, name: path.split("/").pop() }));
  return groupFiles(files, { describe: file => describeFile(file, contents[file.path]), canonical, rootInfo: () => ({ sourceRoot: "Articles" }) });
}
const paper = id => `---\narxiv_id: ${id}\n---\n# Paper`;
let count = 0;
function test(name, fn) { fn(); console.log(`ok ${++count} - ${name}`); }
test("a local source plus foreign or unresolved source is not a unique work", () => {
  for (const other of ["[[Articles/elsewhere/paper]]", "[[missing]]", "[Other](https://arxiv.org/abs/1234.98765)", "[Unknown](https://example.com/other)"]) {
    const result = groups({ "Articles/topic/paper.md": paper("1234.56789"), "Articles/topic/index.md": `来源：[[paper]] ${other}` });
    assert.equal(result.length, 2, other);
  }
});
test("the original remote identity can corroborate one local work", () => {
  const result = groups({ "Articles/topic/paper.md": paper("1234.56789"), "Articles/topic/index.md": "来源：[[paper]] [原始来源](https://arxiv.org/pdf/1234.56789v2)" });
  assert.equal(result.length, 1);
});
test("a source already in the group cannot bridge another independent work", () => {
  const result = groups({
    "Articles/topic/article.md": "来源：[[article.zh-CN]] [[other]]",
    "Articles/topic/article.zh-CN.md": "# Translation", "Articles/topic/other.md": "# Other work",
  });
  assert.equal(result.length, 2);
  assert.equal(result.find(group => group.files.some(file => file.name === "other.md")).files.length, 1);
});
test("extensionless wikilinks with a language suffix resolve to Markdown", () => {
  const result = groups({ "Articles/topic/article.zh-CN.md": "# Chinese", "Articles/topic/index.md": "来源：[[article.zh-CN]]" });
  assert.equal(result.length, 1);
});
test("format-role metadata does not overwrite Chinese PDF labels", () => {
  const result = groups({ "Articles/topic/article_zh.md": "# Chinese", "Articles/topic/article_zh.pdf": "" });
  assert.equal(result.length, 1);
  assert.equal(result[0].roles["Articles/topic/article_zh.pdf"].label, undefined);
});
test("ordinary reference labels and code samples do not create a source relation", () => {
  for (const text of ["See [[paper]] for background", "## References\n[原文](paper.md)", "```md\n来源：[[paper]]\n```", "主题关联：[[paper]]"]) {
    assert.equal(groups({ "Articles/topic/paper.md": paper("1234.56789"), "Articles/topic/index.md": text }).length, 2);
  }
});
test("conflicting guide claims do not use an unidentified PDF as a bridge", () => {
  assert.equal(groups({
    "Articles/topic/a.md": paper("1234.56789") + "\n来源：[PDF](paper.pdf)",
    "Articles/topic/b.md": paper("1234.98765") + "\n来源：[PDF](paper.pdf)",
    "Articles/topic/paper.pdf": "",
  }).length, 3);
});
test("adding README does not dissolve a confirmed translation family", () => {
  const result = groups({ "Articles/topic/article.md": "", "Articles/topic/article.zh-CN.md": "", "Articles/topic/README.md": "" });
  assert.equal(result.length, 2);
  assert.equal(result.find(group => group.files.length === 2).id, "directory:Articles/topic");
});
test("canonical names cannot bridge explicit work identity conflicts", () => {
  assert.equal(groups({ "Articles/topic/article.md": paper("1234.56789"), "Articles/topic/article.zh-CN.md": paper("1234.98765"), "Articles/topic/article.en.md": "" }).length, 3);
});
test("the paper, guide, HTML and source-sidecar form one work", () => {
  const result = groups({
    "Articles/topic/reading-guide.md": paper("2611.32606v1") + "\n[本地 PDF](paper.pdf)",
    "Articles/topic/reading-guide.html": "", "Articles/topic/paper.pdf": "",
    "Articles/topic/P21_索引增量记录.md": "主题关联：[[Articles/themes/topic]]\n来源：[[reading-guide]] [[paper.pdf]] [原始来源](https://arxiv.org/pdf/2611.32606)",
  });
  assert.equal(result.length, 1); assert.equal(result[0].files.length, 4);
  assert.equal(result[0].id, "single-file:Articles/topic/reading-guide.md");
  assert.equal(result[0].roles["Articles/topic/P21_索引增量记录.md"].role, "support");
});
test("a solitary Markdown does not absorb an unrelated PDF", () => {
  assert.equal(groups({ "Articles/会议记录.md": "# Meeting", "Articles/白.pdf": "" }).length, 2);
});
test("known article format families join their sole canonical core group", () => {
  const result = groups({
    "Articles/topic/article.md": "# Original", "Articles/topic/article_zh.md": "# Translation",
    "Articles/topic/article_zh_full.pdf": "", "Articles/topic/article_en.pdf": "",
    "Articles/topic/article.en.html": "", "Articles/topic/unrelated.pdf": "",
  });
  assert.equal(result.length, 2);
  assert.equal(result.find(group => group.files.some(file => file.name === "article.md")).files.length, 5);
  assert.equal(result.find(group => group.files.some(file => file.name === "unrelated.pdf")).files.length, 1);
});
test("an unidentified format cannot join one of several conflicting canonical works", () => {
  assert.equal(groups({
    "Articles/topic/article.md": paper("1234.56789"), "Articles/topic/article_zh.md": paper("1234.98765"),
    "Articles/topic/article_en.pdf": "",
  }).length, 3);
});
test("freshly read frontmatter replaces stale metadata rather than inheriting deleted identity", () => {
  const file = { path: "Articles/topic/article.md", name: "article.md" };
  const stale = { arxiv_id: "1234.56789", doi: "10.1234/stale" };
  assert.deepEqual(describeFile(file, paper("1234.98765"), stale).identities, { arxiv: ["1234.98765"] });
  assert.deepEqual(describeFile(file, "# Identity removed", stale).identities, {});
  assert.deepEqual(describeFile(file, "", stale).identities, {});
  assert.deepEqual(describeFile(file, undefined, stale).identities, { arxiv: ["1234.56789"], doi: ["10.1234/stale"] });
});
test("stale matching metadata cannot defeat fresh conflicting identities", () => {
  const files = ["article.md", "article_zh.md"].map(name => ({ name, path: `Articles/topic/${name}` }));
  const result = groupFiles(files, {
    describe: file => describeFile(file, paper(file.name === "article.md" ? "1234.56789" : "1234.98765"), { arxiv_id: "1234.56789" }),
    canonical, rootInfo: () => ({ sourceRoot: "Articles" }),
  });
  assert.equal(result.length, 2);
});
test("adding a reading guide preserves the original article anchor", () => {
  const before = groups({ "Articles/topic/article.md": "# Original" });
  const after = groups({ "Articles/topic/article.md": "# Original", "Articles/topic/reading-guide.md": "来源：[[article]]\n# Guide" });
  assert.equal(after.length, 1); assert.equal(after[0].id, before[0].id);
  assert.equal(after[0].roles["Articles/topic/reading-guide.md"].role, "guide");
});
test("an HTML copy of a support record keeps the support role", () => {
  const result = groups({
    "Articles/topic/article.md": "# Original", "Articles/topic/index.md": "来源：[[article]]",
    "Articles/topic/index.html": "",
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].roles["Articles/topic/index.html"].role, "support");
  assert.equal(result[0].roles["Articles/topic/index.html"].label, "附属资料");
});
console.log(`${count} automatic library grouping tests passed`);
