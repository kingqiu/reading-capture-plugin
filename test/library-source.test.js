const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { fixture } = require("./library-deletion.test");
let pdfFactory;
const context = {
  module: { exports: {} }, console, setTimeout, clearTimeout, Uint8Array,
  require(name) {
    if (name === "./english-reading") return { renderEntry: async () => {} };
    if (name === "obsidian") return {
      ItemView: class {}, Plugin: class {}, PluginSettingTab: class {}, Modal: class {},
      loadPdfJs: async () => ({ getDocument: options => pdfFactory(options) }),
      normalizePath: value => value,
    };
    return require(name.startsWith("./") ? `../plugin/${name.slice(2)}` : name);
  },
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../plugin/main.js"), "utf8"), context);
const readSource = context.module.exports.prototype.readLibraryGroupingSource;
async function run() {
  let count = 0;
  const test = async (name, fn) => { await fn(); console.log(`ok ${++count} - ${name}`); };
  await test("PDF evidence uses two pages, preserves lines, disables evaluation and releases resources", async () => {
    const f = fixture(); let destroyed = 0, cleaned = 0; const pages = [];
    f.plugin.app.vault.adapter = { readBinary: async () => new Uint8Array([1, 2]).buffer };
    pdfFactory = options => {
      assert.equal(options.isEvalSupported, false);
      assert.equal(options.disableFontFace, true);
      assert.deepEqual([...options.data], [1, 2]);
      return { destroy: async () => { destroyed++; }, promise: Promise.resolve({
        numPages: 200,
        getMetadata: async () => ({ info: { Title: "An identifiable research paper" } }),
        getPage: async n => {
          pages.push(n);
          return { getTextContent: async () => ({ items: [{ str: `Page ${n}`, hasEOL: true }, { str: "Title" }] }), cleanup: () => { cleaned++; } };
        },
      }) };
    };
    const source = await readSource.call(f.plugin, f.files.get(f.paths[1]).file);
    assert.deepEqual(pages, [1, 2]); assert.equal(cleaned, 2); assert.equal(destroyed, 1);
    assert.match(source.text, /Page 1\nTitle/); assert.match(source.text, /\f/);
    assert.equal(source.metadata.pdfTitle, "An identifiable research paper");
  });
  await test("failed PDF text extraction still destroys the loading task", async () => {
    const f = fixture(); let destroyed = false;
    f.plugin.app.vault.adapter = { readBinary: async () => new ArrayBuffer(0) };
    pdfFactory = () => ({ destroy: async () => { destroyed = true; }, promise: Promise.reject(new Error("damaged PDF")) });
    await assert.rejects(readSource.call(f.plugin, f.files.get(f.paths[1]).file), /damaged PDF/);
    assert.equal(destroyed, true);
  });
  await test("a stalled PDF load times out and releases its worker", async () => {
    const f = fixture(); let destroyed = false;
    f.plugin.app.vault.adapter = { readBinary: async () => new ArrayBuffer(0) };
    pdfFactory = () => ({ destroy: async () => { destroyed = true; }, promise: new Promise(() => {}) });
    await assert.rejects(readSource.call(f.plugin, f.files.get(f.paths[1]).file, 10), /超时/);
    assert.equal(destroyed, true);
  });
  await test("a stalled binary read times out before a worker can be created", async () => {
    const f = fixture(); let created = false;
    f.plugin.app.vault.adapter = { readBinary: () => new Promise(() => {}) };
    pdfFactory = () => { created = true; throw new Error("unexpected"); };
    await assert.rejects(readSource.call(f.plugin, f.files.get(f.paths[1]).file, 10), /超时/);
    assert.equal(created, false);
  });
  await test("missing PDF reading support is a retryable failure, not an empty successful read", async () => {
    const f = fixture(); f.plugin.app.vault.adapter = {};
    await assert.rejects(readSource.call(f.plugin, f.files.get(f.paths[1]).file), /暂不可用/);
  });
  await test("HTML and PDF evidence is cached and invalidated when the attachment changes", async () => {
    const f = fixture(["Articles/story/article.md", "Articles/story/source.pdf", "Articles/story/raw.html"]);
    f.add(f.paths[0], "---\narxiv: 1234.56789\n---\n# A research paper");
    f.add(f.paths[2], '<html><head><meta name="citation_arxiv_id" content="1234.56789"></head></html>');
    let reads = 0;
    const original = f.plugin.readLibraryGroupingSource.bind(f.plugin);
    f.plugin.readLibraryGroupingSource = async file => {
      reads++;
      if (file.path.endsWith(".pdf")) return { text: "arXiv:1234.56789v1\nA research paper", metadata: {} };
      return original(file);
    };
    await f.plugin.prepareLibraryGrouping(); assert.equal(reads, 3);
    assert.equal(f.plugin.collectArticleLibraryGroups().length, 1);
    await f.plugin.prepareLibraryGrouping(); assert.equal(reads, 3);
    f.files.get(f.paths[1]).file.stat.mtime++;
    await f.plugin.prepareLibraryGrouping(); assert.equal(reads, 4);
  });
  await test("an unreadable PDF does not discard healthy articles and reports the failed attachment", async () => {
    const f = fixture();
    const original = f.plugin.readLibraryGroupingSource.bind(f.plugin);
    f.plugin.readLibraryGroupingSource = async file => {
      if (file.path.endsWith(".pdf")) throw new Error("encrypted PDF");
      return original(file);
    };
    await f.plugin.prepareLibraryGrouping();
    assert.equal(f.plugin.collectArticleLibraryGroups().flatMap(g => g.files).length, 2);
    assert.equal(f.plugin.libraryGroupingReadErrors.length, 1);
    assert.equal(f.plugin.libraryGroupingReadErrors[0].path, f.paths[1]);
    assert.equal(f.plugin.collectArticleLibraryGroups().length, 2);
    const plan = await f.plan(f.paths[0]);
    assert.deepEqual([...plan.sourcePaths], [f.paths[0]]);
    f.plugin.readLibraryGroupingSource = original;
    await f.plugin.prepareLibraryGrouping();
    assert.equal(f.plugin.libraryGroupingReadErrors.length, 0);
    assert.equal(f.plugin.libraryGroupingDescriptors.get(f.paths[1]).readError, "");
  });
  await test("persisted evidence avoids rereading unchanged sources after a reload", async () => {
    let saved = "";
    const adapter = { read: async () => saved, write: async (_path, value) => { saved = value; } };
    const first = fixture(["Articles/article.md"]);
    first.plugin.manifest = { dir: ".obsidian/plugins/reading-capture" };
    first.plugin.app.vault.adapter = adapter;
    await first.plugin.prepareLibraryGrouping();
    assert.equal(JSON.parse(saved).version, 4);
    const second = fixture(["Articles/article.md"]);
    second.plugin.manifest = first.plugin.manifest;
    second.plugin.app.vault.adapter = adapter;
    second.plugin.readLibraryGroupingSource = async () => { throw new Error("unexpected reread"); };
    await second.plugin.prepareLibraryGrouping();
    assert.equal(second.plugin.libraryGroupingDescriptors.size, 1);
  });
  await test("older cached identities are rebuilt so episode aliases can join their transcript", async () => {
    let saved = "";
    const adapter = { read: async () => saved, write: async (_path, value) => { saved = value; } };
    const create = () => {
      const f = fixture(["Articles/episode/article.md", "Articles/episode/transcript.md"]);
      f.add(f.paths[0], "---\nsource: https://www.youtube.com/watch?v=ExampleA001\nepisode: https://podcast.example.org/p/reliable-teams\n---\n# Reliable Teams");
      f.add(f.paths[1], "---\npost_url: https://podcast.example.org/p/reliable-teams\n---\n# An Official Episode Transcript");
      f.plugin.manifest = { dir: ".obsidian/plugins/reading-capture" };
      f.plugin.app.vault.adapter = adapter;
      return f;
    };
    const first = create();
    await first.plugin.prepareLibraryGrouping();
    const stale = JSON.parse(saved);
    const transcript = stale.entries.find(([file]) => file.endsWith("/transcript.md"))[1].value;
    transcript.identities = {}; transcript.programIdentities = {}; transcript.reliableUrls = [];
    for (const version of [2, 3]) {
      saved = JSON.stringify({ ...stale, version });
      const second = create();
      let reads = 0;
      const read = second.plugin.readLibraryGroupingSource.bind(second.plugin);
      second.plugin.readLibraryGroupingSource = async file => { reads++; return read(file); };
      await second.plugin.prepareLibraryGrouping();
      assert.equal(reads, 2, `cache version ${version} must be rebuilt`);
      assert.equal(JSON.parse(saved).version, 4);
      const groups = second.plugin.collectArticleLibraryGroups();
      assert.equal(groups.length, 1);
      assert.equal(groups[0].files.length, 2);
    }
  });
  await test("startup skips old cards until the current grouping has been built", async () => {
    const f = fixture(["Articles/story/article.md"]);
    await f.plugin.buildArticleLibraryGroups();
    const snapshot = f.plugin.getArticleLibrarySnapshot();
    assert.equal(snapshot.length, 1);
    assert.equal(snapshot[0].groupingVersion, 4);
    f.plugin.articleLibrarySnapshot = snapshot.map(card => ({ ...card, groupingVersion: 3 }));
    assert.equal(f.plugin.getArticleLibrarySnapshot().length, 0);
  });
  console.log(`${count} library source tests passed`);
}
run().catch(error => { console.error(error); process.exitCode = 1; });
