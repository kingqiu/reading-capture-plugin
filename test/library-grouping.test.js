const assert = require("node:assert/strict");
const { describeFile, groupFiles } = require("../plugin/library-grouping");
const canonical = name => /^article(?:$|[_-]|\.[a-z]{2}(?:-[\w]+)*$)/i.test(name.replace(/\.[^.]+$/, "")) || /(?:enriched|translation)/i.test(name);
function groups(contents) {
  const files = Object.keys(contents).map(path => ({ path, name: path.split("/").pop() }));
  return groupFiles(files, { describe: file => describeFile(file, contents[file.path]), canonical, rootInfo: () => ({ sourceRoot: "Articles" }) });
}
const paper = id => `---\narxiv_id: ${id}\n---\n# Paper`;
let count = 0;
function test(name, fn) { fn(); console.log(`ok ${++count} - ${name}`); }
function assertMembers(result, expected) {
  const normalize = sets => sets.map(names => [...names].sort().join(" | ")).sort();
  assert.deepEqual(normalize(result.map(group => group.files.map(file => file.name))), normalize(expected));
}
test("a local source plus foreign or unresolved source is not a unique work", () => {
  for (const other of ["[[Articles/elsewhere/paper]]", "[[missing]]", "[Other](https://arxiv.org/abs/1234.98765)", "[Unknown](https://example.com/other)"]) {
    const result = groups({ "Articles/topic/paper.md": paper("1234.56789"), "Articles/topic/index.md": `来源：[[paper]] ${other}` });
    assert.equal(result.length, 2, other);
  }
});
test("a labelled local paper table identifies one work, respecting bibliographies and multiple targets", () => {
  const files = {
    "Articles/topic/source.pdf": "arXiv: 2611.10001", "Articles/topic/second.pdf": "arXiv: 2611.10002",
    "Articles/topic/article.md": paper("2611.10001"),
  };
  const row = "| 论文 PDF（71 页） | `~/Obsidian/Articles/topic/source.pdf` |";
  for (const [body, belongs] of [
    [row, true],
    [`## 参考文献\n### 相关论文资料\n${row}`, false],
    [row + "\n| 论文 PDF | `second.pdf` |", false],
    ["| 论文 PDF | `source.pdf` 和 `second.pdf` |", false],
    ["| 相关链接 | `source.pdf` |", false],
  ]) {
    const result = groups({ ...files, "Articles/topic/checklist.md": "# Companion checklist\n" + body });
    const expected = [["source.pdf", "article.md"], ["second.pdf"]];
    if (belongs) expected[0].push("checklist.md"); else expected.push(["checklist.md"]);
    assertMembers(result, expected);
    if (belongs) {
      const roles = result.find(group => group.files.length === 3).roles;
      assert.equal(roles["Articles/topic/checklist.md"].role, "support");
      assert.equal(roles["Articles/topic/source.pdf"].role, "original");
    }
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
test("original and translation with different X link representations retain all format peers", () => {
  const result = groups({
    "Articles/topic/article.md": "---\ntitle: Making Work Reusable\nauthor: Example Writer\nurl: https://x.com/example_writer/status/QXJ0aWNsZUVudGl0eToxMjM0NTY3ODk=\nlanguage: en\n---\n# Making Work Reusable\nA dependable workflow should remember its successful steps.",
    "Articles/topic/article_zh.md": "---\ntitle: 让工作可以复用\nauthor: Example Writer\nurl: https://x.com/example_writer/status/1234567890\nlanguage: zh-CN\nsource_language: en\n---\n# 让工作可以复用\n可靠的工作流应当记住成功的步骤。",
    "Articles/topic/article.pdf": "", "Articles/topic/article_zh.pdf": "",
  });
  assertMembers(result, [["article.md", "article_zh.md", "article.pdf", "article_zh.pdf"]]);
});
test("different X articles are not merged solely because their filenames look like translations", () => {
  const result = groups({
    "Articles/topic/article.md": "---\ntitle: Building Reliable Memory\nauthor: Example Writer\nurl: https://x.com/example_writer/status/1111111111\nlanguage: en\n---\n# Building Reliable Memory",
    "Articles/topic/article_zh.md": "---\ntitle: 显卡采购报告\nauthor: Example Writer\nurl: https://x.com/example_writer/status/2222222222\nlanguage: zh-CN\n---\n# 显卡采购报告",
    "Articles/topic/article.pdf": "", "Articles/topic/article_zh.pdf": "",
  });
  assertMembers(result, [["article.md", "article.pdf"], ["article_zh.md", "article_zh.pdf"]]);
});
test("an unidentified language file cannot bridge two different source articles", () => {
  assertMembers(groups({
    "Articles/topic/article.md": "---\ntitle: Building Reliable Memory\nurl: https://example.org/memory\n---\n# Building Reliable Memory",
    "Articles/topic/article_zh.md": "---\ntitle: 家常烹饪入门\nurl: https://example.org/cooking\n---\n# 家常烹饪入门",
    "Articles/topic/article.en.md": "",
  }), [["article.md"], ["article_zh.md"], ["article.en.md"]]);
});
test("reusing a title does not merge two original articles with different sources", () => {
  assertMembers(groups({
    "Articles/topic/article.md": "---\ntitle: Notes From The Research Lab\nurl: https://x.com/example_writer/status/1111111111\nlanguage: en\n---\n# Notes From The Research Lab\nThis week we evaluated retrieval policies for long-term memory.",
    "Articles/topic/article.en.md": "---\ntitle: Notes From The Research Lab\nurl: https://x.com/example_writer/status/2222222222\nlanguage: en\n---\n# Notes From The Research Lab\nThis week we measured GPU throughput under load.",
  }), [["article.md"], ["article.en.md"]]);
});
test("a paper identity on the PDF first page joins its Markdown guide and HTML copy", () => {
  const result = groups({
    "Articles/topic/reading-guide.md": "---\narxiv_id: 2601.12345v1\noriginal_title: Measuring Reliable Workflows\n---\n# 工作流可靠性评测",
    "Articles/topic/reading-guide.html": "",
    "Articles/topic/paper.pdf": "Measuring Reliable Workflows\nExample Author\narXiv:2601.12345v2 [cs.AI] 1 Jan 2026\nAbstract\nWe evaluate workflow reliability.",
  });
  assertMembers(result, [["reading-guide.md", "reading-guide.html", "paper.pdf"]]);
});
test("arxiv source and source_abs metadata recognize the same paper version family", () => {
  for (const metadata of ["arxiv: 2601.12345v1", "source: https://arxiv.org/abs/2601.12345v1", "source_abs: https://arxiv.org/abs/2601.12345"]) {
    assertMembers(groups({
      "Articles/topic/reading-guide.md": `---\n${metadata}\n---\n# A guide`,
      "Articles/topic/arxiv-2601.12345v2.pdf": "",
    }), [["reading-guide.md", "arxiv-2601.12345v2.pdf"]]);
  }
});
test("an explicit local original PDF link is sufficient without renaming either file", () => {
  assertMembers(groups({
    "Articles/topic/解读.md": "# Example paper guide\n[arXiv](https://arxiv.org/abs/2601.12345v1) · [本地原文 PDF](arxiv-2601.12345v1.pdf)",
    "Articles/topic/arxiv-2601.12345v1.pdf": "",
  }), [["解读.md", "arxiv-2601.12345v1.pdf"]]);
});
test("a source PDF remains independent when its strong identity conflicts with the guide", () => {
  assertMembers(groups({
    "Articles/topic/reading-guide.md": paper("2601.12345") + "\n[本地原文 PDF](source.pdf)",
    "Articles/topic/source.pdf": "Unrelated Research\narXiv:2601.98765v1 [cs.AI]\nAbstract\nA different study.",
  }), [["reading-guide.md"], ["source.pdf"]]);
});
test("generic paper and source filenames alone cannot attach to an unrelated note", () => {
  assertMembers(groups({
    "Articles/notes/reading-guide.md": "# Planning next week's reading",
    "Articles/notes/paper.pdf": "", "Articles/notes/source.pdf": "",
  }), [["reading-guide.md"], ["paper.pdf"], ["source.pdf"]]);
});
test("same-work PDF revisions share a card while different papers stay separate in a PDF collection", () => {
  assertMembers(groups({
    "Articles/pdf/arxiv-2601.12345v1.pdf": "",
    "Articles/pdf/arxiv-2601.12345v2.pdf": "",
    "Articles/pdf/translated-study.pdf": "研究译文\narXiv:2601.12345v2 [cs.AI]\n摘要\n工作流可靠性研究。",
    "Articles/pdf/arxiv-2601.98765v1.pdf": "",
  }), [["arxiv-2601.12345v1.pdf", "arxiv-2601.12345v2.pdf", "translated-study.pdf"], ["arxiv-2601.98765v1.pdf"]]);
});
test("a PDF reference to another paper does not change its own work identity", () => {
  assertMembers(groups({
    "Articles/pdf/arxiv-2601.12345v1.pdf": "First Research Work\narXiv:2601.12345v1 [cs.AI]\nAbstract\nWe investigate retrieval.\nReferences\nSecond Research Work. arXiv:2601.98765v1",
    "Articles/pdf/arxiv-2601.98765v1.pdf": "Second Research Work\narXiv:2601.98765v1 [cs.AI]\nAbstract\nWe investigate planning.",
  }), [["arxiv-2601.12345v1.pdf"], ["arxiv-2601.98765v1.pdf"]]);
});
test("a differently named PDF export with the original source URL rejoins its article", () => {
  assertMembers(groups({
    "Articles/topic/article.md": "---\ntitle: Reliable Memory For Teams\nurl: https://example.org/reliable-memory\n---\n# Reliable Memory For Teams",
    "Articles/topic/Reliable_Memory_For_Teams.pdf": "Reliable Memory For Teams\nOriginal: https://example.org/reliable-memory\nA practical method for keeping team decisions consistent.",
  }), [["article.md", "Reliable_Memory_For_Teams.pdf"]]);
});
test("raw HTML with its own canonical source rejoins the captured article", () => {
  assertMembers(groups({
    "Articles/topic/article.md": "---\ntitle: Making Work Reusable\nurl: https://example.org/reusable\n---\n# Making Work Reusable",
    "Articles/topic/raw.html": '<html><head><link rel="canonical" href="https://example.org/reusable"><title>Making Work Reusable</title></head><body><h1>Making Work Reusable</h1><p>A dependable workflow remembers successful steps.</p></body></html>',
  }), [["article.md", "raw.html"]]);
});
test("HTML without canonical metadata can match a distinctive title and article content", () => {
  const body = "A dependable workflow remembers successful steps. Repeating the same decisions wastes time and makes outcomes less predictable.";
  assertMembers(groups({
    "Articles/topic/article.md": `# A Practical Method For Reusable Team Workflows\n\n${body}`,
    "Articles/topic/raw.html": `<html><head><title>A Practical Method For Reusable Team Workflows</title></head><body><h1>A Practical Method For Reusable Team Workflows</h1><p>${body}</p></body></html>`,
  }), [["article.md", "raw.html"]]);
});
test("a generic repeated HTML title is not sufficient evidence of the same article", () => {
  assertMembers(groups({
    "Articles/topic/article.md": "# Article\nA detailed study of memory systems and retrieval policies.",
    "Articles/topic/raw.html": "<html><head><title>Article</title></head><body><h1>Article</h1><p>A recipe for a chocolate cake with berries.</p></body></html>",
  }), [["article.md"], ["raw.html"]]);
});
test("HTML navigation links do not identify the page as the linked article", () => {
  assertMembers(groups({
    "Articles/topic/article.md": "---\ntitle: Reliable Memory\nurl: https://example.org/memory\n---\n# Reliable Memory",
    "Articles/topic/source.html": '<html><head><title>Cooking For Teams</title><link rel="canonical" href="https://example.org/cooking"></head><body><h1>Cooking For Teams</h1><nav><a href="https://example.org/memory">Reliable Memory</a></nav><p>Preparing a meal.</p></body></html>',
  }), [["article.md"], ["source.html"]]);
});
test("matching titles cannot override different explicit paper identities", () => {
  assertMembers(groups({
    "Articles/topic/article.md": "---\narxiv: 2601.12345\ntitle: Evaluating Agent Memory\n---\n# Evaluating Agent Memory",
    "Articles/topic/paper.pdf": "Evaluating Agent Memory\narXiv:2601.98765v1 [cs.AI]\nAbstract\nAnother experiment.",
  }), [["article.md"], ["paper.pdf"]]);
});
test("a multi-paper index cannot bridge two independently identified works", () => {
  assertMembers(groups({
    "Articles/topic/retrieval.md": paper("2601.12345"),
    "Articles/topic/planning.md": paper("2601.98765"),
    "Articles/topic/index.md": "# Paper index\n来源：[[retrieval]] [[planning]]\n## References\n[原文](https://arxiv.org/abs/2601.12345)\n[原文](https://arxiv.org/abs/2601.98765)",
  }), [["retrieval.md"], ["planning.md"], ["index.md"]]);
});
test("distinct subdirectories never merge just because version filenames match", () => {
  const result = groups({
    "Articles/collection/retrieval/article.md": paper("2601.12345"),
    "Articles/collection/retrieval/article_zh.md": paper("2601.12345"),
    "Articles/collection/planning/article.md": paper("2601.98765"),
    "Articles/collection/planning/article_zh.md": paper("2601.98765"),
  });
  assert.equal(result.length, 2);
  for (const group of result) assert.equal(new Set(group.files.map(file => file.path.split("/").slice(0, -1).join("/"))).size, 1);
});
test("an enriched multi-paper synthesis remains a separate work with its own format copy", () => {
  assertMembers(groups({
    "Articles/topic/article.md": paper("2601.12345"),
    "Articles/topic/article.pdf": "",
    "Articles/topic/enriched.md": "---\ntype: enriched_synthesis\nparent_articles:\n  - retrieval.md\n  - planning.md\n---\n# Comparing Retrieval And Planning\nThis synthesis compares two independent research projects.\n## References\n[Retrieval](https://arxiv.org/abs/2601.12345)\n[Planning](https://arxiv.org/abs/2601.98765)",
    "Articles/topic/enriched.pdf": "",
  }), [["article.md", "article.pdf"], ["enriched.md", "enriched.pdf"]]);
});
test("a matching paper in an attachment subdirectory remains with its parent article", () => {
  assertMembers(groups({
    "Articles/topic/reading-guide.md": paper("2601.12345"),
    "Articles/topic/attachments/arxiv-2601.12345v2.pdf": "",
  }), [["reading-guide.md", "arxiv-2601.12345v2.pdf"]]);
});
test("an attachment subdirectory is not enough evidence to absorb unidentified or different papers", () => {
  assertMembers(groups({
    "Articles/topic/reading-guide.md": paper("2601.12345"),
    "Articles/topic/attachments/paper.pdf": "",
    "Articles/topic/attachments/arxiv-2601.98765v1.pdf": "",
  }), [["reading-guide.md"], ["paper.pdf"], ["arxiv-2601.98765v1.pdf"]]);
});
test("an article_url alias joins an X publishing post with its translated article URL", () => {
  assertMembers(groups({
    "Articles/topic/article.md": "---\nsource: https://x.com/example_writer/status/1234567890123456789\narticle_url: https://x.com/i/article/1234567890123456700\ntitle: Ten Lessons For Reliable Evaluation\n---\n# Ten Lessons For Reliable Evaluation",
    "Articles/topic/article.zh.md": "---\nsource: https://x.com/i/article/1234567890123456700\ntitle: 可靠评测的十条经验\ntype: translation\n---\n# 可靠评测的十条经验",
  }), [["article.md", "article.zh.md"]]);
});
test("body source and article labels preserve a translation family without language metadata", () => {
  assertMembers(groups({
    "Articles/topic/article.md": "# Turning Notes Into Reusable Knowledge\n- Source: https://x.com/example_writer/status/1234567890123456789\n- Article: https://x.com/i/article/1234567890123456700\n\n## Original English text\nUseful notes should preserve decisions, not only documents.",
    "Articles/topic/article_zh.md": "# 让笔记成为可复用知识\n- 原题：Turning Notes Into Reusable Knowledge\n- 原帖：https://x.com/example_writer/status/1234567890123456789\n- 原文：https://x.com/i/article/1234567890123456700\n- 来源说明：译自同目录英文归档 article.md。\n\n## 中文全文\n有用的笔记应当保留决策，而不只是文档。",
  }), [["article.md", "article_zh.md"]]);
});
test("pdf_url and source_pdf identify an official publication shared through a social post", () => {
  assertMembers(groups({
    "Articles/topic/article.md": "---\nsource: https://x.com/example_sharer/status/1234567890123456789\npdf_url: https://assets.example.org/reliable-teams.pdf\ntitle: The Practical Handbook For Reliable Teams\nlang: en\n---\n# The Practical Handbook For Reliable Teams",
    "Articles/topic/article.zh-CN.md": "---\ntitle: 可靠团队实践手册\noriginal_title: The Practical Handbook For Reliable Teams\nsource_page: https://example.org/handbook\nsource_pdf: https://assets.example.org/reliable-teams.pdf\nlang: zh-CN\n---\n# 可靠团队实践手册\n> 根据归档的英文原版 PDF 译出。",
  }), [["article.md", "article.zh-CN.md"]]);
});
test("an explicit original title corroborates a translation whose official and shared URLs differ", () => {
  assertMembers(groups({
    "Articles/topic/article_en.md": "---\ntitle: The Cost Of Coordinating Teams\nauthor: Example Writer\nsource: https://x.com/example_writer/status/1234567890123456789\n---\n# The Cost Of Coordinating Teams",
    "Articles/topic/article_zh.md": "---\ntitle: 团队协作的成本\noriginal_title: The Cost Of Coordinating Teams\nauthor: Example Writer\nsource: https://example.org/coordination-cost\ntype: 全文中文翻译\n---\n# 团队协作的成本",
  }), [["article_en.md", "article_zh.md"]]);
});
test("an explicit same-author archived-source translation declaration can corroborate cross-platform versions", () => {
  assertMembers(groups({
    "Articles/topic/article_en.md": "# The Cost Of Coordinating Teams\n\n**作者**: [Example Writer](https://x.com/example_writer) (@example_writer)\n**链接**: https://x.com/example_writer/status/1234567890123456789\n\n## 正文内容\nStarting more projects does not create more of your attention.",
    "Articles/topic/article_zh.md": "---\ntitle: 团队协作的成本\nauthor: Example Writer\nsource: https://example.org/coordination-cost\ntype: 全文中文翻译\n---\n# 团队协作的成本\n\n版本说明：本文以已保存的同作者 X 文章英文全文为翻译底本，并核对了博客的章节与内容。两版论述一致。\n\n启动更多项目，并不会让你拥有更多注意力。",
  }), [["article_en.md", "article_zh.md"]]);
});
test("a generic translation declaration cannot override an explicit author disagreement", () => {
  assertMembers(groups({
    "Articles/topic/article_en.md": "# The Cost Of Coordinating Teams\n**作者**: [First Writer](https://x.com/first_writer) (@first_writer)\n**链接**: https://x.com/first_writer/status/1234567890123456789",
    "Articles/topic/article_zh.md": "---\ntitle: 团队协作的成本\nauthor: Second Writer\nsource: https://second-writer.example.org/coordination-cost\ntype: 全文中文翻译\n---\n# 团队协作的成本\n版本说明：本文以已保存的同作者 X 文章英文全文为翻译底本，并核对了博客的章节与内容。两版论述一致。",
  }), [["article_en.md"], ["article_zh.md"]]);
});
test("a translation marker cannot override a different X author and a different post", () => {
  assertMembers(groups({
    "Articles/topic/article.md": "---\ntitle: Reliable Memory Systems\nauthor: First Writer\nurl: https://x.com/first_writer/status/QXJ0aWNsZUVudGl0eToxMjM0NTY3ODk=\nlanguage: en\n---\n# Reliable Memory Systems",
    "Articles/topic/article_zh.md": "---\ntitle: 家常烹饪入门\nauthor: Second Writer\nurl: https://x.com/second_writer/status/2222222222222222222\nlanguage: zh-CN\nsource_language: en\ntype: translation\n---\n# 家常烹饪入门",
  }), [["article.md"], ["article_zh.md"]]);
});
test("same-author article and status URL forms with the same numeric ID retain a translation family", () => {
  assertMembers(groups({
    "Articles/topic/article.md": "# Managing Long Work Sessions\n**链接**: https://x.com/example_writer/status/1234567890123456789\n\nLong sessions need explicit checkpoints.",
    "Articles/topic/article_zh.md": "---\ntitle: 管理长时间工作会话\nsource: https://x.com/example_writer/article/1234567890123456789\n---\n# 管理长时间工作会话\n长时间工作会话需要明确的检查点。",
  }), [["article.md", "article_zh.md"]]);
});
test("formatting a long source URL across PDF lines does not split a same-stem export", () => {
  assertMembers(groups({
    "Articles/topic/article.md": "---\ntitle: Rethinking Retrieval As A Reliable Workflow\nsource: https://research.example.org/articles/rethinking-retrieval-as-a-reliable-workflow\n---\n# Rethinking Retrieval As A Reliable Workflow",
    "Articles/topic/article.pdf": "Rethinking Retrieval As A Reliable Workflow\n原文：https://research.example.org/articles/rethinking-retrieval-\nas-a-reliable-workflow\n\nA practical approach to reliable retrieval.",
  }), [["article.md", "article.pdf"]]);
});
test("a real different URL sharing a prefix is not mistaken for a wrapped export URL", () => {
  assertMembers(groups({
    "Articles/topic/article.md": "---\ntitle: Notes On Reliable Retrieval\nsource: https://example.org/research\n---\n# Notes On Reliable Retrieval",
    "Articles/topic/other.pdf": "A Completely Different Research Report\nSource: https://example.org/research-policy\nA different topic concerning policy and institutions.",
  }), [["article.md"], ["other.pdf"]]);
});
test("HTML canonical metadata corroborates a version-query URL when the article content matches", () => {
  const title = "A Practical Guide To Reusable Team Workflows";
  const body = "A dependable workflow remembers successful steps. Repeating the same decisions wastes time and makes outcomes less predictable.";
  assertMembers(groups({
    "Articles/topic/article.md": `---\ntitle: ${title}\nurl: https://example.org/reusable-workflows/?v=3\n---\n# ${title}\n\n${body}`,
    "Articles/topic/article-captured.html": `<html><head><title>${title}</title><link rel="canonical" href="https://example.org/reusable-workflows"></head><body><h1>${title}</h1><p>${body}</p></body></html>`,
  }), [["article.md", "article-captured.html"]]);
});
test("different article query IDs remain different works despite a reused page title", () => {
  assertMembers(groups({
    "Articles/topic/article.md": "---\ntitle: Monthly Research Report\nurl: https://example.org/article?id=1\n---\n# Monthly Research Report\nThis report evaluates retrieval systems.",
    "Articles/topic/raw.html": '<html><head><title>Monthly Research Report</title><link rel="canonical" href="https://example.org/article?id=2"></head><body><h1>Monthly Research Report</h1><p>This report compares cooking techniques.</p></body></html>',
  }), [["article.md"], ["raw.html"]]);
});
test("a truncated long PDF title cannot bridge two unidentified articles with the same prefix", () => {
  const common = "An Evidence Based Approach To Reliable Agent Workflows And Decision Making In Complex Enterprise Environments";
  assertMembers(groups({
    "Articles/topic/memory.md": `# ${common}: Memory Design\n\nThis study investigates the structure and retrieval of durable memory.`,
    "Articles/topic/planning.md": `# ${common}: Verifiable Planning\n\nThis study investigates planning algorithms and execution checks.`,
    "Articles/topic/paper.pdf": `${common}\nExample Author\nAbstract\nThe extracted document title was truncated by the export.`,
  }), [["memory.md"], ["planning.md"], ["paper.pdf"]]);
});
test("a confirmed original and translation family counts as one candidate for its named PDF", () => {
  const title = "An Evidence Based Approach To Reliable Team Workflows";
  assertMembers(groups({
    "Articles/topic/article.md": `---\ntitle: ${title}\nlanguage: en\n---\n# ${title}`,
    "Articles/topic/article_zh.md": `---\ntitle: 可靠团队工作流的证据方法\noriginal_title: ${title}\nlanguage: zh-CN\nsource_language: en\n---\n# 可靠团队工作流的证据方法`,
    "Articles/topic/Original_Team_Workflows.pdf": `${title}\nExample Author\nAbstract\nThis study investigates repeatable team workflows.`,
  }), [["article.md", "article_zh.md", "Original_Team_Workflows.pdf"]]);
});
test("translated thread captures retain one card when matching entries prove they are the same conversation", () => {
  const entries = [
    ["2026-01-02 09:00:00 UTC", "Release001", "The reusable workflow library is now available.", "可复用工作流库现已发布。"],
    ["2026-01-01 10:20:00 UTC", "Guide002", "The first guide explains how to capture reliable decisions.", "第一份指南介绍如何记录可靠的决策。"],
    ["2026-01-01 11:30:00 UTC", "Examples003", "These examples demonstrate the complete workflow.", "这些示例展示了完整工作流。"],
    ["2026-01-03 14:40:00 UTC", "Updates004", "The latest revision adds a review checklist.", "最新修订加入了审核清单。"],
  ];
  const original = "# Thread: Reusable Workflows\n**作者**: [Example Writer](https://x.com/example_writer) (@example_writer)\n**链接**: https://x.com/example_writer/status/1234567890123456789\n## Thread 内容\n" + entries.map(([time, link, en], i) => `### 💬 ${i + 1}. (${time})\n${en} https://t.co/${link}`).join("\n\n");
  const translated = "---\ntitle: 可复用工作流推文串\nauthor: example_writer\nsource: https://x.com/example_writer/status/1234567890123456700\ntype: translation\n---\n# 可复用工作流推文串\n" + entries.map(([time, link, en, zh], i) => `### ${i * 2 + 1}. (${time})\n${zh} https://t.co/${link}`).join("\n\n") + "\n\n### 2. (2026-01-02 09:05:00 UTC)\n读者回复：感谢分享。";
  assertMembers(groups({ "Articles/topic/article.md": original, "Articles/topic/article_zh.md": translated }), [["article.md", "article_zh.md"]]);
});
test("different threads by the same author do not merge merely because they reuse resource links", () => {
  const resources = "https://t.co/Release001 https://t.co/Guide002 https://t.co/Examples003 https://t.co/Updates004";
  assertMembers(groups({
    "Articles/topic/article.md": `# Thread: Designing A Memory System\n**作者**: [Example Writer](https://x.com/example_writer) (@example_writer)\n**链接**: https://x.com/example_writer/status/1234567890123456789\n### 1. (2026-01-01 10:00:00 UTC)\nDesigning reliable memory requires good retrieval policies.\n### 2. (2026-01-01 10:05:00 UTC)\nUseful resources: ${resources}`,
    "Articles/topic/article_zh.md": `---\ntitle: 采购计算资源推文串\nauthor: example_writer\nsource: https://x.com/example_writer/status/2222222222222222222\ntype: translation\n---\n# 采购计算资源推文串\n### 1. (2026-02-01 15:00:00 UTC)\n本文比较计算资源的采购成本。\n### 2. (2026-02-01 15:05:00 UTC)\n通用参考资料：${resources}`,
  }), [["article.md"], ["article_zh.md"]]);
});
test("an index sidecar can identify its sole local work through one explicit arxiv source", () => {
  assertMembers(groups({
    "Articles/topic/reading-guide.md": paper("2601.12345v1"),
    "Articles/topic/reading-guide.html": "",
    "Articles/topic/paper.pdf": "Reliable Workflow Research\narXiv:2601.12345v1 [cs.AI]\nAbstract\nWe evaluate reliable workflows.",
    "Articles/topic/P21_索引增量记录.md": "# 索引增量记录\n主题关联：[[Articles/themes/memory]] [[Articles/themes/workflows]]\n原文：[arXiv](https://arxiv.org/abs/2601.12345v2)\n\n本次补充论文在主题索引中的位置。",
  }), [["reading-guide.md", "reading-guide.html", "paper.pdf", "P21_索引增量记录.md"]]);
});
test("a sidecar with multiple or unresolved sources cannot fall back to one matching paper ID", () => {
  for (const source of [
    "来源：[First](https://arxiv.org/abs/2601.12345) [Second](https://arxiv.org/abs/2601.98765)",
    "来源：[Paper](https://arxiv.org/abs/2601.12345) [Other](https://example.org/unidentified-work)",
    "原文：[arXiv](https://arxiv.org/abs/2601.12345)\n来源：[[missing-local-source]]",
  ]) {
    assertMembers(groups({
      "Articles/topic/reading-guide.md": paper("2601.12345"),
      "Articles/topic/index.md": `# 索引增量记录\n主题关联：[[Articles/themes/memory]] [[Articles/themes/workflows]]\n${source}`,
    }), [["reading-guide.md"], ["index.md"]]);
  }
});
test("a paper appearing only in sidecar references does not establish ownership", () => {
  assertMembers(groups({
    "Articles/topic/reading-guide.md": paper("2601.12345"),
    "Articles/topic/index.md": "# 主题资料索引\n主题关联：[[Articles/themes/memory]]\n## 参考文献\n[原文](https://arxiv.org/abs/2601.12345)",
  }), [["reading-guide.md"], ["index.md"]]);
});
const episodeVideo = "https://www.youtube.com/watch?v=ExampleA001";
const otherEpisodeVideo = "https://www.youtube.com/watch?v=ExampleB002";
const episodePage = "https://podcast.example.org/p/reliable-team-workflows";
const otherEpisodePage = "https://podcast.example.org/p/choosing-team-tools";
const episodeHeader = (video = episodeVideo, page = episodePage) => `---\nsource: ${video}\nepisode: ${page}\nguest: Example Guest\n---\n`;
test("a late episode credit identifies the work even in a mixed source root", () => {
  const paragraphs = Array.from({ length: 50 }, (_, i) => `Section ${i + 1}: What the guest said.`).join("\n\n");
  assertMembers(groups({
    "Articles/first.md": `# First conversation\nSee also [a different talk](${otherEpisodeVideo}).\n\n${paragraphs}\n\n**节目来源**：[官方节目页](${episodePage}) · [YouTube 视频](${episodeVideo})。`,
    "Articles/first-transcript.md": `---\nsource: ${episodeVideo}\ntype: podcast-transcript\n---\n# The first interview`,
    "Articles/other.md": `---\nsource: ${otherEpisodeVideo}\n---\n# A different talk`,
  }), [["first.md", "first-transcript.md"], ["other.md"]]);
});
test("a source section contradicting a capture's own video keeps the works separate", () => {
  assertMembers(groups({
    "Articles/2026-12-03_Team-interview/first.md": `---\nsource: ${episodeVideo}\n---\n# First conversation`,
    "Articles/2026-12-03_Team-interview/second.md": `# A different talk\n## 来源\n[原文](${otherEpisodeVideo})`,
    "Articles/2026-12-03_Team-interview/unidentified.md": "# An unidentified document",
  }), [["first.md"], ["second.md"], ["unidentified.md"]]);
});
test("two publishers' original documents stay distinct inside the same research topic", () => {
  const folder = "Articles/2026-04-17_开放标准_文档研究";
  assertMembers(groups({
    [`${folder}/v1_20260417_标准解读.md`]: "# 开放标准解读\n\n**来源**：https://standard.example.org\n**日期**：2026-04-17",
    [`${folder}/v1_20260417_实现文档.md`]: "# 工具官方文档\n\n**来源**：https://docs.example.com/tools\n**日期**：2026-04-17",
  }), [["v1_20260417_标准解读.md"], ["v1_20260417_实现文档.md"]]);
});
test("a multi-source comparison and its PDF form a separate work beside the original report", () => {
  assertMembers(groups({
    "Articles/2026-12-03_Market-report/article.md": "# The local market\nAn original field report.",
    "Articles/2026-12-03_Market-report/article.zh-CN.md": "# 本地市场实录",
    "Articles/2026-12-03_Market-report/cross_country_comparison.md":
      "# 三地市场对比报告\n\n**研究日期**：2026-12-03\n**研究方法**：基于原报道 + 地区刊物甲 + 地区刊物乙等 3 个独立来源综合。",
    "Articles/2026-12-03_Market-report/cross_country_comparison.pdf": "三地市场对比报告",
  }), [["article.md", "article.zh-CN.md"], ["cross_country_comparison.md", "cross_country_comparison.pdf"]]);
});
test("a spec and independently identified resource examples are separate reading objects", () => {
  const folder = "Articles/20261203_Example-data-spec";
  const table = id => `---\ntype: BigQuery Table\nresource: https://bigquery.googleapis.com/v2/projects/example/datasets/sample/tables/${id}\ntitle: ${id} table definition\n---\n# Example table`;
  assertMembers(groups({
    [`${folder}/SPEC.md`]: "# An example data specification",
    [`${folder}/sample-events_.md`]: table("events_*"),
    [`${folder}/sample-sessions.md`]: table("sessions"),
  }), [["SPEC.md"], ["sample-events_.md"], ["sample-sessions.md"]]);
});
test("an exported manual's provenance distinguishes its source from the post that linked it", () => {
  const post = "https://x.com/example/status/1812345678901234567";
  const manual = "https://docs.google.com/document/d/example-manual/edit";
  assertMembers(groups({
    "Articles/20261203_Agent-handbook/article.md": `---\nsource: ${post}\n---\n# My observations on the handbook\nSome notes after reading [the manual](${manual}).`,
    "Articles/20261203_Agent-handbook/handbook.md": `<!-- Source: ${manual} ; linked from ${post} ; exported as Markdown -->\n\n# Building reliable software\nA practical handbook.`,
  }), [["article.md"], ["handbook.md"]]);
});
test("capture instructions and maintenance logs remain standalone in a dated subject folder", () => {
  assertMembers(groups({
    "Articles/2026-12-03_Project-interview/article.md": "# Project interview",
    "Articles/2026-12-03_Project-interview/article.zh-CN.md": "# 项目访谈译文",
    "Articles/2026-12-03_Project-interview/README.md": "# 使用说明\n文件归档流程。",
    "Articles/2026-12-03_Project-interview/维护记录.md": "# 维护记录\n记录文件重命名和格式调整。",
  }), [["article.md", "article.zh-CN.md"], ["README.md"], ["维护记录.md"]]);
});
test("one episode keeps its two Chinese editions, English notes and official transcript together", () => {
  assertMembers(groups({
    "Articles/episode/article.zh-CN.md": episodeHeader() + "# 团队怎样设计可靠工作流",
    "Articles/episode/article.edited.zh-CN.md": episodeHeader() + "# 团队工作流访谈深读",
    "Articles/episode/source-notes.en.md": `---\ntitle: Reliable Team Workflows | English source notes\nsource: ${episodeVideo}\n---\n# Reliable Team Workflows\nEnglish editorial notes about this episode, not a verbatim transcript.`,
    "Articles/episode/transcript.official.en.md": `---\ntitle: Reliable Team Workflows | Example Guest\npost_url: ${episodePage}\ntype: podcast\n---\n**Example Guest** (00:00:00):\nA reliable workflow starts with clear responsibilities.`,
  }), [["article.zh-CN.md", "article.edited.zh-CN.md", "source-notes.en.md", "transcript.official.en.md"]]);
});
test("a sidecar with the same declared URL and an explicit local source survives final conflict checks", () => {
  assertMembers(groups({
    "Articles/episode/article.md": episodeHeader() + "# Reliable Team Workflows",
    "Articles/episode/source-notes.en.md": `---\nsource: ${episodeVideo}\n---\n# Episode notes\n来源：[原文](article.md)`,
  }), [["article.md", "source-notes.en.md"]]);
});
test("a unique video source matches short links and timestamped links on episode notes", () => {
  for (const video of ["https://youtu.be/ExampleA001?t=42", `${episodeVideo}&t=42s`, "https://www.youtube.com/shorts/ExampleA001"]) {
    assertMembers(groups({
      "Articles/episode/article.md": episodeHeader() + "# Reliable Team Workflows",
      "Articles/episode/source-notes.md": `---\nsource: ${video}\n---\n# Selected moments from the episode`,
    }), [["article.md", "source-notes.md"]]);
  }
});
test("the same guest and title do not combine different episodes or their official transcripts", () => {
  assertMembers(groups({
    "Articles/episode/first.md": episodeHeader() + "# A Conversation With Example Guest",
    "Articles/episode/first-transcript.md": `---\npost_url: ${episodePage}\nguest: Example Guest\n---\n# A Conversation With Example Guest`,
    "Articles/episode/second.md": episodeHeader(otherEpisodeVideo, otherEpisodePage) + "# A Conversation With Example Guest",
    "Articles/episode/second-transcript.md": `---\npost_url: ${otherEpisodePage}\nguest: Example Guest\n---\n# A Conversation With Example Guest`,
  }), [["first.md", "first-transcript.md"], ["second.md", "second-transcript.md"]]);
});
test("a shared episode-page alias cannot override explicitly different video identities", () => {
  assertMembers(groups({
    "Articles/episode/first.md": episodeHeader() + "# Reliable Team Workflows",
    "Articles/episode/second.md": episodeHeader(otherEpisodeVideo) + "# Choosing Team Tools",
  }), [["first.md"], ["second.md"]]);
});
test("an ambiguous transcript page does not choose between different videos sharing its alias", () => {
  assertMembers(groups({
    "Articles/episode/first.md": episodeHeader() + "# Reliable Team Workflows",
    "Articles/episode/second.md": episodeHeader(otherEpisodeVideo) + "# Choosing Team Tools",
    "Articles/episode/transcript.official.en.md": `---\npost_url: ${episodePage}\n---\n# A Conversation With Example Guest`,
  }), [["first.md"], ["second.md"], ["transcript.official.en.md"]]);
});
test("an explicitly labeled local official transcript establishes the source relationship", () => {
  assertMembers(groups({
    "Articles/episode/article.md": episodeHeader() + "# Reliable Team Workflows\n> **节目资料**：[官方英文逐字稿](transcript.official.en.md)",
    "Articles/episode/transcript.official.en.md": "# A Conversation With Example Guest\n**Example Guest** (00:00:00):\nThe episode starts with an explanation of reliable team workflows.",
  }), [["article.md", "transcript.official.en.md"]]);
});
test("notes with multiple or unresolved declared sources cannot bridge episode groups", () => {
  for (const notes of [
    `---\nsource: ${episodeVideo}\nsource_url: ${otherEpisodeVideo}\n---\n# Comparing episodes`,
    `---\nsource: ${episodeVideo}\n---\n# Episode notes\n来源：[First](${episodeVideo}) [Second](${otherEpisodeVideo})`,
    `---\nsource: ${episodeVideo}\n---\n# Episode notes\n来源：[[missing-transcript]]`,
    `---\nsource: ${otherEpisodeVideo}\n---\n# Episode notes\n来源：[原文](first.md)`,
  ]) {
    assertMembers(groups({
      "Articles/episode/first.md": episodeHeader() + "# Reliable Team Workflows",
      "Articles/episode/second.md": episodeHeader(otherEpisodeVideo, otherEpisodePage) + "# Choosing Team Tools",
      "Articles/episode/source-notes.md": notes,
    }), [["first.md"], ["second.md"], ["source-notes.md"]]);
  }
});
test("ordinary references to a video and official transcript do not claim episode ownership", () => {
  for (const reference of [
    `See the [original video](${episodeVideo}) and [official transcript](transcript.official.en.md) for a different perspective.`,
    `## References\n[Official transcript](transcript.official.en.md)\n[Original video](${episodeVideo})`,
    `## 参考文献\n[官方英文逐字稿](transcript.official.en.md)\n[原文](${episodeVideo})`,
  ]) {
    assertMembers(groups({
      "Articles/episode/article.md": episodeHeader() + "# Reliable Team Workflows",
      "Articles/episode/transcript.official.en.md": `---\npost_url: ${episodePage}\n---\n# Reliable Team Workflows`,
      "Articles/episode/independent.md": `---\nsource: https://essay.example.org/independent-analysis\n---\n# A Separate Analysis Of Team Structure\n${reference}`,
      "Articles/episode/reference-notes.md": `# Further reading\n${reference}`,
    }), [["article.md", "transcript.official.en.md"], ["independent.md"], ["reference-notes.md"]]);
  }
});
test("a sidecar's unrelated alias cannot become a bridge between established core works", () => {
  assertMembers(groups({
    "Articles/episode/first.md": episodeHeader() + "# Reliable Team Workflows",
    "Articles/episode/second.md": `---\nsource: https://essay.example.org/separate-work\n---\n# A Separate Work About Team Structure`,
    "Articles/episode/source-notes.md": `---\nsource: ${episodeVideo}\noriginal_url: https://essay.example.org/separate-work\n---\n# Comparing sources\n来源：[原文](first.md)`,
  }), [["first.md"], ["second.md"], ["source-notes.md"]]);
});
test("multi-episode list declarations are not silently reduced to one matching video", () => {
  for (const declaration of [
    `episode: [${episodePage}, ${otherEpisodePage}]`,
    `episode:\n  - ${episodePage}\n  - ${otherEpisodePage}`,
  ]) {
    assertMembers(groups({
      "Articles/episode/article.md": episodeHeader() + "# Reliable Team Workflows",
      "Articles/episode/source-notes.md": `---\nsource: ${episodeVideo}\n${declaration}\n---\n# Comparing several episodes`,
    }), [["article.md"], ["source-notes.md"]]);
  }
});
test("publisher home, channel and playlist URLs cannot identify an episode transcript", () => {
  for (const page of [
    "https://podcast.example.org/", "https://podcast.example.org/episodes",
    "https://www.youtube.com/@example", "https://www.youtube.com/playlist?list=example",
  ]) {
    assertMembers(groups({
      "Articles/episode/article.md": episodeHeader(episodeVideo, page) + "# Reliable Team Workflows",
      "Articles/episode/transcript.md": `---\npost_url: ${page}\n---\n# An Unidentified Conversation With Example Guest`,
    }), [["article.md"], ["transcript.md"]]);
  }
});
test("an explicitly declared official transcript source corroborates its local copy", () => {
  const transcript = "https://publisher.example.org/transcripts/reliable-teams.md";
  assertMembers(groups({
    "Articles/episode/article.md": `---\nsource: ${episodeVideo}\nepisode: ${episodePage}\ntranscript_source: ${transcript}\n---\n# Reliable Team Workflows`,
    "Articles/episode/transcript.official.en.md": `---\nsource: ${transcript}\n---\n# A Conversation With Example Guest`,
  }), [["article.md", "transcript.official.en.md"]]);
});
test("a sidecar's sole declared episode page can corroborate its explicit local source", () => {
  assertMembers(groups({
    "Articles/episode/article.md": episodeHeader() + "# Reliable Team Workflows",
    "Articles/episode/source-notes.md": `---\npost_url: ${episodePage}\n---\n# Episode notes\n来源：[原文](article.md)`,
  }), [["article.md", "source-notes.md"]]);
});
test("unsupported sidecar source lists and objects cannot fall back to a single episode alias", () => {
  for (const declaration of [
    `source: [${episodeVideo}, ${otherEpisodeVideo}]`,
    `source:\n  - ${episodeVideo}\n  - ${otherEpisodeVideo}`,
    `source_url: {first: ${episodeVideo}, second: ${otherEpisodeVideo}}`,
    `source_url:\n  first: ${episodeVideo}\n  second: ${otherEpisodeVideo}`,
  ]) {
    assertMembers(groups({
      "Articles/episode/article.md": episodeHeader() + "# Reliable Team Workflows",
      "Articles/episode/source-notes.md": `---\n${declaration}\nepisode: ${episodePage}\n---\n# Comparing several episodes`,
    }), [["article.md"], ["source-notes.md"]]);
  }
});
console.log(`${count} automatic library grouping tests passed`);
