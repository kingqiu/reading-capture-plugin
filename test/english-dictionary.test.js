const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { ENGLISH_DICTIONARY_FILE, lookupEnglishWord } = require("../plugin/english-dictionary");

async function run() {
  const loadError = new Error("file is missing");
  await assert.rejects(lookupEnglishWord("sequester", async () => { throw loadError; }), loadError);
  let reads = 0;
  const load = async () => {
    reads++;
    const bytes = await fs.readFile(path.join(__dirname, "../plugin", ENGLISH_DICTIONARY_FILE));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  };
  const [common, rare, inflected, technical, phrase] = await Promise.all(
    [" READ ", "sequester", "went", "idempotence", "ground truth"].map(word => lookupEnglishWord(word, load))
  );
  assert.equal(reads, 1);
  assert.equal(common.word, "read");
  assert.match(common.definition, /读/);
  assert.ok(common.phonetic);
  assert.match(rare.definition, /扣押|隔绝/);
  assert.equal(inflected.lemma, "go");
  assert.match(inflected.definition, /原形 go\n[\s\S]*去/);
  assert.match(technical.definition, /幂等/);
  assert.match(phrase.definition, /地面/);
  assert.match((await lookupEnglishWord("engineer’s", load)).definition, /工程师/);
  assert.equal(await lookupEnglishWord("zyqxxxxxxxxxx", load), null);
  assert.equal(await lookupEnglishWord("纯中文", load), null);
  assert.equal(reads, 1);
  console.log("ok - packaged dictionary coverage, phrase lookup, inflection and lazy loading");
}

run().catch(error => { console.error(error); process.exitCode = 1; });
