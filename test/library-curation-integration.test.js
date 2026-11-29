const assert = require("node:assert/strict");
const { fixture: deletionFixture, Plugin } = require("./library-deletion.test");
const { memory, client } = require("./library-curation.test");

function fixture(paths) {
  const f = deletionFixture(paths);
  f.stateDisk = memory();
  f.plugin.libraryCuration = client(f.stateDisk);
  f.plugin.app.workspace = { getLeavesOfType() { return []; } };
  const metadata = new Map();
  const add = f.add;
  let revision = 1;
  f.add = (path, text = "# Article") => {
    const fields = metadata.get(path);
    if (fields) {
      const block = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
      const prior = block ? block[1].split(/\r?\n/).filter(line => !Object.hasOwn(fields, /^([\w-]+):/.exec(line)?.[1])) : [];
      const values = Object.entries(fields).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
      text = `---\n${[...prior, ...values].join("\n")}\n---\n${block ? text.slice(block[0].length) : text}`;
    }
    const file = add(path, text);
    file.stat.mtime = ++revision;
    return file;
  };
  const getFileCache = f.plugin.app.metadataCache.getFileCache.bind(f.plugin.app.metadataCache);
  f.metadata = (path, frontmatter) => {
    metadata.set(path, frontmatter);
    if (f.files.has(path)) f.add(path, f.files.get(path).text);
  };
  f.plugin.app.metadataCache.getFileCache = file => ({
    ...getFileCache(file),
    frontmatter: { ...getFileCache(file)?.frontmatter, ...metadata.get(file.path) },
  });
  return f;
}

function researchFixture() {
  const base = "Articles/research/rci";
  const paths = ["reading-guide.md", "reading-guide.html", "paper.pdf", "P21_索引增量记录.md"].map(name => `${base}/${name}`);
  const f = fixture(paths);
  f.add(paths[0], "---\ntitle: 递归集体智能研究解读\narxiv_id: 2611.32606v1\n---\n# 递归集体智能研究解读\n\n原文：[本地 PDF](paper.pdf)\n\n这是一篇围绕递归集体智能论文的完整中文解读。");
  f.metadata(paths[0], { arxiv_id: "2611.32606v1", title: "递归集体智能研究解读" });
  f.add(paths[1], "<h1>递归集体智能研究解读</h1>");
  f.add(paths[3], `## P21 索引增量记录\n\n- **主题关联**：[[Articles/topics/agents|多智能体主题]]。\n- **来源**：[[${base}/reading-guide|归档解读]] · [[${base}/paper.pdf|本地 PDF]]。\n- **记录**：这是一篇论文的归档索引记录。`);
  return f;
}

async function run() {
  let count = 0;
  const test = async (name, fn) => { await fn(); console.log(`ok ${++count} - ${name}`); };
  await test("language-suffixed originals and translations form one card with Chinese preferred", async () => {
    for (const names of [["article.md", "article.zh-CN.md"], ["article.en.md", "article.zh-Hant-TW.md"], ["article.md", "article.pt-BR.md", "article.es-419.md"]]) {
      const f = fixture(names.map(name => `Articles/story/${name}`));
      const groups = await f.plugin.buildArticleLibraryGroups();
      assert.equal(groups.length, 1); assert.equal(groups[0].groupType, "directory");
      assert.equal(groups[0].files.length, names.length);
      const chinese = names.find(name => name.includes(".zh-"));
      if (chinese) {
        assert.equal(groups[0].bestVersion.name, chinese);
        assert.equal(groups[0].bestVersion.label, "中文版");
      }
    }
  });
  await test("notes, indexes, arbitrary dot suffixes and unrelated articles are never merged", async () => {
    for (const extra of ["README.md", "说明.md", "index.md", "another-topic.md", "article.notes.md", "article.en.readme.md", "article.zh-CN-notes.md"]) {
      const f = fixture(["article.md", "article.zh-CN.md", extra].map(name => `Articles/story/${name}`));
      const groups = f.plugin.collectArticleLibraryGroups();
      assert.equal(groups.length, 2, extra);
      const article = groups.find(g => g.files.some(file => file.name === "article.md"));
      assert.deepEqual(Array.from(article.files, file => file.name).sort(), ["article.md", "article.zh-CN.md"], extra);
      const independent = groups.find(g => g.files.some(file => file.name === extra));
      assert.equal(independent.files.length, 1, extra);
    }
  });
  await test("single localized Markdown pairs with its PDF; nested notes stay outside the core group", async () => {
    const f = fixture(["Articles/story/article.zh-CN.md", "Articles/story/article.zh-CN.pdf", "Articles/story/article.zh-CN.html"]);
    const groups = await f.plugin.buildArticleLibraryGroups();
    assert.equal(groups.length, 1); assert.equal(groups[0].groupType, "single-file");
    assert.equal(groups[0].files.length, 3);
    assert.equal(f.plugin.articleVersionLabel("article.zh-CN.pdf"), "中文 PDF");
    f.add("Articles/story/article.md"); f.add("Articles/story/docs/README.md");
    assert.equal(f.plugin.collectArticleLibraryGroups().length, 2);
  });
  await test("paper, reading guide, HTML and a local source index form one reading card", async () => {
    const f = researchFixture();
    f.add("Articles/topics/agents.md", "# 多智能体主题\n这是一份跨论文主题索引。");
    const groups = await f.plugin.buildArticleLibraryGroups();
    assert.equal(groups.length, 2, "the cross-directory topic must not be absorbed");
    const article = groups.find(g => g.files.some(file => file.path === f.paths[0]));
    assert.deepEqual(Array.from(article.files, file => file.path).sort(), [...f.paths].sort());
    assert.equal(article.groupType, "directory");
    assert.equal(article.bestVersion.path, f.paths[0], "the index must never become the preferred reader");
    assert.equal(article.title, "递归集体智能研究解读");
    assert.ok(groups.find(g => g.files.length === 1 && g.files[0].path === "Articles/topics/agents.md"));
  });
  await test("two own paper identities and their shared index remain three separate reading objects", async () => {
    const f = fixture(["Articles/papers/alpha.md", "Articles/papers/alpha.pdf", "Articles/papers/beta.md", "Articles/papers/beta.pdf", "Articles/papers/index.md"]);
    f.metadata(f.paths[0], { arxiv_id: "2611.10001" });
    f.metadata(f.paths[2], { arxiv_id: "2611.10002" });
    f.add(f.paths[0], "# Alpha\n\n原文：[本地 PDF](alpha.pdf)");
    f.add(f.paths[2], "# Beta\n\n原文：[本地 PDF](beta.pdf)");
    f.add(f.paths[4], "# 两篇论文总索引\n\n来源：[论文 A](alpha.md) · [论文 B](beta.md)");
    const groups = await f.plugin.buildArticleLibraryGroups();
    assert.equal(groups.length, 3);
    const sets = Array.from(groups, g => Array.from(g.files, file => file.name).sort().join("|")).sort();
    assert.deepEqual(sets, ["alpha.md|alpha.pdf", "beta.md|beta.pdf", "index.md"]);
  });
  await test("ordinary citations and cross-directory source links do not propagate membership", async () => {
    const f = researchFixture();
    const citation = "Articles/research/rci/another-article.md";
    f.add(citation, "# 另一篇独立文章\n\n这里讨论不同问题。参考资料：[相关研究](reading-guide.md)。");
    const remote = "Articles/elsewhere/reference.md";
    f.add(remote, `# 跨目录资料索引\n\n来源：[[${f.paths[0]}|归档解读]]`);
    const groups = await f.plugin.buildArticleLibraryGroups();
    assert.equal(groups.length, 3);
    for (const path of [citation, remote]) assert.equal(groups.find(g => g.files.some(file => file.path === path)).files.length, 1);
  });
  await test("different explicit identities override a matching article language filename family", async () => {
    const f = fixture(["Articles/story/article.md", "Articles/story/article.zh-CN.md"]);
    f.metadata(f.paths[0], { arxiv_id: "2611.10001" });
    f.metadata(f.paths[1], { arxiv_id: "2611.10002" });
    const groups = await f.plugin.buildArticleLibraryGroups();
    assert.equal(groups.length, 2); assert.ok(groups.every(g => g.files.length === 1));
  });
  await test("current source text overrides stale metadata when identities change or disappear", async () => {
    const f = fixture(["Articles/story/original.md", "Articles/story/another.md"]);
    f.add(f.paths[0], "---\narxiv_id: 2611.10001\n---\n# Original work");
    f.add(f.paths[1], "---\narxiv_id: 2611.10002\n---\n# Another work");
    const getFileCache = f.plugin.app.metadataCache.getFileCache;
    f.plugin.app.metadataCache.getFileCache = file => ({
      ...getFileCache(file), frontmatter: { ...getFileCache(file)?.frontmatter, arxiv_id: "2611.10001" },
    });
    let groups = await f.plugin.buildArticleLibraryGroups();
    assert.equal(groups.length, 2, "stale cache must not replace a changed own paper ID");
    f.add(f.paths[1], "# Unrelated article without a paper identity\nThis article has no source association.");
    groups = await f.plugin.buildArticleLibraryGroups();
    assert.equal(groups.length, 2, "stale cache must not restore a removed own paper ID");
  });
  await test("same filenames in different child folders do not collapse into one group", async () => {
    const f = fixture(["Articles/research/alpha/article.md", "Articles/research/alpha/article.zh-CN.md", "Articles/research/beta/article.md", "Articles/research/beta/article.zh-CN.md"]);
    const groups = await f.plugin.buildArticleLibraryGroups();
    assert.equal(groups.length, 2);
    for (const group of groups) {
      assert.equal(group.files.length, 2);
      assert.equal(new Set(group.files.map(file => file.path.slice(0, file.path.lastIndexOf("/")))).size, 1);
    }
  });
  await test("research groups preserve hidden members, favorite cancellation and source-specific deletion protection", async () => {
    const f = researchFixture();
    const before = (await f.plugin.buildArticleLibraryGroups())[0];
    await f.plugin.setLibraryFavorite(before.id, true);
    f.record(f.paths[0], "Records/guide.md"); f.record(f.paths[3], "Records/index.md");
    await f.plugin.saveIndex({ sources: {
      [f.paths[0]]: { reading_note_path: "Records/guide.md", annotation_count: 2 },
      [f.paths[3]]: { reading_note_path: "Records/index.md", annotation_count: 1 },
    } });
    await f.plugin.setLibraryHidden([f.paths[3]], true, before.id);
    f.add("Articles/research/rci/README.md", "# Capture instructions\nThis file is unrelated to the paper.");
    const group = (await f.plugin.buildArticleLibraryGroups()).find(g => g.files.some(file => file.path === f.paths[0]));
    assert.equal(group.id, before.id, "hidden index and unrelated additions must not change identity");
    assert.equal(group.files.length, 3); assert.ok(group.favorite); assert.equal(group.stats.annotationCount, 2);
    await assert.rejects(f.plugin.prepareLibraryDeletion(group.id, f.paths[0]), /已有阅读记录/);
    const plan = await f.plugin.prepareLibraryDeletion(group.id);
    assert.deepEqual([...plan.sourcePaths].sort(), f.paths.slice(0, 3).sort());
    assert.deepEqual([...plan.recordPaths], ["Records/guide.md"]);
    await f.plugin.setLibraryFavorite(group.id, false);
    f.plugin.libraryCuration = client(f.stateDisk); await f.plugin.libraryCuration.reload();
    const restarted = (await f.plugin.buildArticleLibraryGroups()).find(g => g.id === group.id);
    assert.ok(!restarted.favorite); assert.equal(restarted.files.length, 3);
    await f.plugin.setLibraryHidden([f.paths[3]], false);
    const restored = (await f.plugin.buildArticleLibraryGroups()).find(g => g.id === group.id);
    assert.equal(restored.files.length, 4); assert.ok(!restored.favorite);
    assert.equal(restored.stats.annotationCount, 3); assert.ok(f.files.has("Records/index.md"));
  });
  await test("changed source evidence invalidates an already previewed group deletion", async () => {
    const f = researchFixture();
    const group = (await f.plugin.buildArticleLibraryGroups())[0];
    const plan = await f.plugin.prepareLibraryDeletion(group.id);
    f.add(f.paths[3], "# Independent index\nNo source relationship remains.");
    await assert.rejects(f.plugin.executeLibraryDeletion(plan), /变化/);
    assert.equal(f.trashed.length, 0);
    assert.equal(f.plugin.collectArticleLibraryGroups().length, 2);
  });
  await test("merging language versions retains favorites, hidden paths and reading records", async () => {
    const f = fixture(["Articles/story/article.md", "Articles/story/article.zh-CN.md"]);
    const recognize = f.plugin.isCanonicalArticleVersionName;
    f.plugin.isCanonicalArticleVersionName = name => name === "article.md";
    const before = await f.plugin.buildArticleLibraryGroups();
    assert.equal(before.length, 2);
    await f.plugin.setLibraryFavorite(before.find(g => g.groupPath === f.paths[1]).id, true);
    await f.plugin.setLibraryHidden([f.paths[0]], true, before.find(g => g.groupPath === f.paths[0]).id);
    f.record(f.paths[1]);
    await f.plugin.saveIndex({ sources: { [f.paths[1]]: { reading_note_path: "Records/note.md", annotation_count: 2 } } });
    f.plugin.isCanonicalArticleVersionName = recognize;
    const after = await f.plugin.buildArticleLibraryGroups();
    assert.equal(after.length, 1); assert.ok(after[0].favorite);
    assert.equal(after[0].files.length, 1); assert.equal(after[0].files[0].path, f.paths[1]);
    assert.equal(after[0].stats.annotationCount, 2); assert.ok(f.files.has("Records/note.md"));
    await f.plugin.setLibraryHidden([f.paths[0]], false);
    const restored = await f.plugin.buildArticleLibraryGroups();
    assert.equal(restored.length, 1); assert.equal(restored[0].files.length, 2); assert.ok(restored[0].favorite);
  });
  await test("deferred Obsidian tabs do not prevent live views from refreshing", async () => {
    const f = fixture(); let renders = 0;
    const deferred = { view: {} }, live = { view: { async render() { renders++; } } };
    f.plugin.app.workspace.getLeavesOfType = () => [deferred, live];
    const group = (await f.plugin.buildArticleLibraryGroups())[0];
    await f.plugin.setLibraryFavorite(group.id, true);
    assert.equal(renders, 1); assert.equal(live.view.groups[0].favorite, true);
    assert.equal(deferred.view.groups, undefined);
  });
  await test("hiding one version preserves grouping and recalculates best version/summary/stats", async () => {
    const f = fixture(["Articles/story/article.md", "Articles/story/article_zh.md", "Articles/story/article.pdf", "Articles/story/article.html"]);
    f.add(f.paths[0], "# Visible original\nOriginal body remains readable.");
    f.add(f.paths[1], "# Hidden translation\nDo not expose hidden summary.");
    f.record(f.paths[1]);
    await f.plugin.saveIndex({ sources: { [f.paths[1]]: { reading_note_path: "Records/note.md", annotation_count: 3 } } });
    const before = (await f.plugin.buildArticleLibraryGroups())[0];
    assert.equal(before.bestVersion.path, f.paths[1]); assert.equal(before.stats.annotationCount, 3);
    await f.plugin.setLibraryHidden([f.paths[1]], true, before.id);
    const after = (await f.plugin.buildArticleLibraryGroups())[0];
    assert.equal(after.id, before.id); assert.equal(after.files.length, 3);
    assert.equal(after.bestVersion.path, f.paths[0]); assert.equal(after.stats.annotationCount, 0);
    assert.equal(after.title, "Visible original"); assert.ok(!after.snippet.includes("hidden summary"));
    assert.ok(f.files.has(f.paths[1])); assert.ok(f.files.has("Records/note.md"));
  });
  await test("single-file group with PDF retains ID when the anchor Markdown is hidden", async () => {
    const f = fixture(); const before = (await f.plugin.buildArticleLibraryGroups())[0];
    await f.plugin.setLibraryHidden([f.paths[0]], true, before.id);
    const after = (await f.plugin.buildArticleLibraryGroups())[0];
    assert.equal(before.id, after.id); assert.equal(after.groupPath, f.paths[1]);
    assert.equal(after.bestVersion.kind, "pdf"); assert.equal(after.files.length, 1);
  });
  await test("all hidden groups vanish from snapshots and return with original favorite", async () => {
    const f = fixture(); const g = (await f.plugin.buildArticleLibraryGroups())[0];
    await f.plugin.setLibraryFavorite(g.id, true);
    const snapshot = f.plugin.getArticleLibrarySnapshot();
    await f.plugin.setLibraryHidden(f.paths, true, g.id);
    assert.equal((await f.plugin.buildArticleLibraryGroups()).length, 0);
    f.plugin.articleLibrarySnapshot = snapshot;
    assert.equal(f.plugin.getArticleLibrarySnapshot().length, 0, "old cached cards must not flash");
    f.plugin.libraryCuration = client(f.stateDisk); await f.plugin.libraryCuration.reload();
    await f.plugin.setLibraryHidden([f.paths[0]], false);
    const restored = (await f.plugin.buildArticleLibraryGroups())[0];
    assert.ok(restored.favorite); assert.equal(restored.files.length, 1);
  });
  await test("new file revives a previously all-hidden group without exposing hidden members", async () => {
    const f = fixture(["Articles/story/article.md", "Articles/story/article_zh.md"]);
    const g = (await f.plugin.buildArticleLibraryGroups())[0];
    await f.plugin.setLibraryFavorite(g.id, true); await f.plugin.setLibraryHidden(f.paths, true, g.id);
    const extra = "Articles/story/article_enriched.md"; f.add(extra);
    const revived = (await f.plugin.buildArticleLibraryGroups())[0];
    assert.equal(revived.files.length, 1); assert.equal(revived.files[0].path, extra); assert.ok(revived.favorite);
  });
  await test("delete plan only includes visible versions and their own records", async () => {
    const f = fixture(); f.record(f.paths[0], "Records/hidden.md"); f.record(f.paths[1], "Records/visible.md");
    await f.plugin.saveIndex({ sources: {
      [f.paths[0]]: { reading_note_path: "Records/hidden.md", annotation_count: 2 },
      [f.paths[1]]: { reading_note_path: "Records/visible.md", annotation_count: 1 },
    } });
    const g = (await f.plugin.buildArticleLibraryGroups())[0];
    await f.plugin.setLibraryHidden([f.paths[0]], true, g.id);
    await assert.rejects(f.plugin.prepareLibraryDeletion(g.id, f.paths[0]), /变化/);
    const plan = await f.plugin.prepareLibraryDeletion(g.id);
    assert.equal(plan.hiddenCount, 1); assert.equal(plan.sourcePaths.length, 1); assert.equal(plan.recordPaths[0], "Records/visible.md");
    await f.plugin.executeLibraryDeletion(plan);
    assert.ok(f.files.has(f.paths[0])); assert.ok(f.files.has("Records/hidden.md"));
    assert.ok(JSON.parse(f.files.get(f.plugin.indexPath()).text).sources[f.paths[0]]);
    assert.equal(f.trashed.length, 2);
  });
  await test("hidden-state change after delete preview invalidates the operation", async () => {
    const f = fixture(); const g = (await f.plugin.buildArticleLibraryGroups())[0];
    const plan = await f.plugin.prepareLibraryDeletion(g.id);
    await f.plugin.setLibraryHidden([f.paths[0]], true, g.id);
    await assert.rejects(f.plugin.executeLibraryDeletion(plan), /变化/); assert.equal(f.trashed.length, 0);
  });
  await test("favorite filter combines with source, progress and search; unstar removes card", async () => {
    const f = fixture(["Articles/alpha.md", "Articles/beta.md"]);
    let groups = await f.plugin.buildArticleLibraryGroups();
    await f.plugin.setLibraryFavorite(groups[0].id, true); groups = await f.plugin.buildArticleLibraryGroups();
    const view = Object.create(Plugin.LibraryView.prototype);
    Object.assign(view, { groups, stateFilter: "favorite", sourceFilter: "all", progressFilter: "unread", query: "", sortMode: "mtime-desc" });
    assert.equal(view.visibleGroups().length, 1); assert.equal(view.stateOptions().find(o => o[0] === "favorite")[2], 1);
    view.query = "missing"; assert.equal(view.visibleGroups().length, 0); view.query = "";
    view.sourceFilter = "other"; assert.equal(view.visibleGroups().length, 0); view.sourceFilter = "all";
    await f.plugin.setLibraryFavorite(groups[0].id, false); view.groups = await f.plugin.buildArticleLibraryGroups();
    assert.equal(view.visibleGroups().length, 0);
  });
  await test("unrelated same-directory articles stay independent and hidden records remain readable", async () => {
    const f = fixture(["Articles/folder/one.md", "Articles/folder/two.md"]);
    const g = (await f.plugin.buildArticleLibraryGroups()).find(g => g.files[0].path === f.paths[0]);
    f.record(f.paths[0]); await f.plugin.setLibraryHidden([f.paths[0]], true, g.id);
    const groups = await f.plugin.buildArticleLibraryGroups();
    assert.equal(groups.length, 1); assert.equal(groups[0].files[0].path, f.paths[1]);
    assert.ok(await f.plugin.readText("Records/note.md"));
  });
  await test("restoring excluded files does not bypass directory exclusion", async () => {
    const f = fixture(); const g = (await f.plugin.buildArticleLibraryGroups())[0];
    await f.plugin.setLibraryHidden(f.paths, true, g.id);
    f.plugin.settings.articleLibraryExcludeRoots += "\nArticles/story";
    await f.plugin.setLibraryHidden(f.paths, false);
    assert.equal((await f.plugin.buildArticleLibraryGroups()).length, 0);
    assert.equal(f.plugin.libraryCuration.hiddenFiles().length, 0);
  });
  await test("state corruption never returns a stale unhidden startup snapshot", async () => {
    const f = fixture(); await f.plugin.buildArticleLibraryGroups();
    await f.plugin.libraryCuration.setHidden([f.paths[0]], true);
    f.stateDisk.files.set(f.plugin.libraryCuration.root + "/broken.json", "{");
    await assert.rejects(f.plugin.libraryCuration.reload());
    assert.equal(f.plugin.getArticleLibrarySnapshot().length, 0);
    await assert.rejects(f.plugin.buildArticleLibraryGroups());
  });
  console.log(`${count} library curation integration tests passed`);
}
run().catch(error => { console.error(error); process.exitCode = 1; });
