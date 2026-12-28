// Проверка браузерного скрипта без браузера: node --test script_test.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

function loadScript(fetchImpl, documentOverride) {
  const calls = [];
  const el = () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, remove() {} });
  const win = {
    innerWidth: 1024,
    innerHeight: 768,
    document: documentOverride || {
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

test("attach снимает перехват мыши с соседней textarea и показывает меню", async () => {
  const created = [];
  const bodyChildren = [];
  let styleNode = null;

  function makeNode(tag, classes = []) {
    const cls = new Set(classes);
    const node = {
      tagName: tag,
      style: {},
      dataset: {},
      hidden: false,
      textContent: "",
      parentElement: null,
      get className() { return Array.from(cls).join(" "); },
      set className(value) {
        cls.clear();
        String(value || "").split(/\s+/).filter(Boolean).forEach((c) => cls.add(c));
      },
      classList: {
        add: (c) => cls.add(c),
        remove: (c) => cls.delete(c),
        contains: (c) => cls.has(c)
      },
      addEventListener(type, fn) {
        (node.listeners[type] ||= []).push(fn);
      },
      appendChild(child) {
        child.parentElement = node;
        (node.children ||= []).push(child);
        return child;
      },
      remove() {},
      closest(selector) {
        if (selector === "[data-vocab-word]") return node.dataset.vocabWord ? node : null;
        return cls.has(selector.replace(/^\./, "")) ? node : null;
      },
      getBoundingClientRect: () => ({ left: 10, right: 60, top: 0, bottom: 20 }),
      offsetWidth: 120,
      offsetHeight: 30,
      listeners: {},
      children: []
    };
    return node;
  }

  const doc = {
    head: { appendChild() {} },
    body: { appendChild(node) { bodyChildren.push(node); } },
    createElement(tag) {
      const node = makeNode(tag);
      created.push(node);
      return node;
    },
    createTextNode: () => ({}),
    createDocumentFragment: () => makeNode("fragment"),
    getElementById(id) {
      return id === "vb-styles" ? styleNode : null;
    }
  };
  // injectStyles добавляет <style id="vb-styles"> в head.
  doc.head.appendChild = (node) => { if (node.id === "vb-styles") styleNode = node; };

  const { bridge } = loadScript(async (url) => {
    if (url === "/vocab-bridge/config") {
      return jsonResp({ enabled: true, vocabulary_url: "https://vocab.starkuz.ru", token_url: "/vocab-bridge/token" });
    }
    if (url === "/vocab-bridge/token") return jsonResp({ token: "signed.token", expires_in: 300 });
    if (url.endsWith("/api/v1/bridge/me")) return jsonResp({ ok: true, user: { active: true }, identity: {} });
    throw new Error("неожиданный URL: " + url);
  }, doc);

  await bridge.init();

  const wrap = makeNode("div", ["typing-wrap"]);
  const target = makeNode("div", ["target"]);
  const textarea = makeNode("textarea", ["typing-input"]);
  wrap.appendChild(target);
  wrap.appendChild(textarea);
  const span = makeNode("span", ["ch", "vb-word"]);
  span.dataset.vocabWord = "bridge";
  span.dataset.vocabWordId = "vbw-1";
  target.appendChild(span);

  bridge.attach(target, { hoverDelay: 0 });
  assert.ok(target.classList.contains("vb-enabled"));
  assert.ok(wrap.classList.contains("vb-enabled"), "обёртка не помечена");
  assert.match(styleNode.textContent, /\.vb-enabled ~ \.typing-input \{ pointer-events: none; \}/);

  for (const fn of target.listeners.mouseover || []) fn({ target: span });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const menu = bodyChildren.find((n) => n.classList.contains("vb-menu"));
  assert.ok(menu, "меню по наведению не появилось");
  const btn = (menu.children || []).find((n) => n.tagName === "button");
  assert.match(btn.textContent, /Добавить «bridge» в словарь/);
});
