// Проверка браузерного скрипта без браузера: node --test script_test.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

function loadScript(fetchImpl) {
  const calls = [];
  const el = () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, remove() {} });
  const win = {
    innerWidth: 1024,
    innerHeight: 768,
    document: {
      head: { appendChild() {} },
      body: { appendChild() {} },
      createElement: el,
      createTextNode: () => ({}),
      createDocumentFragment: el,
      getElementById: () => null
    },
    fetch(url, opts) {
      calls.push({ url, opts });
      return fetchImpl(url, opts);
    },
    setTimeout,
    clearTimeout,
    encodeURIComponent,
    Date,
    Math,
    Object,
    Array,
    String,
    Number,
    JSON,
    Error
  };
  win.window = win;
  const code = fs.readFileSync(path.join(__dirname, "vocab-bridge.js"), "utf8");
  vm.runInNewContext(code, win);
  return { bridge: win.VocabBridge, calls };
}

const jsonResp = (body, status = 200) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body });

test("init отправляет Bearer-токен в vocabulary и применяет конфигурацию", async () => {
  const { bridge, calls } = loadScript(async (url) => {
    if (url === "/vocab-bridge/config") {
      return jsonResp({ enabled: true, vocabulary_url: "https://vocab.starkuz.ru", token_url: "/vocab-bridge/token" });
    }
    if (url === "/vocab-bridge/token") return jsonResp({ token: "signed.token", expires_in: 300 });
    if (url === "https://vocab.starkuz.ru/api/v1/bridge/me") {
      return jsonResp({ ok: true, user: { active: true }, identity: {} });
    }
    throw new Error("неожиданный URL: " + url);
  });

  const res = await bridge.init();
  assert.equal(res.ok, true);
  const meCall = calls.find((c) => c.url.endsWith("/api/v1/bridge/me"));
  assert.ok(meCall, "запрос /me не сделан");
  assert.equal(meCall.opts.headers.Authorization, "Bearer signed.token");
});

test("searchCards сохраняет метод и заголовки fetch-опций", async () => {
  const { bridge, calls } = loadScript(async (url) => {
    if (url === "/vocab-bridge/config") {
      return jsonResp({ enabled: true, vocabulary_url: "https://vocab.starkuz.ru", token_url: "/vocab-bridge/token" });
    }
    if (url === "/vocab-bridge/token") return jsonResp({ token: "signed.token", expires_in: 300 });
    if (url.endsWith("/api/v1/bridge/me")) return jsonResp({ ok: true, user: { active: true }, identity: {} });
    if (url.includes("/api/v1/bridge/cards")) return jsonResp({ cards: [], deck: "unsorted" });
    throw new Error("неожиданный URL: " + url);
  });
  await bridge.init();
  await bridge.searchCards("bridge");
  const cardsCall = calls.find((c) => c.url.includes("/api/v1/bridge/cards"));
  assert.ok(cardsCall);
  assert.equal(cardsCall.opts.headers.Authorization, "Bearer signed.token");
});
