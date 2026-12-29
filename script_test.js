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

// Более полная DOM-заглушка: текстовые узлы и childNodes, как в браузере.
function makeRichDom() {
  const created = [];
  const bodyChildren = [];
  let styleNode = null;

  function makeText(value) {
    return { nodeType: 3, nodeValue: value, parentElement: null };
  }

  function makeNode(tag, classes = []) {
    const cls = new Set(classes);
    const node = {
      tagName: tag,
      nodeType: 1,
      style: {},
      dataset: {},
      hidden: false,
      value: "",
      parentElement: null,
      childNodes: [],
      get textContent() {
        return node.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join("");
      },
      set textContent(value) {
        node.childNodes = value ? [makeText(String(value))] : [];
      },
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
      addEventListener(type, fn) { (node.listeners[type] ||= []).push(fn); },
      setAttribute() {},
      removeAttribute() {},
      appendChild(child) {
        child.parentElement = node;
        node.childNodes.push(child);
        (node.children ||= []).push(child);
        return child;
      },
      remove() {},
      closest(selector) {
        if (selector === "[data-vocab-word]") return node.dataset.vocabWord ? node : null;
        if (cls.has(selector.replace(/^\./, ""))) return node;
        return node.parentElement ? node.parentElement.closest(selector) : null;
      },
      getBoundingClientRect: () => ({ left: 10, right: 60, top: 0, bottom: 20 }),
      offsetWidth: 120,
      offsetHeight: 30,
      focus() {},
      select() {},
      listeners: {},
      children: []
    };
    return node;
  }

  const doc = {
    head: { appendChild(node) { if (node.id === "vb-styles") styleNode = node; } },
    body: { appendChild(node) { bodyChildren.push(node); } },
    createElement(tag) {
      const node = makeNode(tag);
      created.push(node);
      return node;
    },
    createTextNode: makeText,
    createDocumentFragment: () => makeNode("fragment"),
    getElementById(id) { return id === "vb-styles" ? styleNode : null; }
  };
  return { doc, makeNode, makeText, created, bodyChildren };
}

function bridgeFetch(url) {
  if (url === "/vocab-bridge/config") {
    return jsonResp({ enabled: true, vocabulary_url: "https://vocab.starkuz.ru", token_url: "/vocab-bridge/token" });
  }
  if (url === "/vocab-bridge/token") return jsonResp({ token: "signed.token", expires_in: 300 });
  if (url.endsWith("/api/v1/bridge/me")) return jsonResp({ ok: true, user: { active: true }, identity: {} });
  if (url.includes("/api/v1/bridge/cards")) return jsonResp({ cards: [] });
  if (url.includes("/api/v1/bridge/lookup")) return jsonResp({ results: [] });
  throw new Error("неожиданный URL: " + url);
}

function formTextareas(overlay) {
  const form = overlay.children.find((n) => n.tagName === "form");
  return form.children.filter((n) => n.tagName === "textarea");
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

test("клик по слову подставляет примером предложение из набранного текста", async () => {
  const { doc, makeNode, makeText, bodyChildren } = makeRichDom();
  const { bridge } = loadScript(bridgeFetch, doc);
  await bridge.init();

  const wrap = makeNode("div", ["typing-wrap"]);
  const target = makeNode("div", ["target"]);
  wrap.appendChild(target);
  const sentence = "She built a wooden bridge over the river.";
  const letters = Array.from(sentence);
  const spans = letters.map((ch) => {
    const span = makeNode("span", ["ch"]);
    span.appendChild(makeText(ch));
    target.appendChild(span);
    return span;
  });
  bridge.markWords(target, spans);

  bridge.attach(target, { hoverDelay: 0 });
  const bridgeSpan = spans[sentence.indexOf("bridge")];
  for (const fn of target.listeners.click || []) {
    fn({ target: bridgeSpan, preventDefault() {}, stopPropagation() {} });
  }
  await tick();

  const overlay = bodyChildren.find((n) => n.classList.contains("vb-overlay"));
  assert.ok(overlay, "форма не открылась");
  const [, example] = formTextareas(overlay);
  assert.equal(example.value, sentence);
});

test("getExample хоста имеет приоритет над извлечением из DOM", async () => {
  const { doc, bodyChildren } = makeRichDom();
  const { bridge } = loadScript(bridgeFetch, doc);
  await bridge.init();

  bridge.openForm("bridge", { getExample: () => "A custom sentence with bridge." });
  await tick();
  const overlay = bodyChildren.find((n) => n.classList.contains("vb-overlay"));
  const [, example] = formTextareas(overlay);
  assert.equal(example.value, "A custom sentence with bridge.");
});

test("без getExample предложение ищется по якорю среди нескольких предложений", async () => {
  const { doc, makeNode, makeText, bodyChildren } = makeRichDom();
  const { bridge } = loadScript(bridgeFetch, doc);
  await bridge.init();

  const wrap = makeNode("div", ["typing-wrap"]);
  const target = makeNode("div", ["target"]);
  wrap.appendChild(target);
  const sentences = ["First sentence goes here.", "A wooden bridge stands nearby.", "Last one."];
  const spans = [];
  Array.from(sentences.join(" ")).forEach((ch) => {
    const span = makeNode("span", ["ch"]);
    span.appendChild(makeText(ch));
    target.appendChild(span);
    spans.push(span);
  });
  const offset = sentences[0].length + 1 + sentences[1].indexOf("bridge");
  bridge.markWords(target, spans);

  bridge.attach(target, { hoverDelay: 0 });
  for (const fn of target.listeners.click || []) {
    fn({ target: spans[offset], preventDefault() {}, stopPropagation() {} });
  }
  await tick();

  const overlay = bodyChildren.find((n) => n.classList.contains("vb-overlay"));
  const [, example] = formTextareas(overlay);
  assert.equal(example.value, sentences[1]);
});
