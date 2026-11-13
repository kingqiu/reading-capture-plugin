const { Modal, Notice } = require("obsidian");

class LibraryVisibilityModal extends Modal {
  constructor(app, plugin, group = null) {
    super(app);
    this.plugin = plugin;
    this.group = group;
    this.selectedPaths = new Set();
    this.query = "";
    this.busy = false;
  }

  async onOpen() {
    this.modalEl.addClass("reading-capture-modal-shell");
    this.contentEl.addClass("reading-capture-curation-modal");
    this.contentEl.createEl("p", { text: "正在读取隐藏状态…" });
    try {
      await this.plugin.libraryCuration.reload();
      if (!this.closed) this.render();
    } catch (error) {
      this.contentEl.empty();
      this.contentEl.createEl("p", { text: error.message, attr: { role: "alert" } });
    }
  }

  onClose() { this.closed = true; }

  entries() {
    if (!this.group) return this.plugin.libraryCuration.hiddenFiles();
    const full = this.plugin.collectArticleLibraryGroups().find(group => group.id === this.group.id);
    return (full?.files || []).filter(file => !this.plugin.libraryCuration.hidden(file.path));
  }

  render() {
    const content = this.contentEl;
    content.empty();
    content.createEl("h2", { text: this.group ? "隐藏文件" : "已隐藏文件" });
    content.createEl("p", { cls: "rc-curation-description", text: this.group
      ? "从知见录隐藏所选文件。原文、阅读记录与收藏保留，可在插件设置中恢复。"
      : "恢复只解除隐藏，不打开文件。排除目录规则仍然生效。" });
    if (!this.group) {
      const search = content.createEl("input", { type: "search", placeholder: "搜索文件名或路径…", value: this.query, attr: { "aria-label": "搜索已隐藏文件" } });
      search.addEventListener("input", () => { this.query = search.value; this.renderEntries(); });
    }
    this.errorEl = content.createEl("p", { cls: "reading-capture-delete-error", attr: { role: "alert" } });
    this.listEl = content.createDiv({ cls: "rc-curation-file-list" });
    const actions = content.createDiv({ cls: "rc-curation-actions" });
    this.allButton = actions.createEl("button", { text: "全选当前列表" });
    this.allButton.addEventListener("click", () => {
      const paths = this.filteredEntries().map(file => file.path);
      const all = paths.length && paths.every(path => this.selectedPaths.has(path));
      for (const path of paths) if (all) this.selectedPaths.delete(path); else this.selectedPaths.add(path);
      this.renderEntries();
    });
    const cancel = actions.createEl("button", { text: this.group ? "取消" : "关闭" });
    cancel.addEventListener("click", () => { if (!this.busy) this.close(); });
    this.submit = actions.createEl("button", { cls: "mod-cta" });
    this.submit.addEventListener("click", () => this.save([...this.selectedPaths]));
    this.renderEntries();
    cancel.focus();
  }

  filteredEntries() {
    const query = this.query.trim().toLowerCase();
    return this.entries().filter(file => !query || file.path.toLowerCase().includes(query));
  }

  renderEntries() {
    this.listEl.empty();
    const entries = this.filteredEntries();
    const available = new Set(this.entries().map(file => file.path));
    for (const path of this.selectedPaths) if (!available.has(path)) this.selectedPaths.delete(path);
    if (!entries.length) this.listEl.createEl("p", { text: this.query ? "没有匹配的隐藏文件。" : this.group ? "没有可隐藏的文件。" : "没有隐藏文件。" });
    for (const file of entries) {
      const row = this.listEl.createDiv({ cls: "rc-curation-file-row" });
      const label = row.createEl("label");
      const checkbox = label.createEl("input", { type: "checkbox", attr: { "aria-label": `选择 ${file.path}` } });
      checkbox.checked = this.selectedPaths.has(file.path);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) this.selectedPaths.add(file.path); else this.selectedPaths.delete(file.path);
        this.updateButtons();
      });
      const info = label.createDiv();
      info.createEl("strong", { text: file.path.split("/").pop() });
      info.createEl("small", { text: file.path });
      if (!this.group) {
        const exists = this.plugin.isFile(this.app.vault.getAbstractFileByPath(file.path));
        const excluded = this.plugin.isExcludedLibraryPath(file.path);
        if (!exists || excluded) info.createEl("small", { cls: "rc-curation-reason", text: !exists ? "文件不存在；可解除隐藏记录，但不会还原文件。" : "仍在排除目录中；恢复后需调整排除规则才能显示。" });
        const restore = row.createEl("button", { text: "恢复", attr: { "aria-label": `恢复显示 ${file.path}` } });
        restore.addEventListener("click", () => this.save([file.path]));
      }
    }
    this.updateButtons();
  }

  updateButtons() {
    this.submit.textContent = `${this.group ? "隐藏" : "恢复"}所选文件${this.selectedPaths.size ? `（${this.selectedPaths.size}）` : ""}`;
    this.submit.disabled = !this.selectedPaths.size || this.busy;
    this.allButton.disabled = !this.filteredEntries().length || this.busy;
  }

  async save(paths) {
    if (this.busy || !paths.length) return;
    this.busy = true;
    this.errorEl.textContent = "";
    this.contentEl.querySelectorAll("button, input").forEach(control => { control.disabled = true; });
    try {
      await this.plugin.setLibraryHidden(paths, !!this.group, this.group?.id);
      const blocked = !this.group && paths.filter(path => this.plugin.isExcludedLibraryPath(path) || !this.plugin.isFile(this.app.vault.getAbstractFileByPath(path))).length;
      new Notice(this.group ? `已隐藏 ${paths.length} 个文件，原文和记录保留。` : `已解除 ${paths.length} 个文件的隐藏。${blocked ? `其中 ${blocked} 个仍被排除或文件缺失。` : ""}`);
      paths.forEach(path => this.selectedPaths.delete(path));
      if (this.group) this.close(); else if (!this.closed) this.render();
    } catch (error) {
      this.errorEl.textContent = error.message || String(error);
    } finally {
      this.busy = false;
      this.contentEl.querySelectorAll("button, input").forEach(control => { control.disabled = false; });
      this.updateButtons();
    }
  }
}

module.exports = { LibraryVisibilityModal };
