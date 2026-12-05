// One card owns one captured work. In a dedicated capture folder the folder
// supplies provenance; shared shelves require evidence for each relationship.
const parent = path => String(path).slice(0, String(path).lastIndexOf("/"));
const leaf = path => String(path).split("/").pop();
const stem = path => leaf(path).replace(/\.[^.]+$/, "").toLowerCase();
const kind = path => /\.md$/i.test(path) ? "markdown" : /\.pdf$/i.test(path) ? "pdf" : "html";
const unique = values => [...new Set(values)];
const supportName = name => /(?:readme|(?:^|[._ -])(?:index|notes?|changelog)(?:[._ -]|$)|索引|说明|增量记录)/i.test(stem(name));
const guideName = name => /(?:reading[-_ ]?guide|解读|导读)/i.test(stem(name));
const strongTypes = ["arxiv", "doi"];
const programFields = ["episode", "post_url", "transcript_source"];
const sourceFields = [["arxiv_id", "arxiv"], ["arxiv", "arxiv"], ["doi", "doi"], ["source", ""], ["source_abs", ""], ["source_url", ""], ["source_page", ""], ["article_url", ""], ["pdf_url", ""], ["original_url", ""], ["canonical_url", ""], ["url", ""], ["source_pdf", ""], ["source_html", ""]];
const referenceHeading = /(?:参考文献|相关阅读|相关论文|references|bibliography|related works?)/i;
const plainText = text => String(text || "").replace(/<[^>]*>/g, " ").replace(/&(?:amp|#38);/g, "&").replace(/&(?:quot|#34);/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&(?:nbsp|#160);/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
const titleKey = text => plainText(text).normalize("NFKC").toLowerCase().replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[^\p{L}\p{N}]/gu, "");
const usefulTitle = text => {
  const key = titleKey(text);
  return key.length >= 10 && !/^(?:untitled|document|article|readingguide|paper|markdown|index|source|推文内容|论文解读)$/.test(key) ? key : "";
};
const fileFamily = path => stem(path).replace(/(?:[._ -](?:zh(?:[-_]cn)?|en|cn|中文(?:全文|翻译)?|翻译(?:版|全文)?|full|v\d+|\d+))+$/i, "").replace(/[^\p{L}\p{N}]/gu, "");
const fingerprint = text => {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return `${text.length}:${(hash >>> 0).toString(16)}`;
};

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
    const status = /^https?:\/\/(?:www\.)?(?:x|twitter)\.com\/([^/]*)\/(?:status|article)\/(\d+)(?:[/?#]|$)/i.exec(text);
    if (status) return ["url", `https://x.com/i/status/${status[2]}`];
    const youtube = /^https?:\/\/(?:www\.)?(?:youtu\.be\/([\w-]+)|youtube\.com\/(?:watch\?[^#]*?v=|shorts\/)([\w-]+))/i.exec(text);
    if (youtube) return ["url", `https://www.youtube.com/watch?v=${youtube[1] || youtube[2]}`];
    // Keep meaningful query parameters: two distinct articles can share a URL path.
    const url = text.replace(/#.*$/, "").replace(/\/$/, "").replace(/https?:\/\/(?:www\.)?twitter\.com\//i, "https://x.com/")
      .replace(/^(https?:\/\/)([^/]+)/i, (_, protocol, host) => protocol.toLowerCase() + host.toLowerCase());
    return ["url", url];
  }
  return null;
}

function specificSourceUrl(value) {
  const pair = identity(value);
  if (pair?.[0] !== "url") return "";
  try {
    const url = new URL(pair[1]);
    // Channel/home/playlist pages identify a publisher or collection, not an episode.
    if (!url.pathname.replace(/\//g, "") || /^\/(?:@|channel\/|c\/|user\/|playlist(?:\/|$))/i.test(url.pathname)
      || /^\/(?:episodes?|podcasts?|shows?|series)\/?$/i.test(url.pathname)
      || /\/(?:license|copying|terms|privacy)(?:\.(?:md|txt|html?))?\/?$/i.test(url.pathname)) return "";
    return pair[1];
  } catch { return ""; }
}

function isCaptureFolder(directory, entries, groups) {
  const root = entries[0].info.sourceRoot;
  if (!directory.startsWith(root + "/")) return false;
  const ancestors = directory.slice(root.length + 1).split("/").slice(0, -1);
  const shelf = /^(?:\d{4}(?:[-_]?\d{2}){0,2}|分类|专题|主题|归档|合集|栏目|节目|文章|collections?|categories|archives?|series|shows?|topics?|episodes?|articles?)$/i;
  if (ancestors.some(section => !shelf.test(section))) return false;
  const name = leaf(directory);
  const dated = /^(?:\d{4}-\d{2}-\d{2}|\d{8})[-_ ]+(.+)$/.exec(name);
  const subject = (dated?.[1] || name).trim();
  if (!/[\p{L}]/u.test(subject) || /(?:合集|汇总|分类目录|资料库|索引库)$|(?:^|[-_ ])(?:collections?|projects?|archives?|categories|roundups?|inbox|misc)(?:$|[-_ ])/i.test(subject)
    || /^(?:资料|文章|论文|节目|播客|视频|收集|索引|主题|附件|备份|归档|草稿|研究|材料|目录|清单|精选|drafts?|episodes?|articles?|papers?|themes?|topics?|sources?|materials?|notes?|attachments?|versions?|pdf|html|assets)(?:[-_ ]*(?:合集|资料|索引|汇总|collection|archive|\d+))*$/i.test(subject)) return false;
  const key = titleKey(subject);
  const matchesTitle = entries.some(({descriptor}) => descriptor.programIdentities?.video?.includes(name)
    || (key.length >= 6 && descriptor.titles?.includes(key)));
  const descriptive = !!dated || (key.length >= 6 && /[\p{L}\d][-_ ][\p{L}\d]/u.test(subject))
    || /[\u3400-\u9fff]{4}/.test(subject);
  if (!matchesTitle && !descriptive) return false;
  // A source explicitly dedicated to articles/episodes is itself provenance.
  // In a general-purpose vault root require an editorial document plus a
  // recognisable material role. A thematic research directory can own many
  // independent papers even if its name happens to include a date.
  if (/^(?:youtube|podcasts?|(?:[\w-]+[_-])?articles?)$/i.test(leaf(root))) return true;
  const local = entries.filter(entry => entry.physicalDirectory === directory);
  const editorial = local.filter(entry => kind(entry.file.path) === "markdown" && entry.descriptor.materialRole === "original");
  const primary = groups.map(group => group.entries.filter(entry => editorial.includes(entry))).filter(files => files.length);
  if (!primary.length) return false;
  if (primary.length > 1 && !primary[0].flatMap(entry => entry.descriptor.titles).some(title =>
    primary.every(files => files.some(entry => entry.descriptor.titles.includes(title))))) return false;
  return matchesTitle || local.some(entry => entry.descriptor.materialRole === "transcript"
    || (/^(?:original|source|paper)\.pdf$/i.test(entry.file.name) && editorial.some(article =>
      entry.descriptor.titles?.some(title => article.descriptor.titles?.includes(title)))));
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
  const result = [], external = [], program = [];
  const body = String(text).replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
  let sourceSection = false, referenceDepth = 0, fenced = false;
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const heading = /^\s*(#{1,6})\s+(.+)/.exec(line);
    if (heading) {
      const title = heading[2].replace(/[*`]/g, "").trim();
      sourceSection = /^(?:来源|原文|原始来源|原始资料|source(?:s)?|original(?: source)?)(?:\s*[：:]|\s*$)/i.test(title);
      if (referenceDepth && heading[1].length <= referenceDepth) referenceDepth = 0;
      if (!referenceDepth && referenceHeading.test(title)) referenceDepth = heading[1].length;
    }
    if (referenceDepth) continue;
    const plain = line.replace(/[*`]/g, "").replace(/^\s*[-+>\d.)\s]+/, "");
    const table = /^\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*$/.exec(line);
    const field = table ? table[1].replace(/[*`]/g, "").trim() : /^([^：:]+)[：:]/.exec(plain)?.[1].trim();
    if (/^(?:源论文|原论文|本地原文|(?:本地|论文)\s*PDF|local\s+(?:original|paper|PDF))(?:\s*[（(]\d+\s*(?:页|pages?)[)）])?$/i.test(field || "")) {
      const value = table ? table[2] : line;
      for (const match of value.matchAll(/`([^`\n]+\.(?:pdf|md|html?))`/gi)) {
        if (!/^[a-z][a-z\d+.-]*:/i.test(match[1])) result.push(match[1]);
      }
      external.push(...(value.match(/https?:\/\/[^\s<>`\])"']+/g) || []));
    }
    if (/^(?:(?:原)?(?:节目|视频|播客)(?:来源|链接|地址)|原节目收听地址|(?:episode|podcast|video)\s+(?:source|link))\s*[：:]/i.test(plain)) {
      for (const url of plain.match(/https?:\/\/[^\s<>\])"'，。；）]+/g) || []) {
        const source = specificSourceUrl(url);
        if (source) program.push(source);
      }
    }
    const sourceLine = /^(?:来源|原文(?:链接|地址|来源)?|原始来源|原始资料|原论文|论文身份|source(?:s)?|original(?: source)?|本地(?:原文)?\s*PDF)\s*[：:]/i.test(plain);
    const transcriptLine = /^(?:(?:官方|本地)(?:英文)?逐字稿|(?:official|local|original)(?:\s+(?:timestamped|english))*\s+transcript)(?:\s*\([^)]*\))?\s*[：:]/i.test(plain);
    for (const link of linksOnLine(line)) {
      const explicit = /^(?:本地(?:原文)?\s*PDF|(?:打开)?原(?:文|始)?\s*PDF(?:[（(]本地[）)])?|原文|原始来源|local\s*(?:original\s*)?PDF|original(?:\s+(?:paper|source|PDF))?)$/i.test(link.label.trim());
      const transcript = (/^(?:(?:官方|本地)(?:英文)?逐字稿|(?:official|local|original)(?:\s+(?:timestamped|english))*\s+transcript)$/i.test(link.label.trim())
        && (transcriptLine || /^(?:节目信息|节目资料|episode(?:\s+(?:information|sources))?)\s*[：:]/i.test(plain) || plain.startsWith(`[${link.label}](`)))
        || (transcriptLine && /^(?:local copy|本地副本)$/i.test(link.label.trim()) && !/^[a-z][a-z\d+.-]*:/i.test(link.target));
      if (sourceSection || sourceLine || explicit || transcript) {
        if (/^https?:\/\//i.test(link.target)) external.push(link.target);
        else result.push(link.target);
      }
    }
    if (sourceSection || sourceLine) external.push(...(plain.match(/https?:\/\/[^\s<>\])"']+/g) || []));
  }
  return { local: unique(result), external: unique(external), program: unique(program) };
}

function describeFile(file, text, metadata = {}) {
  // A freshly read body is authoritative, including removal of old properties.
  // Obsidian's metadata cache can lag behind a file edit; it is only a fallback
  // when no body has been read yet, never an overlay on newer contents.
  const format = kind(file.path);
  const fm = text === undefined ? (metadata || {}) : scalarFrontmatter(text);
  const raw = String(text || "");
  const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
  const identities = {};
  const programIdentities = {};
  let ambiguousProgramSource = false;
  const originUrls = [];
  const sources = sourceLinks(text);
  const links = sources.local;
  const sourceIdentities = {};
  const publisherHosts = new Set();
  const usableIdentity = (value, preferred = "") => {
    const pair = identity(value, preferred);
    if (pair?.[0] === "url" && !specificSourceUrl(value)) {
      try { publisherHosts.add(new URL(pair[1]).hostname); } catch {}
      return null;
    }
    return pair;
  };
  for (const source of sources.external) {
    const pair = usableIdentity(source);
    if (pair) sourceIdentities[pair[0]] = unique([...(sourceIdentities[pair[0]] || []), pair[1]]);
  }
  const addIdentity = (value, preferred = "") => {
    const pair = usableIdentity(value, preferred);
    if (/^https?:\/\//i.test(String(value || ""))) originUrls.push(String(value));
    if (pair) identities[pair[0]] = unique([...(identities[pair[0]] || []), pair[1]]);
    return pair;
  };
  for (const [field, preferred] of sourceFields) {
    const values = Array.isArray(fm[field]) ? fm[field] : [fm[field]];
    for (const value of values) {
      if (typeof value !== "string") continue;
      const pair = addIdentity(value, preferred);
      if (!pair && /^source_/.test(field) && value.trim() && !/^https?:\/\//i.test(value)) links.push(value.trim());
    }
  }
  for (const url of sources.program) addIdentity(url);
  if (typeof fm.video_id === "string" && /^[\w-]{11}$/.test(fm.video_id)) addIdentity(`https://www.youtube.com/watch?v=${fm.video_id}`);
  // Some exporters put provenance in the leading HTML comment. Only the
  // labelled source identifies the document; “linked from” is a citation.
  const exportSource = /^\s*<!--\s*(?:original\s+)?source\s*:\s*(https?:\/\/[^\s;<>]+)/i.exec(body);
  if (exportSource) addIdentity(exportSource[1]);
  const resourceDocument = !!(fm.type && typeof fm.resource === "string" && specificSourceUrl(fm.resource));
  if (resourceDocument) addIdentity(fm.resource);
  for (const field of programFields) {
    const value = fm[field];
    // Fresh unsupported list/object declarations must not silently lose their
    // other episodes and then attach to the first matching source.
    const declaration = new RegExp(`^${field}:[ \\t]*(.*)$`, "m").exec(raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] || "");
    if (Array.isArray(value) || (declaration && (!declaration[1].trim() || /^[\[{|>]/.test(declaration[1].trim())))) {
      ambiguousProgramSource = true; continue;
    }
    if (typeof value !== "string") continue;
    if ((value.match(/https?:\/\//gi) || []).length > 1) { ambiguousProgramSource = true; continue; }
    const url = specificSourceUrl(value);
    if (!url) continue;
    addIdentity(url);
    const type = field === "transcript_source" ? "transcript" : "episode";
    programIdentities[type] = unique([...(programIdentities[type] || []), url]);
  }
  const titles = [fm.title, fm.original_title, fm.originalTitle, fm.paper_title].filter(value => typeof value === "string");
  const originalTitles = [fm.original_title, fm.originalTitle, fm.paper_title].filter(value => typeof value === "string");
  const authors = [fm.author, fm.authors].filter(value => typeof value === "string");
  let visible = body;
  const reliableUrls = [...(identities.url || [])];
  const independent = /(?:synthesis|collection|anthology|survey_summary)/i.test(String(fm.type || ""))
    || /^parent_articles:\s*(?:\[.+,.+\]|\r?\n(?:[ \t]+.*\r?\n)*[ \t]+-)/m.test(raw);
  if (format === "html") {
    // Only article-level metadata, never navigation or arbitrary links in HTML.
    for (const match of raw.matchAll(/<(?:title|h1)\b[^>]*>([\s\S]*?)<\/(?:title|h1)>/gi)) titles.push(plainText(match[1]));
    for (const tag of raw.match(/<(?:meta|link)\b[^>]*>/gi) || []) {
      const attrs = {};
      for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/g)) attrs[match[1].toLowerCase()] = plainText(match[3]);
      const key = (attrs.property || attrs.name || attrs.rel || "").toLowerCase();
      if (["og:title", "twitter:title", "citation_title"].includes(key)) titles.push(attrs.content);
      if (["og:url", "canonical", "citation_pdf_url", "citation_doi", "citation_arxiv_id"].includes(key)) {
        const pair = addIdentity(attrs.content || attrs.href, key === "citation_doi" ? "doi" : key === "citation_arxiv_id" ? "arxiv" : "");
        if (pair?.[0] === "url") reliableUrls.push(pair[1]);
      }
    }
    visible = plainText(raw.replace(/<(?:script|style|nav|footer)\b[^>]*>[\s\S]*?<\/(?:script|style|nav|footer)>/gi, "").replace(/<\/(?:p|h[1-6]|div|li|section)>/gi, "\n"));
  } else if (format === "markdown") {
    const firstHeading = /^#\s+(.+)$/m.exec(body);
    if (firstHeading) {
      titles.push(firstHeading[1]);
      for (const match of firstHeading[1].matchAll(/《([^》]+)》/g)) titles.push(match[1]);
    }
  } else {
    const pdfTitle = metadata.pdfTitle || metadata.title || metadata.Title;
    if (typeof pdfTitle === "string" && !/^\s*(?:untitled|Microsoft|Word|arXiv|[A-Za-z]:\\)/i.test(pdfTitle)) {
      titles.push(pdfTitle);
      if (pdfTitle.includes(" | ")) titles.push(pdfTitle.split(" | ")[0]);
    }
    const nameId = /(?:^|[-_ ])(?:arxiv[-_]?)?(\d{4}\.\d{4,5})(?:v\d+)?$/i.exec(stem(file.path));
    if (nameId) addIdentity(nameId[1], "arxiv");
  }
  // Metadata at the beginning identifies this work. Bibliographies, ordinary
  // discussion links and later citations cannot identify or bridge articles.
  const headLines = visible.split(/\r?\n/).filter(line => line.trim()).slice(0, 45);
  let fenced = false;
  for (const line of headLines) {
    if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const clean = line.replace(/[*`]/g, "").replace(/^\s*[#>\-+\s]+/, "");
    if (/^(?:\d+[.)]?\s*)?(?:参考文献|相关阅读|相关论文|references|bibliography|related works?)\s*[:：]?$/i.test(clean.trim())) break;
    const sourceHeader = /^(?:来源|链接|原帖|原文(?:链接|地址|来源)?|原始(?:链接|来源|资料)|原论文|论文(?:身份|信息)?|阅读(?:论文|版本)|article|source(?:s)?|original(?: source)?)\s*[：:]/i.test(clean);
    const originalTitle = /^(?:原题|原文标题|英文标题|original\s+title)\s*[:：]\s*(.+)/i.exec(clean);
    if (originalTitle) { titles.push(originalTitle[1]); originalTitles.push(originalTitle[1]); }
    const author = /^(?:作者|author)\s*[:：]\s*(.+)/i.exec(clean);
    if (author) authors.push(author[1]);
    if (sourceHeader) for (const url of clean.match(/https?:\/\/[^\s<>\])"']+/g) || []) addIdentity(url);
    const ownArxiv = format !== "pdf" && (/^(?:arxiv\s*[:：]?|论文身份\s*[:：])/i.test(clean) || sourceHeader);
    if (ownArxiv) for (const id of clean.match(/\d{4}\.\d{4,5}(?:v\d+)?/g) || []) addIdentity(id, "arxiv");
    if (/^doi\s*[:：]/i.test(clean)) addIdentity(clean.replace(/^doi\s*[:：]\s*/i, ""), "doi");
  }
  if (format === "markdown" && guideName(file.name || file.path)) {
    const introduction = body.split(/^##\s/m)[0].slice(0, 1800);
    const introIds = unique(Array.from(introduction.matchAll(/arxiv(?:\s*[:：]\s*|\.org\/(?:abs|pdf|html)\/)(\d{4}\.\d{4,5})(?:v\d+)?/gi), match => match[1]));
    if (introIds.length === 1) addIdentity(introIds[0], "arxiv");
  }
  if (format === "html") {
    const beforeReferences = visible.split(/\n\s*(?:参考文献|references|bibliography)\s*\n/i)[0];
    const ids = unique(Array.from(beforeReferences.matchAll(/^\s*arxiv\s*:\s*(\d{4}\.\d{4,5})(?:v\d+)?\s*$/gim), match => match[1]));
    if (ids.length === 1) addIdentity(ids[0], "arxiv");
  }
  // PDF page text often wraps the title over several lines. These bounded
  // header candidates are compared exactly with a known title, not fuzzily.
  if (format === "pdf") {
    const firstPage = raw.split("\f")[0];
    for (const match of firstPage.matchAll(/^\s*arxiv\s*:\s*(\d{4}\.\d{4,5})(?:v\d+)?(?:\s+\[[^\]\r\n]+\])?(?:\s+\d{1,2}\s+[a-z]+\s+\d{4})?\s*$/gim)) addIdentity(match[1], "arxiv");
    // PDF.js may concatenate the rotated arXiv watermark with the page number
    // or a copyright footer. Its subject/date signature still identifies it.
    for (const match of firstPage.matchAll(/\barxiv\s*:\s*(\d{4}\.\d{4,5})(?:v\d+)?\s+\[[^\]\r\n]+\]\s+\d{1,2}\s+[a-z]+\s+\d{4}\s*(?:\n|$)/gi)) addIdentity(match[1], "arxiv");
    const header = firstPage.slice(0, 1400).normalize("NFKC").replace(/([\u3400-\u9fff])[ \t]+(?=[\u3400-\u9fff])/g, "$1")
      .replace(/(https?:)\s*\n\s*(\/\/)/g, "$1$2").replace(/(https?:\/\/[^\s]+\/)\s*\n\s*(?=[\w-])/g, "$1");
    const source = /(?:^|[\s|])(?:source|url|link|原文(?:链接|地址)?|原始(?:链接|来源)|来源|链接)\s*[:：]\s*["']?(https?:\/\/[^\s<>\])"']+)/i.exec(header);
    if (source && !/[-_/?=]$/.test(source[1])) {
      const pair = addIdentity(source[1]);
      if (pair?.[0] === "url" && /\/status\/\d{10,}/.test(pair[1])) reliableUrls.push(pair[1]);
    }
    const pdfInlineTitle = /(?:^|\s)title\s*:\s*(["'])(.*?)\1/i.exec(header);
    if (pdfInlineTitle) titles.push(pdfInlineTitle[2]);
    const lines = headLines.map(line => line.trim()).filter(line => line && !/^(?:arxiv\s*:|https?:\/\/|\d+\s*$|\d{1,4}[-/]\d{1,2}[-/]\d{1,4}|[A-Z]+-\d+\s*$|published\s+(?:[a-z]+|\d)|preprint\s*$)/i.test(line));
    // Header prefix only: scanning every first-page line would mistake common
    // author affiliations or translation disclaimers for a shared title.
    for (let size = 1; size <= 4; size++) titles.push(lines.slice(0, size).join(" "));
    if (lines[0]?.includes(" | ")) titles.push(lines[0].split(" | ")[0]);
    if (!pdfInlineTitle && /^title\s*:/i.test(lines[0] || "")) titles.push(lines[0].replace(/^title\s*:\s*/i, "").split(/\s+(?:author|date|source)\s*:/i)[0]);
  }
  const role = supportName(file.name || file.path) ? "support" : guideName(file.name || file.path) ? "guide" : "original";
  const documentType = String(fm.type || "");
  const filename = stem(file.name || file.path);
  const maintenance = /^(?:status|install(?:ation)?|maintenance|changelog|license|contributing|todo|维护(?:说明|记录|日志)?|安装说明|变更记录|状态记录)(?:[._-](?:en|zh)(?:-cn)?)?$/.test(filename);
  const ownResearch = /^(?:[-*>\s]*)(?:研究方法|methodology)\s*[*：:\s]+[^\n]*(?:[2-9]\d*\s*(?:个|类|份)?\s*独立来源|multiple independent sources|[2-9]\d*\s+independent sources)/im.test(body);
  const transcript = format === "markdown" && !/(?:blog|article|解读|导读)/i.test(documentType + " " + filename)
    && (/(?:transcript|逐字稿|转写稿|字幕稿)/i.test(documentType + " " + filename) || /(?:[（(](?:机器)?转写稿[)）]|官方逐字稿与章节索引)/.test(titles[0] || ""));
  const sourceList = format === "markdown" && /^(?:sources?|资料来源|来源清单)(?:[._-](?:en|zh)(?:-cn)?)?$/.test(filename);
  const referenceSheet = links.length > 0 && /(?:速查表|^checklist$|quick[-_ ]reference(?:[-_ ]sheet)?$)/i.test(filename);
  const ambiguousSourceDeclaration = role === "support" && sourceFields.some(([field]) => {
    const value = fm[field];
    const declaration = new RegExp(`^${field}:[ \\t]*(.*)(?:\\r?\\n([ \\t]+[^\\r\\n]*))?`, "m").exec(raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] || "");
    return (value && typeof value === "object") || (declaration && (/^[\[{|>]/.test(declaration[1].trim())
      || (!declaration[1].trim() && declaration[2]?.trim())));
  });
  const videos = unique((identities.url || []).flatMap(url => /^https:\/\/www\.youtube\.com\/watch\?v=([\w-]+)$/.exec(url)?.[1] || []));
  if (videos.length) programIdentities.video = videos;
  const filenameLanguage = /(?:^|[._-])(zh|en)(?:[-_]cn)?(?:[._-]|$)/i.exec(stem(file.path))?.[1]?.toLowerCase();
  const language = String(fm.language || fm.lang || filenameLanguage || "").toLowerCase().split(/[-_]/)[0];
  const sourceLanguage = String(fm.source_language || fm.original_language || "").toLowerCase().split(/[-_]/)[0];
  const content = visible.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").slice(0, 30000);
  const paragraphs = format === "html" ? Array.from(raw.slice(0, 150000).matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi), match => plainText(match[1])) : content.split(/\n\s*\n/);
  const contentKeys = unique([...paragraphs, ...content.split(/\n|(?<=[.!?。！？])\s+/)].filter(part => !/(?:以下内容为外部文章|安全警告|由\s*AI\s*翻译|版权所有|all rights reserved)/i.test(part))
    .map(titleKey).filter(part => part.length >= 96).slice(0, 160).map(fingerprint));
  const authorKeys = unique(authors.map(value => value.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").split(/[,，（(·|]/)[0]).map(titleKey).filter(key => key.length >= 5));
  const translationDeclared = /(?:translat|中文翻译)/i.test(String(fm.type || "")) || /(?:翻译底本|为底本|译自|translated\s+from|本文.*翻译|由\s*AI\s*翻译|外部文章的翻译版本)/i.test(body.slice(0, 1800));
  const archivedTranslation = /(?:以|依据|根据).{0,40}(?:已保存|存档).{0,30}同作者.{0,50}(?:翻译底本|为底本)/s.test(body.slice(0, 1800));
  const thread = /(?:#\s*Thread\b|推文串|推文数量)/i.test(body.slice(0, 500));
  const threadLinks = thread ? unique(body.match(/https?:\/\/t\.co\/[a-z\d]+/gi) || []) : [];
  const threadTimes = thread ? unique(Array.from(body.matchAll(/^\s*#{2,4}[^\n]*(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})/gm), match => match[1])) : [];
  return { identities, sourceIdentities, sourceLinks: unique(links), role, programIdentities, ambiguousProgramSource, ambiguousSourceDeclaration: !!ambiguousSourceDeclaration,
    materialRole: transcript ? "transcript" : sourceList || referenceSheet ? "support" : role,
    separateFromFolder: maintenance || resourceDocument || ownResearch,
    publisherHosts: [...publisherHosts],
    titles: unique(titles.map(usefulTitle).filter(Boolean)), language, sourceLanguage,
    family: fileFamily(file.path), reliableUrls: unique(format === "markdown" ? identities.url || [] : reliableUrls), independent,
    originUrls: unique(originUrls), originalTitles: unique(originalTitles.map(usefulTitle).filter(Boolean)),
    authorKeys, translationDeclared, archivedTranslation, contentKeys, threadLinks, threadTimes,
  };
}

function groupFiles(files, options) {
  const { describe, canonical, rootInfo } = options;
  const directories = new Map();
  const markdownDirectories = new Set(files.filter(file => kind(file.path) === "markdown").map(file => parent(file.path)));
  for (const file of files) {
    const info = rootInfo(file.path);
    if (!info) continue;
    const physicalDirectory = parent(file.path);
    let directory = physicalDirectory;
    // An explicitly named attachment folder is a search scope, not membership
    // evidence. It may only join its parent's work through identity or title.
    if (kind(file.path) !== "markdown" && /^(?:pdf|html|assets|attachments)$/i.test(leaf(directory)) && markdownDirectories.has(parent(directory))) directory = parent(directory);
    // Explicit version folders can share a search scope. Identity/title evidence
    // is still required; arbitrary sibling article directories remain separate.
    if (/^(?:\d{4}-\d{2}-\d{2}[-_])?v\d+$/i.test(leaf(directory))) directory = parent(directory);
    if (!directories.has(directory)) directories.set(directory, []);
    directories.get(directory).push({ file, descriptor: describe(file) || describeFile(file), info, physicalDirectory });
  }
  const output = [];
  for (const [directory, unsorted] of directories) {
    const entries = unsorted.sort((a, b) => a.file.path.localeCompare(b.file.path));
    const groups = entries.map(entry => ({ entries: [entry], reasons: {} }));
    const owner = new Map(entries.map((entry, i) => [entry.file.path, groups[i]]));
    const identityEntries = group => {
      const core = group.entries.filter(entry => entry.descriptor.role !== "support");
      // A support-only candidate must be checked against its own declarations.
      // Once attached, its aliases never become the core work's identity.
      return core.length ? core : group.entries;
    };
    const identities = group => {
      const values = {};
      for (const entry of identityEntries(group)) {
        for (const [type, ids] of Object.entries(entry.descriptor.identities || {})) values[type] = unique([...(values[type] || []), ...ids]);
      }
      return values;
    };
    const programIds = group => {
      const values = {};
      for (const entry of identityEntries(group)) for (const [type, ids] of Object.entries(entry.descriptor.programIdentities || {})) {
        values[type] = unique([...(values[type] || []), ...ids]);
      }
      return values;
    };
    const ambiguousProgramEntries = new Set();
    const shared = (left, right, types) => types.some(type => (left[type] || []).some(id => right[type]?.includes(id)));
    const translationEvidence = (a, b) => a.entries.some(left => b.entries.some(right => {
      const x = left.descriptor, y = right.descriptor;
      if (left.physicalDirectory !== right.physicalDirectory || !canonical(left.file.name) || !canonical(right.file.name)) return false;
      const originAuthors = descriptor => unique((descriptor.originUrls || []).flatMap(url => /^https?:\/\/(?:x|twitter)\.com\/([^/]+)\/(?:status|article)\//i.exec(url)?.[1]?.toLowerCase() || []));
      const sameOriginAuthor = originAuthors(x).some(author => author !== "i" && originAuthors(y).includes(author));
      if (sameOriginAuthor && x.language !== y.language && (x.translationDeclared || y.translationDeclared)
        && (x.threadLinks || []).filter(link => y.threadLinks?.includes(link)).length >= 3
        && (x.threadTimes || []).filter(time => y.threadTimes?.includes(time)).length >= 2) return true;
      if (x.language !== y.language && ((x.originalTitles || []).some(title => y.titles?.includes(title)) || (y.originalTitles || []).some(title => x.titles?.includes(title)))) return true;
      const sameAuthor = (x.authorKeys || []).some(key => (y.authorKeys || []).some(other => key === other || (Math.min(key.length, other.length) >= 6 && (key.startsWith(other) || other.startsWith(key)))));
      if (sameAuthor) {
        if (x.language !== y.language && (x.archivedTranslation || y.archivedTranslation)) return true;
        const common = (x.contentKeys || []).filter(key => y.contentKeys?.includes(key));
        if (common.length >= 2 || common.some(key => Number(key.split(":")[0]) >= 180)) return true;
        const slugMatches = (translated, original) => translated.translationDeclared && (translated.originUrls || []).some(url => {
          const slug = titleKey(url.replace(/[?#].*$/, "").replace(/\/$/, "").split("/").pop());
          return slug.length >= 12 && (original.titles || []).some(title => title.endsWith(slug) && title.length - slug.length <= 3);
        });
        if (x.language !== y.language && (slugMatches(x, y) || slugMatches(y, x))) return true;
      }
      if (!x.language || !y.language || x.language === y.language || !(x.sourceLanguage === y.language || y.sourceLanguage === x.language)) return false;
      // X's article entity and its publishing post have different URLs. This
      // alias needs both the same author and explicit translation provenance.
      return (x.originUrls || []).some(url => (y.originUrls || []).some(other => {
        const l = /^https?:\/\/x\.com\/([^/]+)\/status\/([^/?#]+)/i.exec(url);
        const r = /^https?:\/\/x\.com\/([^/]+)\/status\/([^/?#]+)/i.exec(other);
        return l && r && l[1].toLowerCase() === r[1].toLowerCase() && /^QXJ0aWNsZUVudGl0eT/.test(l[2]) !== /^QXJ0aWNsZUVudGl0eT/.test(r[2]);
      }));
    }));
    const formatCopyEvidence = (a, b) => a.entries.some(left => b.entries.some(right => {
      if (kind(left.file.path) === "markdown" && kind(right.file.path) === "markdown") return false;
      const x = left.descriptor, y = right.descriptor;
      if (!(x.titles || []).some(title => y.titles?.includes(title))) return false;
      const base = url => url.replace(/[?#].*$/, "").replace(/\/$/, "");
      if (!(x.identities?.url || []).some(url => (y.identities?.url || []).some(other => base(url) === base(other)))) return false;
      const common = (x.contentKeys || []).filter(key => y.contentKeys?.includes(key));
      return common.some(key => Number(key.split(":")[0]) >= 96);
    }));
    const conflicts = (a, b) => {
      const left = identities(a), right = identities(b);
      if ([a, b].some(group => group.entries.some(entry => entry.descriptor.readError))) return true;
      if ([a, b].some(group => group.entries.some(entry => entry.descriptor.ambiguousProgramSource || entry.descriptor.ambiguousSourceDeclaration || ambiguousProgramEntries.has(entry)))) return true;
      if ([a, b].some(group => group.entries.some(entry => entry.descriptor.independent))
        && !a.entries.every(x => b.entries.every(y => x.physicalDirectory === y.physicalDirectory && stem(x.file.path) === stem(y.file.path)))) return true;
      // A DOI/arXiv mismatch is decisive; multiple URLs can be aliases of one
      // work. URL differences still require corroboration before joining.
      if (strongTypes.some(type => (left[type] || []).length > 1 || (right[type] || []).length > 1)) return true;
      if (strongTypes.some(type => left[type] && right[type] && !shared(left, right, [type]))) return true;
      const programsLeft = programIds(a), programsRight = programIds(b);
      if (["video", "episode"].some(type => (programsLeft[type] || []).length > 1 || (programsRight[type] || []).length > 1
        || (programsLeft[type] && programsRight[type] && !shared(programsLeft, programsRight, [type])))) return true;
      const reliable = group => unique(identityEntries(group).flatMap(entry => entry.descriptor.reliableUrls === undefined ? entry.descriptor.identities?.url || [] : entry.descriptor.reliableUrls));
      return reliable(a).length && reliable(b).length && !shared(left, right, ["url"])
        && !shared(left, right, strongTypes) && !translationEvidence(a, b) && !formatCopyEvidence(a, b);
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
    const sharesTitle = (a, b) => a.entries.some(left => b.entries.some(right =>
      left.descriptor.role !== "support" && right.descriptor.role !== "support"
      && (kind(left.file.path) !== "markdown" || kind(right.file.path) !== "markdown")
      && (left.descriptor.titles || []).some(title => (right.descriptor.titles || []).some(other => title === other
        || ((kind(left.file.path) === "markdown") !== (kind(right.file.path) === "markdown") && Math.min(title.length, other.length) >= 40
          && Math.min(title.length, other.length) / Math.max(title.length, other.length) >= 0.7 && (title.startsWith(other) || other.startsWith(title)))))));
    // Exact format peers, not every PDF or HTML sitting in the same directory.
    for (const entry of entries) {
      const peers = entries.filter(other => other.physicalDirectory === entry.physicalDirectory && stem(other.file.path) === stem(entry.file.path));
      if (peers.filter(other => kind(other.file.path) === "markdown").length > 1) continue;
      for (const other of peers) join(owner.get(entry.file.path), owner.get(other.file.path), "same-stem-format");
    }
    // A transcript with one page alias must not pick the first of two different
    // videos claiming that page. Compute ambiguity before any identity joins.
    const ambiguousPrograms = [];
    for (const group of current().filter(group => Object.keys(programIds(group)).length)) {
      const matches = current().filter(other => other !== group && other.entries.some(coreMarkdown) && sharesIdentity(group, other) && !conflicts(group, other));
      if (matches.some(a => matches.some(b => a !== b && conflicts(a, b)))) ambiguousPrograms.push(...group.entries);
    }
    for (const entry of ambiguousPrograms) ambiguousProgramEntries.add(entry);
    for (const a of entries.filter(entry => entry.descriptor.role !== "support")) {
      for (const b of entries.filter(entry => entry.descriptor.role !== "support")) {
        const left = owner.get(a.file.path), right = owner.get(b.file.path);
        if (left !== right && sharesIdentity(left, right)) join(left, right, "same-work-identity");
      }
    }
    // A descriptive PDF filename can preserve its explicit language/revision
    // family even when a conversion omitted metadata; bare generic names cannot.
    for (const entry of entries.filter(item => kind(item.file.path) !== "markdown" && item.descriptor.family?.length >= 12)) {
      for (const other of entries.filter(item => kind(item.file.path) !== "markdown" && item.physicalDirectory === entry.physicalDirectory && item.descriptor.family === entry.descriptor.family)) {
        join(owner.get(entry.file.path), owner.get(other.file.path), "named-format-family");
      }
    }
    const canonicalEntries = entries.filter(entry => coreMarkdown(entry) && !entry.descriptor.independent && canonical(entry.file.name));
    for (const folder of unique(canonicalEntries.map(entry => entry.physicalDirectory))) {
      const family = canonicalEntries.filter(entry => entry.physicalDirectory === folder);
      const canonicalGroups = unique(family.map(entry => owner.get(entry.file.path)));
      // An unknown article.md cannot bridge two explicitly different works.
      if (!canonicalGroups.some(a => canonicalGroups.some(b => a !== b && conflicts(a, b)))) {
        for (const entry of family.slice(1)) join(owner.get(family[0].file.path), owner.get(entry.file.path), "article-version-family");
      }
    }
    const versionFolder = entry => /^(?:\d{4}-\d{2}-\d{2}[-_])?v\d+$/i.test(leaf(entry.physicalDirectory));
    for (const a of entries.filter(entry => coreMarkdown(entry) && versionFolder(entry))) {
      for (const b of entries.filter(entry => coreMarkdown(entry) && versionFolder(entry) && entry.physicalDirectory !== a.physicalDirectory)) {
        if ((a.descriptor.titles || []).some(title => b.descriptor.titles?.includes(title))) join(owner.get(a.file.path), owner.get(b.file.path), "named-document-revision");
      }
    }
    // Confirm version families first. An unidentified format can then join only
    // one compatible work; a shared truncated title never bridges two works.
    for (const group of current()) {
      if (!group.entries.length || group.entries.some(coreMarkdown)) continue;
      const matches = current().filter(other => other !== group && !conflicts(group, other) && sharesTitle(group, other));
      const coreMatches = matches.filter(other => other.entries.some(coreMarkdown));
      if (coreMatches.length === 1) join(coreMatches[0], group, "same-work-title");
      else if (!coreMatches.length && matches.length === 1) join(matches[0], group, "same-work-title");
    }
    const unresolvedSources = new Set();
    const localTargets = entry => {
      const result = [];
      for (let link of entry.descriptor.sourceLinks || []) {
        try { link = decodeURIComponent(link); } catch {}
        link = link.split("|")[0].split("#")[0].trim();
        if (!link || /^[a-z][a-z\d+.-]*:/i.test(link)) { unresolvedSources.add(entry); continue; }
        const candidates = unique([normalizePath(link), normalizePath(directory + "/" + link)]);
        const matches = entries.filter(other => other !== entry && (candidates.some(path => other.file.path === path || (!/\.(?:md|pdf|html?)$/i.test(path) && other.file.path === path + ".md"))
          || (/^(?:~\/|\/)/.test(link) && link.endsWith("/" + other.file.path))));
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
      let candidates = unique(local.map(target => owner.get(target.file.path)));
      let reason = "unique-local-work-sidecar";
      // Explicit paper IDs or concrete source URLs can identify one local work.
      // All declarations must belong to that work; a sidecar cannot introduce
      // a foreign alias or bridge its multiple sources together.
      const external = entry.descriptor.sourceIdentities || {};
      const ownSources = entry.descriptor.identities || {};
      const declared = {};
      for (const values of [external, ownSources]) for (const [type, ids] of Object.entries(values)) declared[type] = unique([...(declared[type] || []), ...ids]);
      const agreesWith = group => {
        const target = identities(group);
        return Object.entries(declared).every(([type, ids]) => ids.every(id => target[type]?.includes(id)));
      };
      if (!local.length && !unresolvedSources.has(entry) && Object.keys(declared).length
        && strongTypes.every(type => (declared[type] || []).length <= 1)
        && (strongTypes.some(type => declared[type]?.length === 1) || (declared.url || []).some(specificSourceUrl))) {
        candidates = current().filter(group => group.entries.some(item => coreMarkdown(item) && item.physicalDirectory === entry.physicalDirectory)
          && agreesWith(group) && !hasForeignSources(entry, group) && !conflicts(owner.get(entry.file.path), group));
        reason = "unique-source-work-sidecar";
      }
      if (candidates.length !== 1 || candidates[0] === owner.get(entry.file.path)) continue;
      if (!candidates[0].entries.some(coreMarkdown) || local.some(target => target.descriptor.role === "support") || hasForeignSources(entry, candidates[0])) continue;
      if (!agreesWith(candidates[0])) continue;
      // Explicit identity on a sidecar, if present, must also agree with its owner.
      const ownIdentity = { entries: [{ ...entry, descriptor: { ...entry.descriptor, role: "original" } }] };
      if (conflicts(ownIdentity, candidates[0])) continue;
      join(candidates[0], owner.get(entry.file.path), reason);
    }
    // Language/enriched format peers can belong to the one confirmed article
    // family. A random PDF beside a solitary Markdown is not evidence of kinship.
    const articleFamilies = current().filter(group => group.entries.some(entry => coreMarkdown(entry) && canonical(entry.file.name)));
    if (articleFamilies.length === 1) {
      for (const entry of entries) {
        const candidate = owner.get(entry.file.path);
        if (entry.physicalDirectory === directory && kind(entry.file.path) !== "markdown" && canonical(entry.file.name) && candidate.entries.every(item => kind(item.file.path) !== "markdown")) {
          join(articleFamilies[0], candidate, "article-format-family");
        }
      }
    }
    // A direct, single-capture folder supplies the default owner for its local
    // material, including newly named manuscripts that have no frontmatter.
    // Test the whole set before joining: an unidentified file cannot become
    // the tie-breaker between two incompatible works sharing a folder.
    if (isCaptureFolder(directory, entries, current())) {
      const material = current().filter(group => group.entries.some(entry => entry.descriptor.role !== "support" || entry.descriptor.materialRole === "transcript")
        && group.entries.every(entry =>
        entry.physicalDirectory === directory && !entry.descriptor.independent && !entry.descriptor.separateFromFolder && !entry.descriptor.readError
        && !entry.descriptor.ambiguousProgramSource && !entry.descriptor.ambiguousSourceDeclaration
        && !ambiguousProgramEntries.has(entry) && !ambiguousTargets.has(entry) && !unresolvedSources.has(entry)));
      const localEntries = new Set(material.flatMap(group => group.entries));
      const candidates = material.filter(group => group.entries.every(entry =>
        targets.get(entry).every(target => localEntries.has(target))
        && Object.values(entry.descriptor.sourceIdentities || {}).every(ids => ids.length <= 1)));
      // A labelled source in a section can disprove folder membership even
      // when it was insufficient to identify that file on a shared shelf.
      const folderClaims = group => {
        const claims = identities(group);
        for (const entry of identityEntries(group)) for (const [type, ids] of Object.entries(entry.descriptor.sourceIdentities || {})) {
          claims[type] = unique([...(claims[type] || []), ...ids]);
        }
        return claims;
      };
      const compatible = (a, b) => {
        if (conflicts(a, b)) return false;
        const left = folderClaims(a), right = folderClaims(b);
        if (strongTypes.some(type => left[type]?.length && right[type]?.length && !shared(left, right, [type]))) return false;
        if (shared(left, right, ["url", ...strongTypes]) || translationEvidence(a, b) || formatCopyEvidence(a, b)) return true;
        if (left.url?.length && right.url?.length) return false;
        // Publisher pages can qualify competing origin declarations but are
        // never positive evidence that two articles are the same work.
        const publishers = (group, claims) => unique([...group.entries.flatMap(entry => entry.descriptor.publisherHosts || []),
          ...(claims.url || []).flatMap(url => { try { return [new URL(url).hostname]; } catch { return []; } })]);
        const leftHosts = publishers(a, left), rightHosts = publishers(b, right);
        return !leftHosts.length || !rightHosts.length || leftHosts.some(host => rightHosts.includes(host));
      };
      if (candidates.length > 1 && candidates.every((a, i) => candidates.slice(i + 1).every(b => compatible(a, b)))) {
        const primary = candidates.find(group => group.entries.some(coreMarkdown));
        if (primary) for (const group of candidates) join(primary, group, "single-work-folder");
      }
    }
    for (const group of current()) {
      group.entries.sort((a, b) => a.file.path.localeCompare(b.file.path));
      const core = group.entries.filter(coreMarkdown);
      const guide = core.find(entry => entry.descriptor.role === "guide" && entry.descriptor.materialRole !== "transcript");
      const original = core.find(entry => /^article\.md$/i.test(entry.file.name));
      const article = core.find(entry => !["support", "transcript"].includes(entry.descriptor.materialRole));
      const anchor = original || guide || article || core[0] || group.entries.find(entry => kind(entry.file.path) === "markdown") || group.entries[0];
      const canonicalCount = core.filter(entry => canonical(entry.file.name)).length;
      const familyCount = current().filter(candidate => candidate.entries.some(entry => coreMarkdown(entry) && canonical(entry.file.name))).length;
      const legacyDirectory = canonicalCount > 1 && familyCount === 1;
      const multipleMarkdown = group.entries.filter(entry => kind(entry.file.path) === "markdown").length > 1;
      const groupType = multipleMarkdown ? "directory" : "single-file";
      const roles = {};
      for (const entry of group.entries) {
        let role = ["support", "transcript"].includes(entry.descriptor.materialRole) ? entry.descriptor.materialRole : entry.descriptor.role;
        if (kind(entry.file.path) === "html" && role !== "support") role = "format";
        roles[entry.file.path] = {
          role, reason: group.reasons[entry.file.path] || "independent-file",
          ...(role === "transcript" ? { label: "逐字稿" } : {}),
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
