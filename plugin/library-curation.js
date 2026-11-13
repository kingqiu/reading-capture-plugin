// Durable user choices are immutable operations, not part of the rebuildable library cache.
const crypto = require("crypto");
const STATE_ROOT = "Reading Capture/library-state/v1";
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const validPath = path => typeof path === "string" && path.length > 0 && !path.startsWith("/")
  && !path.includes("\\") && !path.split("/").some(part => !part || part === "." || part === "..");
const compare = (a, b) => (a?.time || 0) - (b?.time || 0) || String(a?.id || "").localeCompare(String(b?.id || ""));
const latest = (a, b) => compare(a, b) >= 0 ? a : b;

function validateOperation(op) {
  if (!op || op.version !== 1 || !/^[a-zA-Z0-9_-]+$/.test(op.id) || !Number.isSafeInteger(op.time) || op.time < 1
    || !["hidden", "favorite", "inherit", "move"].includes(op.kind) || !Array.isArray(op.targets) || !op.targets.length) {
    throw Error("隐藏/收藏状态格式错误，请保留状态文件并检查同步。");
  }
  for (const target of op.targets) {
    if (!target || !/^[a-zA-Z0-9_-]+$/.test(target.id) || !validPath(target.path)
      || (op.kind === "move" && !validPath(target.from))) throw Error("隐藏/收藏状态包含无效文件路径。");
  }
  if (op.kind !== "move" && typeof op.value !== "boolean") throw Error("隐藏/收藏状态值无效。");
  if (op.scope && (typeof op.scope !== "string" || op.scope.length > 10000)) throw Error("文章组状态无效。");
  if (op.kind === "inherit" && (!op.origin || !Number.isSafeInteger(op.origin.time) || !/^[a-zA-Z0-9_-]+$/.test(op.origin.id))) throw Error("收藏继承状态无效。");
  return op;
}

class LibraryCuration {
  constructor(adapter, options = {}) {
    this.adapter = adapter;
    this.root = options.root || STATE_ROOT;
    this.clock = options.clock || Date.now;
    this.uuid = options.uuid || (() => crypto.randomUUID());
    this.operations = new Map();
    this.files = new Map();
    this.byPath = new Map();
    this.scopes = new Map();
    this.queue = Promise.resolve();
    this.loaded = false;
    this.error = null;
  }

  enqueue(action) {
    const task = this.queue.then(action);
    this.queue = task.catch(() => {});
    return task;
  }

  async reload() {
    return this.enqueue(() => this.readOperations());
  }

  async readOperations() {
    try {
      const next = new Map(this.operations);
      if (await this.adapter.exists(this.root)) {
        const listing = await this.adapter.list(this.root);
        for (const path of listing.files.filter(path => path.endsWith(".json")).sort()) {
          // Read even previously seen files: detect corruption/conflicted copies instead of silently resetting.
          const op = validateOperation(JSON.parse(await this.adapter.read(path)));
          const known = next.get(op.id);
          if (known && JSON.stringify(known) !== JSON.stringify(op)) throw Error("隐藏/收藏同步记录冲突，已暂停更新，请检查状态文件。");
          next.set(op.id, op);
        }
      }
      const before = this.revision();
      this.operations = next;
      this.project();
      this.loaded = true;
      this.error = null;
      return this.revision() !== before;
    } catch (error) { this.error = error; throw error; }
  }

  revision() { return [...this.operations.keys()].sort().join("|"); }

  project() {
    this.files = new Map(); this.byPath = new Map(); this.scopes = new Map();
    for (const op of [...this.operations.values()].sort(compare)) {
      const register = { value: op.value, time: op.time, id: op.id, scope: op.scope };
      const effective = op.kind === "inherit" ? { ...op.origin, value: op.value, scope: op.scope } : register;
      for (const target of op.targets) {
        let file = this.files.get(target.id);
        if (!file) {
          file = { id: target.id, path: op.kind === "move" ? target.from : target.path };
          this.files.set(target.id, file);
          this.byPath.set(file.path, target.id);
        }
        if (op.kind === "move") {
          if (this.byPath.get(file.path) === file.id) this.byPath.delete(file.path);
          file.path = target.path;
          this.byPath.set(file.path, file.id);
          // Preserve the source group's effective favorite for an unmarked new version.
          if (target.favorite) file.favorite = latest(file.favorite, target.favorite);
        } else {
          const field = op.kind === "hidden" ? "hidden" : "favorite";
          const inherited = op.kind === "inherit" ? { ...effective, overrides: target.overrides || [] } : effective;
          // A real merge may include a previously unstarred group. Only supersede negative
          // choices explicitly observed in that merge, never an unseen offline cancellation.
          file[field] = op.kind === "inherit" && inherited.overrides.includes(file[field]?.id)
            ? inherited : latest(file[field], inherited);
        }
      }
      if (op.scope && (op.kind === "favorite" || op.kind === "inherit")) this.scopes.set(op.scope, latest(this.scopes.get(op.scope), effective));
      if (op.kind === "move" && op.from && op.to) {
        for (const [scope, value] of [...this.scopes]) {
          const colon = scope.indexOf(":"); const path = scope.slice(colon + 1);
          if (path === op.from || path.startsWith(op.from + "/")) {
            const replacement = scope.slice(0, colon + 1) + op.to + path.slice(op.from.length);
            this.scopes.delete(scope); this.scopes.set(replacement, latest(this.scopes.get(replacement), value));
          }
        }
      }
    }
  }

  target(path) {
    if (!validPath(path)) throw Error("文件路径无效。");
    const known = this.byPath.get(path);
    if (known) return { id: known, path };
    const base = "f_" + digest(path);
    // Reusing a vacated name must not inherit the moved file's identity.
    const id = this.files.has(base) ? "f_" + digest(path + this.revision()) : base;
    return { id, path };
  }

  hidden(path) { return this.files.get(this.byPath.get(path))?.hidden?.value === true; }
  hiddenFiles() { return [...this.files.values()].filter(file => file.hidden?.value === true).map(file => ({ path: file.path, id: file.id })).sort((a, b) => a.path.localeCompare(b.path)); }

  favoriteRegister(group) {
    const scope = this.scopes.get(group.id);
    const positives = group.files.map(file => {
      const own = this.files.get(this.byPath.get(file.path))?.favorite;
      if (!own) return scope;
      return own.scope === group.id && !own.overrides?.includes(scope?.id) ? latest(own, scope) : own;
    }).filter(reg => reg?.value);
    return positives.reduce((value, reg) => latest(value, reg), undefined);
  }
  favorite(group) { return !!this.favoriteRegister(group); }

  async ensureDirectory() {
    let path = "";
    for (const part of this.root.split("/")) {
      path = path ? `${path}/${part}` : part;
      if (!(await this.adapter.exists(path))) {
        try { await this.adapter.mkdir(path); } catch (error) { if (!(await this.adapter.exists(path))) throw error; }
      }
    }
  }

  async append(fields) {
    if (this.error) throw this.error;
    const maxTime = Math.max(0, ...[...this.operations.values()].map(op => op.time));
    const op = validateOperation({ version: 1, id: this.uuid(), time: Math.max(this.clock(), maxTime + 1), ...fields });
    await this.ensureDirectory();
    const path = `${this.root}/${op.time}-${op.id}.json`;
    // Every writer owns a new filename. No read/modify/write of a shared state table.
    await this.adapter.write(path, JSON.stringify(op) + "\n");
    this.operations.set(op.id, op);
    this.project();
    return op;
  }

  setHidden(paths, value) {
    return this.enqueue(async () => {
      await this.readOperations();
      const targets = [...new Set(paths)].filter(path => this.hidden(path) !== value).map(path => this.target(path));
      if (targets.length) await this.append({ kind: "hidden", targets, value });
    });
  }

  setFavorite(group, value) {
    return this.enqueue(async () => {
      await this.readOperations();
      await this.append({ kind: "favorite", scope: group.id, targets: group.files.map(file => this.target(file.path)), value });
    });
  }

  reconcile(groups) {
    return this.enqueue(async () => {
      // Derived inheritance uses the user's original operation stamp. A later cancellation wins,
      // even if an offline device discovers a new version much later.
      for (const group of groups) {
        const origin = this.favoriteRegister(group);
        if (!origin) continue;
        const targets = group.files.filter(file => {
          const own = this.files.get(this.byPath.get(file.path))?.favorite;
          return !own?.value || compare(own, origin) < 0;
        }).map(file => {
          const own = this.files.get(this.byPath.get(file.path))?.favorite;
          const scope = this.scopes.get(group.id);
          return { ...this.target(file.path), overrides: [own, scope].filter(reg => reg && !reg.value).map(reg => reg.id) };
        });
        if (targets.length) await this.append({ kind: "inherit", scope: group.id, targets, value: true, origin });
      }
    });
  }

  move(from, to, files, previousGroups = []) {
    return this.enqueue(async () => {
      await this.readOperations();
      const targets = files.map(path => {
        const destination = to + path.slice(from.length);
        // Obsidian emits a folder rename followed by each child's rename. The
        // folder operation already moved these identities; do not create fresh
        // identities at the vacated paths when the child notifications arrive.
        if (!this.byPath.has(path) && this.byPath.has(destination)) {
          const id = this.byPath.get(destination);
          const moved = [...this.operations.values()].some(op => op.kind === "move"
            && op.targets.some(target => target.id === id && target.from === path && target.path === destination));
          if (moved) return null;
        }
        const target = this.target(path);
        const group = previousGroups.find(group => group.files.some(file => file.path === path));
        const favorite = group && this.favoriteRegister(group);
        return { ...target, from: path, path: destination, ...(favorite ? { favorite } : {}) };
      }).filter(Boolean);
      if (targets.length) await this.append({ kind: "move", from, to, targets });
    });
  }
}

module.exports = { LibraryCuration, STATE_ROOT, validateOperation, compare };
