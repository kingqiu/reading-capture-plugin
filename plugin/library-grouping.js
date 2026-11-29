// A library card represents one work and its local reading materials. Directory
// membership limits the search; citations and navigation never create membership.
const parent = path => String(path).slice(0, String(path).lastIndexOf("/"));
const leaf = path => String(path).split("/").pop();
const stem = path => leaf(path).replace(/\.[^.]+$/, "").toLowerCase();
const kind = path => /\.md$/i.test(path) ? "markdown" : /\.pdf$/i.test(path) ? "pdf" : "html";
const unique = values => [...new Set(values)];
const supportName = name => /(?:readme|(?:^|[._ -])(?:index|notes?|changelog)(?:[._ -]|$)|索引|说明|增量记录)/i.test(stem(name));
const guideName = name => /(?:reading[-_ ]?guide|解读|导读)/i.test(stem(name));

function normalizePath(value) {
  const parts = [];
  for (const part of String(value).replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") { if (!parts.length) return ""; parts.pop(); }
    else parts.push(part);
  }
  return parts.join("/");
}

function identity(value, preferred = "") {
  const text = String(value || "").trim().replace(/^<|>$/g, "");
  const arxiv = text.match(/(?:arxiv(?:\.org\/(?:abs|pdf|html)\/|:)?\s*)?(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?(?:[?#].*)?$/i);
  if (arxiv && (preferred === "arxiv" || /arxiv\.org\//i.test(text))) return ["arxiv", arxiv[1]];
  const doi = text.match(/(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/\S+)/i);
  if (doi && (preferred === "doi" || /doi\.org\//i.test(text))) return ["doi", doi[1].toLowerCase().replace(/[?#].*$/, "")];
  if (/^https?:\/\//i.test(text)) {
    // Keep meaningful query parameters: two distinct articles can share a URL path.
    const url = text.replace(/#.*$/, "").replace(/\/$/, "")
      .replace(/^(https?:\/\/)([^/]+)/i, (_, protocol, host) => protocol.toLowerCase() + host.toLowerCase());
    return ["url", url];
  }
  return null;
}

function scalarFrontmatter(text) {
  const block = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(String(text));
  const result = {};
  if (!block) return result;
  for (const line of block[1].split(/\r?\n/)) {
    const pair = /^([\w-]+):\s*(.*?)\s*$/.exec(line);
    if (pair && pair[2] && !/^[\[\]{|>]/.test(pair[2])) result[pair[1]] = pair[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return result;
}

function linksOnLine(line) {
  const links = [];
  const expression = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\[([^\]]*)\]\(\s*(<[^>]+>|[^\s)]+)(?:\s+["'][^)]*["'])?\s*\)/g;
  let match;
  while ((match = expression.exec(line))) {
    if (match.index && line[match.index - 1] === "!") continue;
    links.push({ target: (match[1] || match[4]).replace(/^<|>$/g, ""), label: match[2] || match[3] || "" });
  }
  return links;
}

function sourceLinks(text) {
  const result = [], external = [];
  const body = String(text).replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
  let sourceSection = false, referenceSection = false, fenced = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const heading = /^\s*#{1,6}\s+(.+)/.exec(line);
    if (heading) {
      const title = heading[1].replace(/[*`]/g, "").trim();
      sourceSection = /^(?:来源|原文|原始来源|原始资料|source(?:s)?|original(?: source)?)(?:\s*[：:]|\s*$)/i.test(title);
      referenceSection = /(?:参考文献|相关阅读|相关论文|references|bibliography|related works?)/i.test(title);
    }
    if (referenceSection) continue;
    const plain = line.replace(/[*`]/g, "").replace(/^\s*[-+>\d.)\s]+/, "");
    const sourceLine = /^(?:来源|原文|原始来源|原始资料|source(?:s)?|original(?: source)?|本地\s*PDF)\s*[：:]/i.test(plain);
    for (const link of linksOnLine(line)) {
      const explicit = /^(?:本地\s*PDF|原文|原文\s*PDF|原始来源|local\s*PDF|original(?:\s+(?:paper|source|PDF))?)$/i.test(link.label.trim());
      if (sourceSection || sourceLine || explicit) {
        if (/^https?:\/\//i.test(link.target)) external.push(link.target);
        else result.push(link.target);
      }
    }
  }
  return { local: unique(result), external: unique(external) };
}

function describeFile(file, text, metadata = {}) {
  // A freshly read body is authoritative, including removal of old properties.
  // Obsidian's metadata cache can lag behind a file edit; it is only a fallback
  // when no body has been read yet, never an overlay on newer contents.
  const fm = text === undefined ? (metadata || {}) : scalarFrontmatter(text);
  const identities = {};
  const sources = sourceLinks(text);
  const links = sources.local;
  const sourceIdentities = {};
  for (const source of sources.external) {
    const pair = identity(source);
    if (pair) sourceIdentities[pair[0]] = unique([...(sourceIdentities[pair[0]] || []), pair[1]]);
  }
  for (const [field, preferred] of [["arxiv_id", "arxiv"], ["doi", "doi"], ["source_url", ""], ["original_url", ""], ["canonical_url", ""], ["url", ""], ["source_pdf", ""], ["source_html", ""]]) {
    const values = Array.isArray(fm[field]) ? fm[field] : [fm[field]];
    for (const value of values) {
      if (typeof value !== "string") continue;
      const pair = identity(value, preferred);
      if (pair) identities[pair[0]] = unique([...(identities[pair[0]] || []), pair[1]]);
      else if (/^source_/.test(field) && value.trim()) links.push(value.trim());
    }
  }
  const role = supportName(file.name || file.path) ? "support" : guideName(file.name || file.path) ? "guide" : "original";
  return { identities, sourceIdentities, sourceLinks: unique(links), role };
}

function groupFiles(files, options) {
  const { describe, canonical, rootInfo } = options;
  const directories = new Map();
  for (const file of files) {
    const info = rootInfo(file.path);
    if (!info) continue;
    const directory = parent(file.path);
    if (!directories.has(directory)) directories.set(directory, []);
    directories.get(directory).push({ file, descriptor: describe(file) || describeFile(file), info });
  }
  const output = [];
  for (const [directory, unsorted] of directories) {
    const entries = unsorted.sort((a, b) => a.file.path.localeCompare(b.file.path));
    const groups = entries.map(entry => ({ entries: [entry], reasons: {} }));
    const owner = new Map(entries.map((entry, i) => [entry.file.path, groups[i]]));
    const identities = group => {
      const values = {};
      for (const entry of group.entries) {
        if (entry.descriptor.role === "support") continue;
        for (const [type, ids] of Object.entries(entry.descriptor.identities || {})) values[type] = unique([...(values[type] || []), ...ids]);
      }
      return values;
    };
    const conflicts = (a, b) => {
      const left = identities(a), right = identities(b);
      // Multiple explicit work IDs describe a collection, never an identity bridge.
      if ([...Object.values(left), ...Object.values(right)].some(ids => ids.length > 1)) return true;
      return Object.keys(left).some(type => right[type] && !left[type].some(id => right[type].includes(id)));
    };
    const sharesIdentity = (a, b) => {
      const left = identities(a), right = identities(b);
      return Object.keys(left).some(type => left[type].some(id => right[type]?.includes(id)));
    };
    const join = (a, b, reason) => {
      if (a === b || conflicts(a, b)) return a;
      for (const entry of b.entries) { a.entries.push(entry); owner.set(entry.file.path, a); }
      Object.assign(a.reasons, b.reasons);
      for (const entry of a.entries) a.reasons[entry.file.path] ||= reason;
      b.entries = [];
      return a;
    };
    const coreMarkdown = entry => kind(entry.file.path) === "markdown" && entry.descriptor.role !== "support";
    const current = () => groups.filter(group => group.entries.length);
    // Exact format peers, not every PDF or HTML sitting in the same directory.
    for (const entry of entries) {
      const peers = entries.filter(other => stem(other.file.path) === stem(entry.file.path));
      if (peers.filter(other => kind(other.file.path) === "markdown").length > 1) continue;
      for (const other of peers) join(owner.get(entry.file.path), owner.get(other.file.path), "same-stem-format");
    }
    for (const a of entries.filter(coreMarkdown)) {
      for (const b of entries.filter(coreMarkdown)) {
        const left = owner.get(a.file.path), right = owner.get(b.file.path);
        if (left !== right && sharesIdentity(left, right)) join(left, right, "same-work-identity");
      }
    }
    const canonicalEntries = entries.filter(entry => coreMarkdown(entry) && canonical(entry.file.name));
    const canonicalGroups = unique(canonicalEntries.map(entry => owner.get(entry.file.path)));
    // An unknown article.md cannot bridge two explicitly different works.
    if (!canonicalGroups.some(a => canonicalGroups.some(b => a !== b && conflicts(a, b)))) {
      for (const entry of canonicalEntries.slice(1)) join(owner.get(canonicalEntries[0].file.path), owner.get(entry.file.path), "article-version-family");
    }
    const unresolvedSources = new Set();
    const localTargets = entry => {
      const result = [];
      for (let link of entry.descriptor.sourceLinks || []) {
        try { link = decodeURIComponent(link); } catch {}
        link = link.split("|")[0].split("#")[0].trim();
        if (!link || /^[a-z][a-z\d+.-]*:/i.test(link)) { unresolvedSources.add(entry); continue; }
        const candidates = unique([normalizePath(link), normalizePath(directory + "/" + link)]);
        const matches = entries.filter(other => other !== entry && candidates.some(path => other.file.path === path || (!/\.(?:md|pdf|html?)$/i.test(path) && other.file.path === path + ".md")));
        if (matches.length === 1) result.push(matches[0]);
        else unresolvedSources.add(entry);
      }
      return unique(result);
    };
    const targets = new Map(entries.map(entry => [entry, localTargets(entry)]));
    const hasForeignSources = (entry, ...targets) => {
      const external = entry.descriptor.sourceIdentities || {};
      const own = identities({ entries: targets.flatMap(target => target.entries) });
      return unresolvedSources.has(entry) || Object.entries(external).some(([type, ids]) => ids.length > 1 || !own[type] || !ids.every(id => own[type].includes(id)));
    };
    const ambiguousTargets = new Set();
    for (const target of entries) {
      const claims = entries.filter(entry => coreMarkdown(entry) && targets.get(entry).includes(target));
      if (claims.some(a => claims.some(b => conflicts(owner.get(a.file.path), owner.get(b.file.path))))) ambiguousTargets.add(target);
    }
    for (let pass = 0; pass < entries.length; pass++) {
      let changed = false;
      for (const entry of entries.filter(coreMarkdown)) {
        const source = owner.get(entry.file.path);
        const local = targets.get(entry);
        if (local.some(target => ambiguousTargets.has(target) || target.descriptor.role === "support")) continue;
        const candidates = unique(local.map(target => owner.get(target.file.path)));
        if (candidates.length !== 1 || candidates[0] === source || conflicts(source, candidates[0]) || hasForeignSources(entry, source, candidates[0])) continue;
        join(source, candidates[0], "explicit-local-source"); changed = true;
        if (!canonical(entry.file.name)) entry.descriptor = { ...entry.descriptor, role: "guide" };
      }
      if (!changed) break;
    }
    // A sidecar can join one established work, but cannot join works to each other.
    for (const entry of entries.filter(entry => entry.descriptor.role === "support")) {
      const local = targets.get(entry);
      const candidates = unique(local.map(target => owner.get(target.file.path)));
      if (candidates.length !== 1 || candidates[0] === owner.get(entry.file.path)) continue;
      if (!candidates[0].entries.some(coreMarkdown) || local.some(target => target.descriptor.role === "support") || hasForeignSources(entry, candidates[0])) continue;
      // Explicit identity on a sidecar, if present, must also agree with its owner.
      const ownIdentity = { entries: [{ ...entry, descriptor: { ...entry.descriptor, role: "original" } }] };
      if (conflicts(ownIdentity, candidates[0])) continue;
      join(candidates[0], owner.get(entry.file.path), "unique-local-work-sidecar");
    }
    // Language/enriched format peers can belong to the one confirmed article
    // family. A random PDF beside a solitary Markdown is not evidence of kinship.
    const articleFamilies = current().filter(group => group.entries.some(entry => coreMarkdown(entry) && canonical(entry.file.name)));
    if (articleFamilies.length === 1) {
      for (const entry of entries) {
        const candidate = owner.get(entry.file.path);
        if (kind(entry.file.path) !== "markdown" && canonical(entry.file.name) && candidate.entries.every(item => kind(item.file.path) !== "markdown")) {
          join(articleFamilies[0], candidate, "article-format-family");
        }
      }
    }
    for (const group of current()) {
      group.entries.sort((a, b) => a.file.path.localeCompare(b.file.path));
      const core = group.entries.filter(coreMarkdown);
      const guide = core.find(entry => entry.descriptor.role === "guide");
      const original = core.find(entry => /^article\.md$/i.test(entry.file.name));
      const anchor = original || guide || core[0] || group.entries.find(entry => kind(entry.file.path) === "markdown") || group.entries[0];
      const canonicalCount = core.filter(entry => canonical(entry.file.name)).length;
      const familyCount = current().filter(candidate => candidate.entries.some(entry => coreMarkdown(entry) && canonical(entry.file.name))).length;
      const legacyDirectory = canonicalCount > 1 && familyCount === 1;
      const multipleMarkdown = group.entries.filter(entry => kind(entry.file.path) === "markdown").length > 1;
      const groupType = multipleMarkdown ? "directory" : "single-file";
      const roles = {};
      for (const entry of group.entries) {
        let role = entry.descriptor.role;
        if (kind(entry.file.path) === "html" && role !== "support") role = "format";
        roles[entry.file.path] = {
          role, reason: group.reasons[entry.file.path] || "independent-file",
          ...(role === "support" ? { label: "附属资料" } : role === "guide" ? { label: kind(entry.file.path) === "markdown" ? "阅读解读" : "网页副本" } : role === "format" ? { label: "网页副本" } : kind(entry.file.path) === "pdf" && /^paper\.pdf$/i.test(entry.file.name) && group.entries.some(coreMarkdown) ? { label: "原文 PDF" } : {}),
        };
      }
      output.push({
        id: legacyDirectory ? `directory:${directory}` : `single-file:${anchor.file.path}`,
        groupType, groupPath: groupType === "directory" ? directory : anchor.file.path,
        sourceRoot: anchor.info.sourceRoot,
        sourceLabel: anchor.info.sourceLabel || leaf(anchor.info.sourceRoot),
        files: group.entries.map(entry => entry.file), roles,
      });
    }
  }
  return output.sort((a, b) => a.id.localeCompare(b.id));
}

module.exports = { describeFile, groupFiles };
