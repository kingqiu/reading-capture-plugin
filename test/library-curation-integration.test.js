const assert = require("node:assert/strict");
const { fixture: deletionFixture, Plugin } = require("./library-deletion.test");
const { memory, client } = require("./library-curation.test");

function fixture(paths) {
  const f = deletionFixture(paths);
  f.stateDisk = memory();
  f.plugin.libraryCuration = client(f.stateDisk);
  f.plugin.app.workspace = { getLeavesOfType() { return []; } };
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
      assert.equal(groups.length, 3, extra);
      assert.ok(groups.every(g => g.groupType === "single-file" && g.files.length === 1), extra);
    }
  });
  await test("single localized Markdown pairs with its PDF; nested notes prevent directory merging", async () => {
    const f = fixture(["Articles/story/article.zh-CN.md", "Articles/story/article.zh-CN.pdf", "Articles/story/article.zh-CN.html"]);
    const groups = await f.plugin.buildArticleLibraryGroups();
    assert.equal(groups.length, 1); assert.equal(groups[0].groupType, "single-file");
    assert.equal(groups[0].files.length, 3);
    assert.equal(f.plugin.articleVersionLabel("article.zh-CN.pdf"), "中文 PDF");
    f.add("Articles/story/article.md"); f.add("Articles/story/docs/README.md");
    assert.equal(f.plugin.collectArticleLibraryGroups().length, 3);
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
