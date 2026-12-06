"use strict";

const englishFunctionWords = new Set(
  ("a an the am is are be been being was were and or but if as at by for from of on to with into about " +
   "we you they he she it i me my our your their its this that these those there here not no only " +
   "who what where when why how which can could will would should might must may do does did done " +
   "have has had than then because since before after while although through between under over " +
   "some any all every both each very more most less so such also like other much many just").split(" ")
);

function versionPath(version) {
  return version.path || version.file?.path || "";
}

function filename(path) {
  return String(path || "").split("/").pop();
}

function isEnglishHint(path, frontmatter) {
  const language = frontmatter.match(/^\s*(?:lang|language)\s*:\s*["']?([^"'\s#]+)/im)?.[1];
  return /^(?:en(?:[-_][a-z0-9]+)*|english)$/i.test(language || "") ||
    /(?:^|[._-])(?:en(?:[-_](?:us|gb|ca|au|nz))?|english)\.md$/i.test(filename(path));
}

function markdownBody(markdown) {
  const lines = markdown
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<pre\b[^>]*>[\s\S]*?<\/pre\s*>/gi, "")
    .split(/\r?\n/);
  const body = [];
  let fence = null;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const fenceMarker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (fenceMarker && fenceMarker[1][0] === fence[0] &&
          fenceMarker[1].length >= fence.length && !fenceMarker[2].trim()) fence = null;
      continue;
    }
    if (fenceMarker) {
      fence = fenceMarker[1];
      body.push("");
      continue;
    }
    const setextHeading = line.trim() && /^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[index + 1] || "");
    const standaloneLink = /^\s*(?:[-*+]\s+|\d+\.\s+)?(?:\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]*\))\s*$/.test(line);
    if (setextHeading || standaloneLink || /^(?: {4}|\t| {0,3}(?:#{1,6}(?:\s|$)|>|\[[^\]]+\]:))/.test(line)) {
      body.push("");
      continue;
    }
    body.push(line);
  }
  return body
    .join("\n")
    .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, (_, __, label) => label || " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(`+)[^`\n]*?\1/g, " ")
    .replace(/<[^>\n]*>|https?:\/\/[^\s<>)]+/gi, " ")
    // Consecutive timestamped captions are prose, even if each caption
    // contains only a few words and is separated by a Markdown paragraph.
    .replace(/(^[ \t]*\d{1,2}:\d{2}(?::\d{2})?[ \t]+[^\n]+)\n(?:[ \t]*\n)+(?=[ \t]*\d{1,2}:\d{2}(?::\d{2})?[ \t])/gm, "$1\n");
}

function isEnglishMarkdown(markdown, path = "") {
  const source = String(markdown || "").replace(/^\uFEFF/, "");
  if (path && !/\.(?:md|markdown)$/i.test(path)) return false;
  const frontmatter = source.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/);
  const englishHint = isEnglishHint(path, frontmatter?.[1] || "");
  const body = markdownBody(frontmatter ? source.slice(frontmatter[0].length) : source);
  let englishWords = 0;
  let otherText = 0;
  for (const paragraph of body.split(/\n[ \t]*\n/)) {
    const words = paragraph.toLowerCase().match(/[a-z]+(?:['’][a-z]+)?/g) || [];
    const nonLatinLetters = paragraph.replace(/\p{Script=Latin}/gu, "").match(/\p{L}/gu)?.length || 0;
    const grammarWords = new Set(words.filter(word => englishFunctionWords.has(word)));
    // Count sustained prose rather than counting English names or source links
    // against a Chinese paragraph. A hint only lowers the bar for short prose.
    const englishProse = words.length >= (englishHint ? 5 : 8) &&
      grammarWords.size >= (englishHint ? 2 : 3) && nonLatinLetters <= words.length / 3;
    if (englishProse) englishWords += words.length;
    else otherText += words.length + nonLatinLetters / 2;
  }
  return englishWords >= (englishHint ? 5 : 8) && englishWords >= otherText * 1.5;
}

function editorialRank(version) {
  const name = filename(versionPath(version));
  const role = String(version.materialRole || version.role || "");
  if (/transcript|逐字稿|字幕稿|转写稿/i.test(name + " " + role)) return 0;
  if (/^(?:article|original|paper)(?:[._-](?:en(?:[-_][a-z0-9]+)*|english))?\.(?:md|markdown)$/i.test(name)) return 3;
  if (/^(?:article|original|originalMd|paper|editorial)$/i.test(role)) return 2;
  return 1;
}

function selectEnglishVersion(versions, rememberedPath) {
  const remembered = rememberedPath && versions.find(version => versionPath(version) === rememberedPath);
  if (remembered) return remembered;
  if (versions.length === 1) return versions[0];
  const ranked = versions.map(version => ({ version, rank: editorialRank(version) }));
  const bestRank = Math.max(...ranked.map(entry => entry.rank));
  const best = ranked.filter(entry => entry.rank === bestRank);
  return bestRank >= 2 && best.length === 1 ? best[0].version : null;
}

module.exports = { isEnglishMarkdown, selectEnglishVersion };
