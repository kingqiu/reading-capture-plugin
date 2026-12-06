const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { explainEnglish, testEnglishProvider } = require("../plugin/english-reading-provider");

const testResult = {
  summary: "在指定条件下作出取舍。",
  difficulty: "只在一个限定条件下成立。",
  expressions: [{ expression: "trade-offs", meaning: "利弊取舍" }],
  translations: []
};

async function testApi() {
  const config = { provider: "api", baseUrl: "http://localhost:11434/v1/", model: "reading-test", apiKey: "example-key" };
  const context = {
    kind: "selection",
    text: "weigh the trade-offs",
    sentence: "We should weigh the trade-offs before choosing a design.",
    privateNote: "private extra data"
  };
  const expected = {
    text: context.text,
    sentence: context.sentence,
    previousSentence: "The alternatives are both feasible."
  };
  const requests = [];
  const transport = {
    async requestUrl(request) {
      assert.equal(request.url, "http://localhost:11434/v1/chat/completions");
      assert.equal(request.headers.Authorization, "Bearer example-key");
      const body = JSON.parse(request.body);
      assert.equal(body.model, "reading-test");
      assert.equal(body.stream, false);
      assert.equal(body.messages.length, 1);
      requests.push(JSON.parse(body.messages[0].content.split("\n").at(-1)));
      return {
        status: 200,
        text: JSON.stringify({
          choices: [{ message: { content: JSON.stringify({
            ...testResult,
            expressions: [...testResult.expressions, { expression: "fabricated term", meaning: "编造的表达" }]
          }) } }]
        })
      };
    }
  };
  assert.deepEqual(await testEnglishProvider(config, transport), testResult);
  assert.deepEqual(await explainEnglish(config, context, transport), testResult);
  assert.deepEqual(await explainEnglish(config, { ...context, previousSentence: expected.previousSentence }, transport), testResult);
  assert.deepEqual(requests, [{ text: context.text, sentence: context.sentence }, { text: context.text, sentence: context.sentence }, expected]);
  await assert.rejects(testEnglishProvider(config, {
    requestUrl: async () => ({ status: 200, text: '{"choices":[]}' })
  }), /可用的中文释义/);
  await assert.rejects(testEnglishProvider(config, {
    requestUrl: async () => ({ status: 401, text: "example-key" })
  }), (error) => /认证/.test(error.message) && !error.message.includes("example-key"));
  const controller = new AbortController();
  const cancelled = testEnglishProvider(config, {
    signal: controller.signal,
    requestUrl: () => new Promise(() => {})
  });
  controller.abort();
  await assert.rejects(cancelled, /已取消/);
}

async function testCli() {
  if (process.platform === "win32" || process.execPath.includes(" ")) return;
  const fixtures = await fs.mkdtemp(path.join(os.tmpdir(), "reading-capture-provider-test-"));
  try {
    // Exercise the real pipe, separate cwd, and CLI event parsers without making network requests.
    const launcher = path.join(fixtures, "fixture-cli");
    await fs.writeFile(launcher, `#!${process.execPath}
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const cwd = process.cwd();
assert.ok(path.basename(cwd).startsWith("reading-capture-model-"));
assert.deepEqual(fs.readdirSync(cwd), []);
if (args[0] === "login") {
  assert.deepEqual(args, ["login", "status"]);
  console.error("Logged in using ChatGPT");
  process.exit(0);
}
const raw = fs.readFileSync(0, "utf8");
const result = ${JSON.stringify(testResult)};
assert.ok(!args.some(arg => arg.includes("trade-offs")));
assert.ok(args.includes("--model=reading-test"));
const output = value => console.log(JSON.stringify(value));
if (args[0] === "exec") {
  assert.ok(args.includes("--ephemeral"));
  assert.ok(args.includes("--ignore-user-config"));
  assert.ok(args.includes("shell_tool"));
  assert.ok(raw.includes("weigh the trade-offs"));
  output({ type: "item.completed", item: { type: "agent_message", text: JSON.stringify(result) } });
  output({ type: "turn.completed" });
} else {
  const settings = JSON.parse(args[args.indexOf("--settings") + 1]);
  assert.equal(settings.toolPermission, "strict");
  assert.ok(settings.permissions.deny.includes("read_file(*)"));
  assert.ok(settings.permissions.deny.includes("command(*)"));
  assert.equal(JSON.parse(raw).event, "user");
  assert.ok(JSON.parse(raw).message.content.includes("weigh the trade-offs"));
  output({ event: "result", result: { status: "SUCCESS", response: JSON.stringify(result) } });
}
`, { mode: 0o700 });
    for (const provider of ["codex", "agy"]) {
      const config = { provider, executable: launcher, model: "reading-test" };
      assert.deepEqual(await testEnglishProvider(config), testResult);
      await assert.rejects(testEnglishProvider({ ...config, executable: path.join(fixtures, "missing") }), /找不到可执行/);
    }
  } finally {
    await fs.rm(fixtures, { recursive: true, force: true });
  }
}

(async () => {
  await testApi();
  await testCli();
  console.log("English reading provider tests passed.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
