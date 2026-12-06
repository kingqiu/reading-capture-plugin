"use strict";

const ENGLISH_DICTIONARY_FILE = "english-dictionary.tsv.gz";
let dictionaryPromise;

async function unpack(data) {
  if (typeof globalThis.DecompressionStream === "function") {
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  try {
    const { gunzip } = require("zlib");
    return await new Promise((resolve, reject) => {
      gunzip(Buffer.from(data), (error, bytes) => error ? reject(error) : resolve(bytes));
    });
  } catch (error) {
    throw new Error("无法打开本地英汉词典。", { cause: error });
  }
}

async function loadDictionary(readDictionary) {
  const bytes = await unpack(await readDictionary());
  if (!bytes.length) throw new Error("本地英汉词典文件为空。");
  // Keep the sorted text and a compact table of its line offsets. Only decode the
  // matching record, instead of creating hundreds of thousands of JS strings.
  let count = 1;
  for (let i = 0; i < bytes.length - 1; i++) if (bytes[i] === 10) count++;
  const offsets = new Uint32Array(count + 1);
  let row = 1;
  for (let i = 0; i < bytes.length - 1; i++) if (bytes[i] === 10) offsets[row++] = i + 1;
  offsets[count] = bytes.length;
  return { bytes, offsets, decoder: new TextDecoder() };
}

function compareWord(bytes, start, word) {
  for (let i = 0; i < word.length; i++) {
    const byte = bytes[start + i];
    if (byte === 9) return -1;
    const difference = byte - word.charCodeAt(i);
    if (difference) return difference;
  }
  return bytes[start + word.length] === 9 ? 0 : 1;
}

function findEntry(dictionary, word) {
  const { bytes, offsets, decoder } = dictionary;
  let left = 0;
  let right = offsets.length - 2;
  while (left <= right) {
    const middle = Math.floor((left + right) / 2);
    const start = offsets[middle];
    const order = compareWord(bytes, start, word);
    if (order < 0) left = middle + 1;
    else if (order > 0) right = middle - 1;
    else {
      const end = offsets[middle + 1];
      const fields = decoder.decode(bytes.subarray(start, bytes[end - 1] === 10 ? end - 1 : end)).split("\t");
      if (fields.length !== 4) throw new Error("本地英汉词典文件格式有误。");
      const [, phonetic, definition, lemma] = fields;
      return { word, phonetic, definition: definition.replace(/\\n/g, "\n"), lemma };
    }
  }
  return null;
}

async function lookupEnglishWord(text, readDictionary) {
  const word = String(text || "").normalize("NFKC").trim().toLowerCase()
    .replace(/[’‘]/g, "'").replace(/[‐‑]/g, "-").replace(/^['"]+|['".,;:!?]+$/g, "")
    .replace(/\s+/g, " ");
  if (!word || word.length > 64 || !/^[a-z]+(?:[ '-][a-z]+)*$/.test(word)) return null;
  if (!dictionaryPromise) {
    dictionaryPromise = loadDictionary(readDictionary).catch(error => {
      dictionaryPromise = undefined;
      throw error;
    });
  }
  const dictionary = await dictionaryPromise;
  const entry = findEntry(dictionary, word) ||
    (word.endsWith("'s") && findEntry(dictionary, word.slice(0, -2)));
  if (!entry) return null;
  const base = entry.lemma && findEntry(dictionary, entry.lemma);
  if (!base?.definition) return entry.definition ? entry : null;
  const isInflectionOnly = !entry.definition || /^[a-z -]+的[^\n]*$/.test(entry.definition);
  return {
    ...entry,
    definition: isInflectionOnly ? `原形 ${base.word}\n${base.definition}` : entry.definition,
  };
}

module.exports = { ENGLISH_DICTIONARY_FILE, lookupEnglishWord };
