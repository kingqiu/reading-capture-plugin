const assert = require("node:assert/strict");
const { LibraryCuration, STATE_ROOT } = require("../plugin/library-curation");

function memory() {
  const files = new Map(), folders = new Set();
  return {
    files, folders,
    async exists(path) { return files.has(path) || folders.has(path); },
    async list(path) { return { files: [...files.keys()].filter(p => p.startsWith(path + "/")), folders: [] }; },
    async read(path) { if (!files.has(path)) throw Error("missing file"); return files.get(path); },
    async write(path, value) { files.set(path, value); },
    async mkdir(path) { folders.add(path); },
  };
}
const group = (paths, id = "directory:Articles/story") => ({ id, files: paths.map(path => ({ path })) });
const paths = ["Articles/story/article.md", "Articles/story/article_zh.md", "Articles/story/article.pdf"];
let clock = 1000, serial = 0;
const client = adapter => new LibraryCuration(adapter, { clock: () => ++clock, uuid: () => `op-${++serial}` });
function sync(a, b) { for (const [p, value] of a.files) b.files.set(p, value); for (const p of a.folders) b.folders.add(p); }

async function run() {
  let count = 0;
  const test = async (name, fn) => { await fn(); console.log(`ok ${++count} - ${name}`); };
  await test("no side effects until first choice; hidden state survives fresh instances", async () => {
    const disk = memory(), a = client(disk); await a.reload();
    assert.equal(disk.files.size, 0); await a.setHidden([paths[0]], true);
    assert.equal(a.hidden(paths[0]), true); assert.equal(a.hidden(paths[1]), false);
    const b = client(disk); await b.reload(); assert.equal(b.hidden(paths[0]), true);
    await b.setHidden([paths[0]], false); await a.reload(); assert.equal(a.hidden(paths[0]), false);
    assert.equal(disk.files.size, 2, "unhide is a durable tombstone, not deleted history");
  });
  await test("favorite and hidden are independent; all hidden does not cancel favorite", async () => {
    const a = client(memory()), g = group(paths);
    await a.setFavorite(g, true); await a.setHidden(paths, true);
    assert.ok(a.favorite(g)); assert.equal(a.hiddenFiles().length, 3);
    await a.setHidden([paths[0]], false); assert.ok(a.favorite(g));
    await a.setFavorite(g, false); assert.equal(a.favorite(g), false); assert.ok(a.hidden(paths[1]));
  });
  await test("new versions inherit group favorite; separate same-title copies do not", async () => {
    const a = client(memory()); await a.setFavorite(group(paths.slice(0, 1)), true);
    await a.reconcile([group(paths)]);
    assert.ok(a.favorite(group([paths[1]], `single-file:${paths[1]}`)));
    assert.equal(a.favorite(group(["Articles/copy/article.md"], "directory:Articles/copy")), false);
    assert.equal(a.hidden(paths[1]), false);
  });
  await test("split groups inherit favorites; merging with a nonfavorite is favorite", async () => {
    const a = client(memory()); await a.setFavorite(group(paths), true);
    const first = group([paths[0]], `single-file:${paths[0]}`), second = group(paths.slice(1), "directory:Articles/second");
    assert.ok(a.favorite(first)); assert.ok(a.favorite(second));
    await a.setFavorite(first, false);
    assert.equal(a.favorite(first), false); assert.ok(a.favorite(second));
    assert.ok(a.favorite(group(paths, "directory:Articles/merged")));
  });
  await test("different-device changes merge in either arrival order", async () => {
    const da = memory(), db = memory(), a = client(da), b = client(db);
    await a.setFavorite(group(paths), true); await b.setHidden([paths[1]], true);
    sync(da, db); sync(db, da); await Promise.all([a.reload(), b.reload()]);
    for (const c of [a, b]) { assert.ok(c.favorite(group(paths))); assert.ok(c.hidden(paths[1])); }
    assert.equal(a.revision(), b.revision());
  });
  await test("merging a later-unstarred group with a favorite retains favorite through a later split", async () => {
    const a = client(memory());
    const left = group([paths[0]], "directory:Articles/left"), right = group([paths[1]], "directory:Articles/right");
    await a.setFavorite(left, true); await a.setFavorite(right, false);
    const merged = group(paths.slice(0, 2), right.id);
    assert.ok(a.favorite(merged)); await a.reconcile([merged]);
    assert.ok(a.favorite(left)); assert.ok(a.favorite(right));
    await a.setFavorite(merged, false); assert.equal(a.favorite(merged), false);
  });
  await test("offline cancellation beats old favorite and a late inherited version", async () => {
    const da = memory(), db = memory(), a = client(da), b = client(db);
    await a.setFavorite(group(paths.slice(0, 1)), true); sync(da, db); await b.reload();
    await a.setFavorite(group(paths.slice(0, 1)), false);
    await b.reconcile([group(paths)]); // Offline B still sees the old favorite.
    sync(db, da); sync(da, db); await Promise.all([a.reload(), b.reload()]);
    for (const c of [a, b]) assert.equal(c.favorite(group(paths)), false);
    sync(db, da); await a.reload(); assert.equal(a.favorite(group(paths)), false);
  });
  await test("same item last operation wins, including deterministic timestamp ties", async () => {
    const da = memory(), db = memory(), a = client(da), b = client(db);
    await a.setHidden([paths[0]], true); sync(da, db); await b.reload();
    await b.setHidden([paths[0]], false); sync(db, da); await a.reload();
    assert.equal(a.hidden(paths[0]), false);
    const third = client(memory());
    const ops = [...a.operations.values()]; const tie = { ...ops[0], id: "zzzz", time: ops[1].time, value: true };
    for (const op of [tie, ...ops].reverse()) { third.adapter.folders.add(STATE_ROOT); third.adapter.files.set(`${STATE_ROOT}/${op.id}.json`, JSON.stringify(op)); }
    await third.reload(); assert.ok(third.hidden(paths[0]));
  });
  await test("file rename and directory moves preserve hidden/favorite on every device", async () => {
    const da = memory(), db = memory(), a = client(da), b = client(db);
    await a.setFavorite(group(paths), true); await a.setHidden([paths[0]], true); sync(da, db); await b.reload();
    await a.move("Articles/story", "Articles/moved", paths, [group(paths)]);
    const moved = paths.map(p => p.replace("story", "moved"));
    sync(da, db); await b.reload();
    for (const c of [a, b]) { assert.ok(c.hidden(moved[0])); assert.equal(c.hidden(paths[0]), false); assert.ok(c.favorite(group(moved, "directory:Articles/moved"))); }
    await b.move(moved[0], "Articles/moved/renamed.md", [moved[0]], [group(moved, "directory:Articles/moved")]);
    assert.ok(b.hidden("Articles/moved/renamed.md"));
    assert.ok(b.favorite(group(["Articles/moved/renamed.md"], "single-file:Articles/moved/renamed.md")));
  });
  await test("offline operation on old path follows known file identity after rename", async () => {
    const da = memory(), db = memory(), a = client(da), b = client(db);
    await a.setHidden([paths[0]], true); sync(da, db); await b.reload();
    await a.move(paths[0], "Articles/new-name.md", [paths[0]]);
    await b.setHidden([paths[0]], false); sync(db, da); await a.reload();
    assert.equal(a.hidden("Articles/new-name.md"), false);
    assert.equal(a.byPath.has(paths[0]), false);
  });
  await test("reusing an old filename does not hide the moved file or inherit its state", async () => {
    const a = client(memory()); await a.setHidden([paths[0]], true);
    await a.move(paths[0], "Articles/new.md", [paths[0]]);
    assert.equal(a.hidden(paths[0]), false);
    await a.setHidden([paths[0]], true); await a.setHidden([paths[0]], false);
    assert.ok(a.hidden("Articles/new.md")); assert.equal(a.hidden(paths[0]), false);
  });
  await test("corrupt state fails closed and cannot overwrite earlier choices", async () => {
    const disk = memory(), a = client(disk); await a.setHidden([paths[0]], true);
    disk.files.set(`${STATE_ROOT}/broken.json`, "{");
    await assert.rejects(a.reload()); await assert.rejects(a.setHidden([paths[0]], false));
    assert.ok(a.hidden(paths[0])); assert.equal(disk.files.size, 2);
    disk.files.delete(`${STATE_ROOT}/broken.json`); await a.reload(); assert.equal(a.error, null);
  });
  await test("failed writes do not announce state changes and serialize concurrent actions", async () => {
    const disk = memory(), a = client(disk); const write = disk.write;
    disk.write = async () => { throw Error("disk full"); };
    await assert.rejects(a.setHidden([paths[0]], true), /disk full/); assert.equal(a.hidden(paths[0]), false);
    disk.write = write;
    await Promise.all([a.setHidden([paths[0]], true), a.setHidden([paths[0]], false), a.setFavorite(group(paths), true)]);
    assert.equal(a.hidden(paths[0]), false); assert.ok(a.favorite(group(paths)));
  });
  await test("Obsidian folder and child rename notifications preserve one identity", async () => {
    const disk = memory(), a = client(disk), b = client(disk);
    const old = "Articles/story/article.md", next = "Articles/moved/article.md";
    await a.setFavorite(group([old]), true); await a.setHidden([old], true);
    await a.move("Articles/story", "Articles/moved", [old], [group([old])]);
    const count = a.operations.size;
    await a.move(old, next, [old], [group([old])]);
    assert.equal(a.operations.size, count, "child event is already represented by folder move");
    assert.ok(a.hidden(next)); assert.ok(a.favorite(group([next])));
    await b.reload(); assert.ok(b.hidden(next)); assert.ok(b.favorite(group([next])));
    assert.equal(a.files.size, 1);
  });
  await test("invalid paths and conflicting copies are rejected", async () => {
    const disk = memory(), a = client(disk); await assert.rejects(a.setHidden(["../outside.md"], true));
    await a.setHidden([paths[0]], true); const op = [...a.operations.values()][0];
    disk.files.set(`${STATE_ROOT}/conflicted-copy.json`, JSON.stringify({ ...op, value: false }));
    await assert.rejects(a.reload(), /冲突/);
  });
  console.log(`${count} durable library curation tests passed`);
}
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { memory, client, group, paths, sync };
