const { Modal, Notice, Platform, Setting, requestUrl } = require("obsidian");
const { sha256, selectionContext, findLocation, parseExpressions, appendExpression } = require("./english-reading-core");
const { isEnglishMarkdown, selectEnglishVersion } = require("./english-language");
const { lookupEnglishWord, ENGLISH_DICTIONARY_FILE } = require("./english-dictionary");
const { explainEnglish, testEnglishProvider } = require("./english-reading-provider");

const providerNames = { codex: "OpenAI Codex CLI（ChatGPT 登录）", agy: "Google Antigravity CLI（agy）", api: "OpenAI 兼容服务" };
const defaultModelSettings = { provider: "codex", executable: "", model: "", baseUrl: "", apiKey: "" };
const eligibleByFile = new WeakMap();
const blocks = "p, li, blockquote, h2, h3, h4";

function button(parent, text, action, cls = "") {
  const element = parent.createEl("button", { text, cls, attr: { type: "button" } });
  element.addEventListener("click", action);
  return element;
}

function machineKey(plugin, name) {
  const adapter = plugin.app.vault.adapter;
  const vault = adapter.getBasePath?.() || plugin.app.vault.getName();
  return `reading-capture:english:${sha256(vault).slice(0, 20)}:${name}`;
}

function loadLocal(plugin, name, fallback) {
  try { return JSON.parse(localStorage.getItem(machineKey(plugin, name))) ?? fallback; }
  catch { return fallback; }
}

function saveLocal(plugin, name, data) {
  localStorage.setItem(machineKey(plugin, name), JSON.stringify(data));
}

function modelSettings(plugin) {
  return loadLocal(plugin, "model", null);
}

function providerSignature(settings) {
  return JSON.stringify(Object.keys(defaultModelSettings).map(key => settings[key] || ""));
}

function renderModelSettings(container, plugin, onSave) {
  const saved = modelSettings(plugin);
  const stored = loadLocal(plugin, "model-drafts", {});
  const drafts = { ...stored };
  if (saved) drafts[saved.provider] = saved;
  let provider = saved?.provider || (Platform?.isDesktopApp === false ? "api" : "codex");
  const render = () => {
    container.empty();
    const current = { ...defaultModelSettings, ...drafts[provider], provider };
    const currentSignature = () => providerSignature(current);
    let verified = saved?.verified === true && currentSignature() === providerSignature(saved);
    new Setting(container).setName("调用方式").addDropdown(dropdown => {
      if (Platform?.isDesktopApp !== false) {
        dropdown.addOption("codex", providerNames.codex).addOption("agy", providerNames.agy);
      }
      dropdown.addOption("api", providerNames.api).setValue(provider).onChange(value => {
        drafts[provider] = current;
        provider = value;
        render();
      });
    });

    const field = (key, name, placeholder, password = false) => {
      new Setting(container).setName(name).addText(component => {
        component.setPlaceholder(placeholder).setValue(current[key]).onChange(value => {
          current[key] = value.trim();
          verified = false;
          status.textContent = "";
          status.className = "rc-english-model-status";
        });
        if (password) component.inputEl.type = "password";
      });
    };
    if (provider === "api") {
      field("baseUrl", "API 地址", "http://127.0.0.1:11434/v1");
      field("apiKey", "API 密钥（如需要）", "", true);
    } else {
      field("executable", "CLI 程序路径", "留空自动查找");
    }
    field("model", "模型", provider === "api" ? "模型名称" : "留空使用 CLI 默认模型");
    if (provider !== "api") container.createEl("p", { cls: "setting-item-description", text: "沿用这台电脑上的 CLI 登录。讲解请求可能由云端模型处理。" });

    const actions = container.createDiv({ cls: "rc-english-actions" });
    const status = container.createDiv({ cls: "rc-english-model-status", attr: { role: "status" },
      text: verified ? "上次测试成功" : "" });
    const test = button(actions, "测试连接", async () => {
      const signature = currentSignature();
      verified = false;
      test.disabled = save.disabled = true;
      status.className = "rc-english-model-status";
      status.textContent = "正在用内置例句测试…";
      try {
        await testEnglishProvider({ ...current }, { requestUrl });
        if (signature !== currentSignature()) return;
        verified = true;
        status.classList.add("is-success");
        status.textContent = "连接成功，模型已返回释义。";
      } catch (error) {
        if (signature !== currentSignature()) return;
        status.classList.add("is-error");
        status.textContent = error.message;
      } finally {
        test.disabled = save.disabled = false;
      }
    }, "rc-english-test");
    const save = button(actions, onSave ? "保存并继续" : "保存模型设置", () => {
      if (onSave && !verified) {
        status.textContent = "请先测试连接，确认模型可以解读。";
        return;
      }
      try {
        drafts[provider] = current;
        saveLocal(plugin, "model-drafts", drafts);
        saveLocal(plugin, "model", { ...current, verified });
        status.textContent = "模型设置已保存。";
        onSave?.();
      } catch {
        status.textContent = "无法在本机保存模型设置。";
      }
    }, "mod-cta rc-english-save-settings");
  };
  render();
}

class EnglishModelModal extends Modal {
  constructor(plugin, onSave) {
    super(plugin.app);
    this.plugin = plugin;
    this.resume = onSave;
  }
  onOpen() {
    this.setTitle("连接英文精读模型");
    this.contentEl.addClass("rc-english-model-settings");
    renderModelSettings(this.contentEl, this.plugin, () => {
      this.close();
      this.resume();
    });
  }
}

class EnglishVersionModal extends Modal {
  constructor(library, group, versions, preferredPath) {
    super(library.app);
    this.library = library;
    this.group = group;
    this.versions = versions;
    this.preferredPath = preferredPath;
  }
  onOpen() {
    this.setTitle("选择英文版本");
    for (const version of this.versions) {
      const setting = new Setting(this.contentEl).setName(version.name || version.path.split("/").pop()).setDesc(version.label || version.path);
      setting.addButton(control => control.setButtonText(version.path === this.preferredPath ? "继续精读" : "精读").onClick(() => {
        this.close();
        void openVersion(this.library, this.group, version);
      }));
    }
  }
}

async function eligibleVersions(plugin, group) {
  const candidates = group.versions.filter(version => version.kind === "markdown" && version.role !== "support");
  const assessed = await Promise.all(candidates.map(async version => {
    const file = plugin.app.vault.getAbstractFileByPath(version.path);
    if (!plugin.isFile(file) || plugin.libraryCuration?.hidden(file.path)) return null;
    const signature = JSON.stringify([file.path, file.stat?.mtime, file.stat?.size]);
    let cached = eligibleByFile.get(file);
    if (!cached || cached.signature !== signature) {
      cached = { signature, english: Promise.resolve(plugin.readText(version.path))
        .then(markdown => isEnglishMarkdown(markdown, version.path)).catch(() => {
          if (eligibleByFile.get(file) === cached) eligibleByFile.delete(file);
          return false;
        }) };
      eligibleByFile.set(file, cached);
    }
    return await cached.english ? version : null;
  }));
  return assessed.filter(Boolean);
}

function rememberedVersion(plugin, group) {
  return loadLocal(plugin, "versions", {})[group.id];
}

async function openVersion(library, group, version) {
  const plugin = library.plugin;
  try {
    const current = await eligibleVersions(plugin, group);
    if (!current.some(candidate => candidate.path === version.path)) throw new Error("英文版本已变化，请重新选择。");
    const file = plugin.app.vault.getAbstractFileByPath(version.path);
    if (!plugin.isFile(file)) throw new Error("找不到英文版本。");
    const destinations = loadLocal(plugin, "versions", {});
    try { saveLocal(plugin, "versions", { ...destinations, [group.id]: version.path }); } catch { /* optional preference */ }
    await plugin.openReaderForFile(file, "", { english: true, chooseVersion: current.length > 1
      ? () => new EnglishVersionModal(library, group, current, file.path).open() : null });
  } catch (error) {
    new Notice(error.message);
  }
}

async function renderEntry(actions, library, group) {
  actions.querySelector?.(".rc-english-entry")?.remove();
  if (!group.versions?.some(version => version.kind === "markdown")) return;
  const versions = await eligibleVersions(library.plugin, group);
  if (!actions.isConnected || !versions.length || library.selectedGroupId !== group.id) return;
  button(actions, "精读英文", () => {
    const remembered = rememberedVersion(library.plugin, group);
    const version = versions.find(candidate => candidate.path === remembered) || selectEnglishVersion(versions);
    if (version) void openVersion(library, group, version);
    else new EnglishVersionModal(library, group, versions, "").open();
  }, "rc-english-entry");
}

function getBlocks(body) {
  return Array.from(body.querySelectorAll(blocks)).filter(element => !element.querySelector(blocks) && !element.closest("pre, .internal-embed") && element.textContent.trim());
}

function blockContext(body, range) {
  const list = getBlocks(body);
  const element = list.find(block => block.contains(range.startContainer));
  const text = range.toString().trim();
  if (!element || !element.contains(range.endContainer)) {
    return { request: { kind: "selection", text }, location: null };
  }
  const prefix = range.cloneRange();
  prefix.selectNodeContents(element);
  prefix.setEnd(range.startContainer, range.startOffset);
  return selectionContext(element.textContent, prefix.toString().length, range.toString().length, list.indexOf(element), list[list.indexOf(element) - 1]?.textContent || "");
}

function resultKey(path, request, settings) {
  return sha256(JSON.stringify([1, path, request, settings.provider, settings.model, settings.baseUrl, settings.executable]));
}

async function saveExpression(view, file, expression, meaning, location, thought) {
  const plugin = view.plugin;
  if (!location || view.sourcePath !== file.path || file.path.startsWith(`${plugin.settings.readingRoot}/`)) throw new Error("无法确定原文位置。");
  const noteFile = await plugin.getOrCreateReadingNote(file);
  await plugin.app.vault.process(noteFile, markdown => {
    const updated = appendExpression(markdown, { expression, meaning, location, thought, time: plugin.now() });
    return updated === markdown ? markdown : plugin.touchFrontmatter(updated);
  });
  await plugin.refreshIndexEntry(file, noteFile, "obsidian-plugin");
  void plugin.refreshLibraryCurationViews().catch(() => {});
}

function attachReader(view, { sourceFile, body, actions, sidebar, workspace, sidebarButton }) {
  const plugin = view.plugin;
  const mode = Boolean(view.englishOptions?.english);
  const doc = body.ownerDocument;
  const win = doc?.defaultView;
  if (!win) return sidebar;
  const controller = new AbortController();
  view.englishCleanup = () => {
    controller.abort();
    view.englishPopover?.remove();
    view.englishToggleSidebar = null;
  };
  let currentBlock = null;
  const annotationPane = sidebar.createDiv({ cls: "rc-english-annotations" });
  const tabs = sidebar.createDiv({ cls: "rc-english-tabs" });
  sidebar.prepend(tabs);
  const panel = sidebar.createDiv({ cls: "rc-english-panel" });
  const show = (showExplanation) => {
    panel.hidden = !showExplanation;
    annotationPane.hidden = showExplanation;
    explanationTab.setAttribute("aria-pressed", String(showExplanation));
    annotationTab.setAttribute("aria-pressed", String(!showExplanation));
    if (showExplanation) {
      workspace.classList.add("has-english-tools");
      setCollapsed(false);
    }
  };
  const setCollapsed = (collapsed) => {
    view.sidebarCollapsed = collapsed;
    sidebar.classList.toggle("is-collapsed", collapsed);
    workspace.classList.toggle("is-sidebar-collapsed", collapsed);
    sidebarButton.textContent = collapsed ? "展开侧栏" : "收起侧栏";
  };
  view.englishToggleSidebar = () => {
    if (tabs.hidden) return false;
    setCollapsed(!view.sidebarCollapsed);
    return true;
  };
  const explanationTab = button(tabs, "讲解", () => show(true));
  const annotationTab = button(tabs, "标注", () => show(false));
  button(tabs, "收起", () => setCollapsed(true), "rc-english-collapse");
  tabs.hidden = !mode;
  panel.createEl("p", { text: "选中英文后点「解读」，或精读当前段落。" });
  show(false);

  const closePopup = () => {
    view.englishPopover?.remove();
    view.englishPopover = null;
  };
  function popup(rect) {
    closePopup();
    const pop = doc.body.createDiv({ cls: "rc-english-popup" });
    view.englishPopover = pop;
    const position = () => {
      const gap = 8;
      const top = rect.bottom + pop.offsetHeight + gap < win.innerHeight ? rect.bottom + gap : rect.top - pop.offsetHeight - gap;
      pop.style.left = `${Math.max(gap, Math.min(rect.left, win.innerWidth - pop.offsetWidth - gap))}px`;
      pop.style.top = `${Math.max(gap, top)}px`;
    };
    pop.addEventListener("mousedown", event => {
      if (event.target.closest("button")) event.preventDefault();
    });
    win.requestAnimationFrame(position);
    return pop;
  }

  function renderSave(container, expression, meaning, location) {
    if (!location || !expression || !meaning) return;
    const save = button(container, "保存表达", async () => {
      save.disabled = true;
      try {
        await saveExpression(view, sourceFile, expression, meaning, location, thought.value.trim());
        save.textContent = "已保存";
        thought.hidden = true;
      } catch (error) {
        save.disabled = false;
        new Notice(error.message || "保存表达失败。");
      }
    }, "rc-english-save-expression");
    const thought = container.createEl("input", { cls: "rc-english-thought", attr: { type: "text", placeholder: "我的想法（可选）", "aria-label": "我的想法（可选）" } });
  }

  let renderToken = 0;
  async function run(context, { force = false } = {}) {
    if (!body.isConnected) return;
    const settings = modelSettings(plugin);
    if (!settings) {
      new EnglishModelModal(plugin, () => void run(context, { force })).open();
      return;
    }
    closePopup();
    tabs.hidden = false;
    show(true);
    const token = ++renderToken;
    const key = resultKey(sourceFile.path, context.request, settings);
    const cache = loadLocal(plugin, "cache", {});
    const replace = () => {
      panel.empty();
      panel.createEl("h3", { text: context.request.kind === "paragraph" ? "本段精读" : "语境释义" });
    };
    replace();
    panel.createEl("p", { cls: "rc-english-loading", text: "正在解读…", attr: { role: "status" } });
    let result = !force ? cache[key]?.result : null;
    const fromCache = Boolean(result);
    try {
      if (!result) {
        result = await explainEnglish(settings, context.request, { requestUrl, signal: controller.signal });
        const next = { ...loadLocal(plugin, "cache", {}), [key]: { result, time: Date.now() } };
        const recent = Object.entries(next).sort((a, b) => b[1].time - a[1].time).slice(0, 240);
        try { saveLocal(plugin, "cache", Object.fromEntries(recent)); } catch { /* local storage full */ }
      }
      if (token !== renderToken || controller.signal.aborted) return;
      replace();
      if (fromCache) panel.createEl("small", { text: "本机缓存" });
      panel.createEl("p", { text: result.summary });
      if (result.difficulty) panel.createEl("p", { cls: "rc-english-difficulty", text: result.difficulty });
      if (context.request.kind === "selection") renderSave(panel, context.request.text, result.summary, context.location);
      if (result.expressions.length) {
        panel.createEl("h4", { text: "重点表达" });
        for (const item of result.expressions) {
          const section = panel.createDiv({ cls: "rc-english-expression" });
          section.createEl("strong", { text: item.expression });
          section.createEl("p", { text: item.meaning });
          if (context.request.kind === "paragraph") {
            const paragraph = context.request.text;
            const start = paragraph.toLowerCase().indexOf(item.expression.toLowerCase());
            if (start >= 0 && paragraph.toLowerCase().lastIndexOf(item.expression.toLowerCase()) === start) {
              const location = selectionContext(paragraph, start, item.expression.length, context.location?.block).location;
              renderSave(section, item.expression, item.meaning, location);
            }
          }
        }
      }
      if (result.translations.length) {
        const translations = panel.createEl("details");
        translations.createEl("summary", { text: "逐句译文" });
        for (const line of result.translations) {
          translations.createEl("p", { text: line.original });
          translations.createEl("p", { text: line.translation });
        }
      }
      const controls = panel.createDiv({ cls: "rc-english-actions" });
      button(controls, "重新解读", () => void run(context, { force: true }));
      if (context.previous && !context.request.previousSentence) {
        button(controls, "连同上一句解读", () => void run({ ...context, request: { ...context.request, previousSentence: context.previous } }));
      }
    } catch (error) {
      if (token !== renderToken || controller.signal.aborted) return;
      replace();
      panel.createEl("p", { cls: "rc-english-model-status is-error", text: error.message, attr: { role: "status" } });
      button(panel, "重试", () => void run(context, { force }));
      button(panel, "模型设置", () => new EnglishModelModal(plugin, () => void run(context, { force })).open());
    }
  }

  if (mode) {
    button(actions, "精读本段", () => {
      const list = getBlocks(body);
      const bounds = body.getBoundingClientRect();
      const paragraph = currentBlock && list.includes(currentBlock) && currentBlock.getBoundingClientRect().bottom > bounds.top
        && currentBlock.getBoundingClientRect().top < bounds.bottom ? currentBlock : list.find(element => {
        const rect = element.getBoundingClientRect();
        return element.matches("p, li, blockquote") && rect.bottom > bounds.top && rect.top < bounds.bottom;
      });
      if (!paragraph) return new Notice("请先点一下要精读的正文段落。");
      const text = paragraph.textContent;
      const index = list.indexOf(paragraph);
      const previous = selectionContext(text, 0, text.length, index, list[index - 1]?.textContent).previous;
      void run({ request: { kind: "paragraph", text }, location: { block: index }, previous });
    }, "rc-english-paragraph");
    if (view.englishOptions.chooseVersion) button(actions, "切换英文版本", view.englishOptions.chooseVersion);
  }

  let selectionTimer;
  async function handleSelection(dictionaryFirst) {
    const selection = win.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return;
    const range = selection.getRangeAt(0);
    const selected = range.toString().trim();
    if (!body.contains(range.startContainer) || !body.contains(range.endContainer) || !/[A-Za-z]{2}/.test(selected) ||
        selected.length > 6000 || /[\p{Script=Han}]/u.test(selected)) return;
    const context = blockContext(body, range);
    const pop = popup(range.getBoundingClientRect());
    if (dictionaryFirst && /^[A-Za-z]+(?:['’-][A-Za-z]+)*$/.test(selected)) {
      const entry = pop.createDiv({ cls: "rc-english-dictionary-entry" });
      entry.createEl("strong", { text: selected });
      const status = entry.createEl("p", { text: "正在查询本地词典…" });
      try {
        const definition = await lookupEnglishWord(selected, () =>
          plugin.app.vault.adapter.readBinary(`${plugin.manifest.dir || `${plugin.app.vault.configDir}/plugins/${plugin.manifest.id}`}/${ENGLISH_DICTIONARY_FILE}`));
        if (!pop.isConnected) return;
        status.textContent = definition ? [definition.phonetic, definition.definition].filter(Boolean).join("\n") : "本地词典暂无释义。";
        if (definition) renderSave(entry, selected, definition.definition, context.location);
      } catch {
        status.textContent = "本地词典暂不可用。";
      }
    }
    if (pop.isConnected) button(pop, "解读", () => void run(context), "rc-english-explain");
  }
  body.addEventListener("mousedown", event => {
    currentBlock = event.target.closest(blocks);
  });
  body.addEventListener("mouseup", event => {
    if (event.button !== 0) return;
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => {
      if (!controller.signal.aborted) void handleSelection(false);
    }, 155);
  });
  body.addEventListener("dblclick", () => {
    clearTimeout(selectionTimer);
    void handleSelection(true);
  });
  body.addEventListener("keyup", event => {
    if (event.shiftKey && event.key.startsWith("Arrow")) void handleSelection(false);
  });
  doc.addEventListener("mousedown", event => {
    if (!view.englishPopover?.contains(event.target)) closePopup();
  }, { signal: controller.signal, capture: true });
  doc.addEventListener("keydown", event => {
    if (event.key === "Escape") closePopup();
  }, { signal: controller.signal });
  body.addEventListener("scroll", closePopup);
  body.addEventListener("contextmenu", closePopup);

  const jump = view.englishOptions?.location;
  if (jump) {
    const list = getBlocks(body);
    const match = findLocation(list.map(element => element.textContent), jump);
    if (match) {
      const element = list[match.block];
      element.scrollIntoView({ block: "center" });
      const walker = doc.createTreeWalker(element, win.NodeFilter.SHOW_TEXT);
      const range = doc.createRange();
      let offset = 0;
      let node;
      let positioned = false;
      while ((node = walker.nextNode())) {
        const end = offset + node.length;
        if (!positioned && match.start < end) {
          range.setStart(node, match.start - offset);
          positioned = true;
        }
        if (positioned && match.end <= end) {
          range.setEnd(node, match.end - offset);
          win.getSelection()?.removeAllRanges();
          win.getSelection()?.addRange(range);
          break;
        }
        offset = end;
      }
    } else new Notice("原文已变化，请在文章中核对这条表达的位置。");
    delete view.englishOptions.location;
  }
  if (mode) workspace.classList.add("has-english-tools");
  return annotationPane;
}

module.exports = { renderModelSettings, renderEntry, eligibleVersions, attachReader, parseExpressions };
