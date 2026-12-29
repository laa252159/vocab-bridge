/* vocab-bridge — браузерная часть модуля связи сервисов с vocabulary.
 *
 * Подключается одним <script src="/vocab-bridge/vocab-bridge.js"></script>.
 * Зависимостей нет: только DOM API и fetch. Весь текст вставляется через
 * textContent, данные пользователя никогда не попадают в innerHTML.
 *
 * Порядок работы:
 *  1. VocabBridge.init() получает подписанный токен своего сервиса и проверяет
 *     совпадение аккаунта через vocabulary /api/v1/bridge/me.
 *  2. VocabBridge.markWords() помечает слова в отображаемом тексте.
 *  3. VocabBridge.attach() вешает наведение и клик по слову: меню «Добавить
 *     в словарь» -> пауза набора -> форма; примером становится предложение
 *     из набранного текста, в котором выбрали слово.
 *  4. В форме сначала ищутся карточки пользователя, затем статьи skdict;
 *     перевод и пример редактируются, транскрипция только для чтения,
 *     озвучка идёт через Kokoro vocabulary.
 */
(function (global) {
  "use strict";

  var DEFAULTS = {
    vocabulary_url: "",
    skdict_url: "",
    tts_url: "",
    unsorted_deck: "unsorted",
    default_voice: "af_heart",
    token_url: "/vocab-bridge/token",
    hover_delay: 280
  };

  var state = {
    cfg: null,
    token: "",
    tokenUntil: 0,
    me: null,
    ready: false,
    error: "",
    modal: null,
    dropdown: null,
    hoverTimer: null,
    hideTimer: null,
    suggestTimer: null,
    suggestSeq: 0,
    audio: null,
    toastTimer: null,
    activeOpts: null
  };

  function extend(target) {
    for (var i = 1; i < arguments.length; i++) {
      var source = arguments[i] || {};
      Object.keys(source).forEach(function (key) {
        if (source[key] !== undefined && source[key] !== null) target[key] = source[key];
      });
    }
    return target;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function lower(value) {
    return String(value || "").trim().toLowerCase();
  }

  // hitText собирает редактируемый вариант перевода из статьи
  // skdict: толкование, пример и часть речи приходят из structured lookup.
  function hitText(hit) {
    if (!hit) return "";
    var raw = hit.original_definition || hit.definition_html || "";
    // Убираем только простые теги XDXF/HTML, оставляя сам текст.
    var text = String(raw)
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<\/(p|div|li|blockquote|b|i)>/gi, " ")
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/\s+/g, " ")
      .trim();
    return text.slice(0, 600);
  }

  function injectStyles() {
    if (document.getElementById("vb-styles")) return;
    var style = el("style");
    style.id = "vb-styles";
    style.textContent = [
      ".vb-word { cursor: pointer; }",
      // В keymemo прозрачная textarea лежит поверх текста и является соседом
      // контейнера слов, а не его потомком: убираем у неё перехват мыши,
      // иначе наведение и клик по словам не доходят до span.
      ".vb-enabled .typing-input, .vb-enabled ~ .typing-input { pointer-events: none; }",
      ".vb-enabled .ch.vb-word:hover { text-decoration: underline dashed var(--accent, #6c63ff); }",
      ".vb-menu { position: fixed; z-index: 10000; padding: 6px; border-radius: 10px;",
      "  border: 1px solid var(--border, #d6d9e3); background: var(--surface, #fff);",
      "  color: var(--text, #1b1f27); box-shadow: 0 8px 28px rgba(0,0,0,.16);",
      "  font: 600 13px/1.4 system-ui, sans-serif; }",
      ".vb-menu button { border: 0; border-radius: 7px; padding: 7px 11px; cursor: pointer;",
      "  background: var(--accent, #6c63ff); color: var(--accent-contrast, #fff); font: inherit; }",
      ".vb-overlay { position: fixed; inset: 0; z-index: 10001; display: flex;",
      "  align-items: center; justify-content: center; padding: 16px;",
      "  background: rgba(12,16,28,.55); }",
      ".vb-form { width: min(560px, 100%); max-height: 90vh; overflow: auto;",
      "  padding: 20px; border-radius: 16px; border: 1px solid var(--border, #d6d9e3);",
      "  background: var(--surface, #fff); color: var(--text, #1b1f27);",
      "  box-shadow: 0 18px 50px rgba(0,0,0,.28); font: 400 14px/1.5 system-ui, sans-serif; }",
      ".vb-form h3 { margin: 0 0 12px; font-size: 18px; }",
      ".vb-form label { display: block; margin: 10px 0 0; font-weight: 600; font-size: 13px; }",
      ".vb-form input, .vb-form textarea { display: block; width: 100%; box-sizing: border-box;",
      "  margin-top: 5px; padding: 8px 10px; border-radius: 8px;",
      "  border: 1px solid var(--border, #d6d9e3); background: var(--surface-inset, #f6f7fb);",
      "  color: var(--text, #1b1f27); font: inherit; resize: vertical; }",
      ".vb-form input:focus, .vb-form textarea:focus { outline: 2px solid var(--accent, #6c63ff); }",
      ".vb-transcription { margin-top: 4px; font-size: 13px; opacity: .8; min-height: 18px; }",
      ".vb-mastery { margin-top: 8px; padding: 6px 10px; border-radius: 8px;",
      "  background: var(--accent-soft, rgba(108,99,255,.12)); font-size: 13px; }",
      ".vb-section { margin-top: 14px; }",
      ".vb-section-title { font-size: 13px; font-weight: 600; opacity: .8; margin-bottom: 6px; }",
      ".vb-hits { display: grid; gap: 6px; max-height: 220px; overflow: auto; }",
      ".vb-hit { display: flex; gap: 8px; align-items: flex-start; width: 100%; text-align: left;",
      "  padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border, #d6d9e3);",
      "  background: var(--surface-inset, #f6f7fb); color: var(--text, #1b1f27);",
      "  cursor: pointer; font: inherit; }",
      ".vb-hit:hover { border-color: var(--accent, #6c63ff); }",
      ".vb-hit-body { flex: 1; min-width: 0; }",
      ".vb-hit-meta { font-size: 11px; opacity: .72; }",
      ".vb-hit-text { font-size: 13px; margin-top: 2px; }",
      ".vb-speak { flex: none; border: 1px solid var(--border, #d6d9e3); border-radius: 7px;",
      "  background: var(--surface, #fff); color: var(--text, #1b1f27); cursor: pointer;",
      "  padding: 4px 8px; font-size: 12px; }",
      ".vb-actions { display: flex; gap: 10px; justify-content: flex-end; margin-top: 16px; }",
      ".vb-actions button { padding: 9px 14px; border-radius: 9px; font: 600 14px/1.2 system-ui, sans-serif; cursor: pointer; }",
      ".vb-primary { border: 0; background: var(--accent, #6c63ff); color: var(--accent-contrast, #fff); }",
      ".vb-ghost { border: 1px solid var(--border, #d6d9e3); background: transparent; color: var(--text, #1b1f27); }",
      ".vb-error { margin-top: 10px; color: var(--error, #d9304e); font-size: 13px; }",
      ".vb-toast { position: fixed; z-index: 10002; left: 50%; bottom: 20px; transform: translateX(-50%);",
      "  padding: 10px 16px; border-radius: 10px; background: #222838; color: #fff;",
      "  font: 600 13px/1.4 system-ui, sans-serif; box-shadow: 0 8px 24px rgba(0,0,0,.25); }"
    ].join("\n");
    document.head.appendChild(style);
  }

  function toast(message, ms) {
    var node = document.getElementById("vb-toast");
    if (!node) {
      node = el("div", "vb-toast");
      node.id = "vb-toast";
      document.body.appendChild(node);
    }
    node.textContent = message;
    node.hidden = false;
    if (state.toastTimer) clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { node.hidden = true; }, ms || 3500);
  }

  async function getToken(force) {
    if (!force && state.token && Date.now() < state.tokenUntil) return state.token;
    var cfg = state.cfg;
    var resp = await fetch(cfg.token_url, { credentials: "same-origin", cache: "no-store" });
    var data = await resp.json().catch(function () { return {}; });
    if (!resp.ok || !data.token) {
      throw new Error(data.error || "не удалось получить токен связи");
    }
    state.token = data.token;
    state.tokenUntil = Date.now() + Math.max(10, (data.expires_in || 300) - 30) * 1000;
    return state.token;
  }

  async function api(path, options, retry) {
    var cfg = state.cfg;
    var token = await getToken(false);
    var headers = extend({ Authorization: "Bearer " + token }, (options && options.headers) || {});
    if (options && options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    var resp = await fetch(cfg.vocabulary_url + path, extend({}, options, { headers: headers }));
    if (resp.status === 401 && !retry) {
      await getToken(true);
      return api(path, options, true);
    }
    var data = await resp.json().catch(function () { return {}; });
    if (!resp.ok) throw new Error(data.error || ("ошибка vocabulary: " + resp.status));
    return data;
  }

  async function init(userConfig) {
    injectStyles();
    var cfg = extend({}, DEFAULTS, global.VocabBridgeConfig || {}, userConfig || {});
    if (!cfg.vocabulary_url) {
      var res = await fetch("/vocab-bridge/config", { credentials: "same-origin", cache: "no-store" });
      if (res.ok) extend(cfg, await res.json().catch(function () { return {}; }));
    }
    cfg.vocabulary_url = String(cfg.vocabulary_url || "").replace(/\/+$/, "");
    state.cfg = cfg;
    state.ready = false;
    state.me = null;
    state.error = "";
    if (!cfg.enabled || !cfg.vocabulary_url) {
      state.error = "работа со словарём не включена";
      return { ok: false, enabled: false, error: state.error };
    }
    try {
      var me = await api("/api/v1/bridge/me");
      if (!me.ok) throw new Error("аккаунты не совпадают");
      state.me = me;
      state.ready = true;
      if (!me.user.active) {
        state.error = "подтвердите почту в vocabulary, чтобы добавлять слова";
        state.ready = false;
      }
      return { ok: state.ready, enabled: true, user: me.user, identity: me.identity, error: state.error };
    } catch (err) {
      state.error = err.message || "не удалось проверить аккаунт vocabulary";
      return { ok: false, enabled: true, error: state.error };
    }
  }

  function ready() {
    if (!state.ready || !state.cfg) {
      toast(state.error || "сначала войдите в vocabulary тем же аккаунтом");
      return false;
    }
    return true;
  }

  function me() { return state.me; }
  function config() { return state.cfg; }
  function enabled() { return state.ready; }

  function searchCards(query) {
    return api("/api/v1/bridge/cards?q=" + encodeURIComponent(String(query || "")));
  }

  function lookup(query) {
    return api("/api/v1/bridge/lookup?q=" + encodeURIComponent(String(query || "")));
  }

  function saveCard(payload) {
    return api("/api/v1/bridge/cards", {
      method: "POST",
      body: JSON.stringify(payload)
    });
  }

  async function speak(text, voice, button) {
    if (!ready()) return;
    var word = String(text || "").trim();
    if (!word) return;
    if (state.audio) { state.audio.pause(); state.audio = null; }
    if (button) button.disabled = true;
    try {
      var cfg = state.cfg;
      var params = new URLSearchParams({ text: word });
      var chosen = voice || (state.me && state.me.user && state.me.user.voice) || cfg.default_voice;
      if (chosen) params.set("voice", chosen);
      var token = await getToken(false);
      var resp = await fetch(cfg.vocabulary_url + "/api/v1/bridge/speech?" + params.toString(), {
        headers: { Authorization: "Bearer " + token }
      });
      if (!resp.ok) throw new Error("озвучка недоступна");
      var url = URL.createObjectURL(await resp.blob());
      var audio = new Audio(url);
      state.audio = audio;
      audio.onended = audio.onerror = function () { URL.revokeObjectURL(url); };
      await audio.play();
    } catch (err) {
      toast(err.message || "не удалось озвучить слово");
    } finally {
      if (button) button.disabled = false;
    }
  }

  // markWords помечает слова в наборе span-элементов (в keymemo — state.spans).
  // Каждый symbol остаётся отдельным DOM-узлом: repaint тренажёра не ломается,
  // но все буквы одного слова получают общий data-vocab-word.
  function markWords(container, spans) {
    var list = spans && spans.length ? spans : Array.prototype.slice.call(container.querySelectorAll(".ch"));
    var groups = [];
    var current = null;
    function isWordChar(ch) { return /[\p{L}\p{N}']/u.test(ch); }
    list.forEach(function (span) {
      var ch = Array.from(span.textContent || "")[0] || "";
      if (isWordChar(ch)) {
        if (!current) { current = { text: "", spans: [] }; groups.push(current); }
        current.text += ch;
        current.spans.push(span);
      } else {
        current = null;
        span.classList.remove("vb-word");
        span.removeAttribute("data-vocab-word");
        span.removeAttribute("data-vocab-word-id");
      }
    });
    groups.forEach(function (group, index) {
      var id = "vbw-" + (index + 1);
      group.spans.forEach(function (span) {
        span.classList.add("vb-word");
        span.dataset.vocabWord = group.text;
        span.dataset.vocabWordId = id;
      });
    });
    return groups.length;
  }

  // markWordsSimple работает с любым контейнером: оборачивает слова в
  // <span class="vb-word" data-vocab-word="..."> без изменения остального DOM.
  function markWordsSimple(container) {
    var walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    while (walker.nextNode()) {
      var parent = walker.currentNode.parentNode;
      if (parent && parent.closest && parent.closest(".vb-word, script, style, button, input, textarea")) continue;
      nodes.push(walker.currentNode);
    }
    var count = 0;
    nodes.forEach(function (node) {
      var text = node.nodeValue || "";
      if (!/[\p{L}]/u.test(text)) return;
      var frag = document.createDocumentFragment();
      var parts = text.split(/([\p{L}\p{N}']+)/u);
      parts.forEach(function (part) {
        if (!part) return;
        if (/^[\p{L}\p{N}']+$/u.test(part)) {
          var span = el("span", "vb-word", part);
          span.dataset.vocabWord = part;
          frag.appendChild(span);
          count++;
        } else {
          frag.appendChild(document.createTextNode(part));
        }
      });
      node.parentNode.replaceChild(frag, node);
    });
    return count;
  }

  function hideMenu() {
    if (state.hideTimer) clearTimeout(state.hideTimer);
    if (state.hoverTimer) clearTimeout(state.hoverTimer);
    if (state.dropdown) { state.dropdown.remove(); state.dropdown = null; }
  }

  // sentenceFor извлекает предложение из отображаемого текста, в котором
  // находится выбранное слово. В keymemo контейнер содержит одно текущее
  // предложение, собранное из span по одному символу; в других сервисах
  // ищем предложение по позиции якоря внутри общего текста.
  function sentenceFor(anchor, word) {
    var container = anchor && anchor.closest ? anchor.closest(".vb-enabled") : null;
    if (!container && anchor) container = anchor.parentElement;
    if (!container) return "";
    function textOf(node) {
      if (!node) return "";
      if (node.nodeType === 3) return node.nodeValue || "";
      var children = node.childNodes && node.childNodes.length ? node.childNodes : node.children;
      if (children && children.length) {
        var out = "";
        for (var i = 0; i < children.length; i++) out += textOf(children[i]);
        return out;
      }
      return node.textContent || "";
    }
    var full = String(textOf(container) || "");
    var prefix = "";
    var found = false;
    function prefixUntil(node) {
      if (found || !node) return;
      if (node === anchor) { found = true; return; }
      if (node.nodeType === 3) { prefix += node.nodeValue || ""; return; }
      var children = node.childNodes && node.childNodes.length ? node.childNodes : node.children;
      if (children && children.length) {
        for (var i = 0; i < children.length; i++) {
          prefixUntil(children[i]);
          if (found) return;
        }
      } else {
        prefix += node.textContent || "";
      }
    }
    prefixUntil(container);
    var anchorIndex = found ? prefix.length : lower(full).indexOf(lower(word));
    var clean = full.replace(/\s+/g, " ").trim();
    if (!clean) return "";
    var fallback = "";
    var re = /[^.!?…]+[.!?…]*/g;
    var m;
    while ((m = re.exec(full))) {
      var sentence = m[0].replace(/\s+/g, " ").trim();
      if (!sentence) continue;
      if (anchorIndex >= m.index && anchorIndex <= m.index + m[0].length) {
        return sentence.slice(0, 600);
      }
      if (!fallback && lower(sentence).indexOf(lower(word)) >= 0) fallback = sentence;
    }
    return (fallback || clean).slice(0, 600);
  }

  // Пример для карточки берём из предложения, из которого пользователь выбрал
  // слово. Хост может передать точный текст через opts.getExample.
  function exampleFor(anchor, word, opts) {
    if (opts && typeof opts.getExample === "function") {
      var provided = opts.getExample(anchor, word);
      if (provided) return String(provided).replace(/\s+/g, " ").trim().slice(0, 600);
    }
    return sentenceFor(anchor, word);
  }

  function showMenu(anchor, word, opts) {
    hideMenu();
    var menu = el("div", "vb-menu");
    var btn = el("button", "", "Добавить «" + word + "» в словарь");
    btn.type = "button";
    btn.addEventListener("click", function () {
      hideMenu();
      startWord(word, opts, exampleFor(anchor, word, opts));
    });
    menu.appendChild(btn);
    document.body.appendChild(menu);
    state.dropdown = menu;
    var rect = anchor.getBoundingClientRect();
    var top = rect.bottom + 6;
    var left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - menu.offsetWidth - 8));
    if (top + menu.offsetHeight > window.innerHeight - 8) top = Math.max(8, rect.top - menu.offsetHeight - 6);
    menu.style.top = top + "px";
    menu.style.left = left + "px";
    menu.addEventListener("mouseenter", function () {
      if (state.hideTimer) clearTimeout(state.hideTimer);
    });
    menu.addEventListener("mouseleave", scheduleHide);
    function scheduleHide() {
      state.hideTimer = setTimeout(hideMenu, 400);
    }
    state.hideTimer = setTimeout(hideMenu, 3500);
  }

  function startWord(word, opts, initialExample) {
    if (!ready()) return;
    var clean = String(word || "").trim();
    if (!clean) return;
    if (opts && opts.onPause) opts.onPause();
    openForm(clean, extend({}, opts, { paused: true }), initialExample);
  }

  // attach подключает наведение и клик по словам внутри container.
  // opts: { onPause, onResume, onDone, hoverDelay, getExample }
  // getExample(anchor, word) может вернуть точный текст предложения из текста
  // хоста; иначе предложение извлекается из DOM контейнера.
  function attach(container, opts) {
    if (!container) return;
    var options = opts || {};
    container.classList.add("vb-enabled");
    // В keymemo обёртка .typing-wrap содержит и слова, и прозрачную textarea:
    // помечаем обёртку тоже, чтобы CSS отключил перехват мыши у поля ввода.
    if (container.parentElement && container.parentElement.classList) {
      container.parentElement.classList.add("vb-enabled");
    }
    var lastWordId = "";
    function wordFrom(target) {
      var span = target && target.closest ? target.closest("[data-vocab-word]") : null;
      return span && span.dataset.vocabWord ? { node: span, word: span.dataset.vocabWord } : null;
    }
    container.addEventListener("mouseover", function (event) {
      if (!state.ready) return;
      var found = wordFrom(event.target);
      if (!found) return;
      var id = found.node.dataset.vocabWordId || "";
      if (id === lastWordId) return;
      lastWordId = id;
      if (state.hoverTimer) clearTimeout(state.hoverTimer);
      if (state.hideTimer) clearTimeout(state.hideTimer);
      state.hoverTimer = setTimeout(function () {
        if (!state.ready) return;
        showMenu(found.node, found.word, options);
        if (state.dropdown) state.dropdown.dataset.wordId = id;
      }, options.hoverDelay === undefined ? state.cfg.hover_delay : options.hoverDelay);
    });
    container.addEventListener("mouseout", function (event) {
      // В keymemo слово состоит из отдельных span: переход между его буквами
      // не должен сбрасывать таймер меню.
      var leaving = wordFrom(event.target);
      var entering = wordFrom(event.relatedTarget);
      if (leaving && entering && leaving.node.dataset.vocabWordId === entering.node.dataset.vocabWordId) return;
      if (leaving) lastWordId = "";
      if (state.hoverTimer) clearTimeout(state.hoverTimer);
      if (state.dropdown) {
        if (state.hideTimer) clearTimeout(state.hideTimer);
        state.hideTimer = setTimeout(hideMenu, 400);
      }
    });
    container.addEventListener("click", function (event) {
      if (!state.ready) return;
      var found = wordFrom(event.target);
      if (!found) return;
      event.preventDefault();
      event.stopPropagation();
      hideMenu();
      startWord(found.word, options, exampleFor(found.node, found.word, options));
    });
  }

  function openForm(initialWord, opts, initialExample) {
    if (!ready()) return;
    var options = extend({}, opts || {});
    hideMenu();
    if (state.modal) state.modal.remove();
    if (!options.paused && options.onPause) options.onPause();
    state.activeOpts = options;
    injectStyles();
    var overlay = el("div", "vb-overlay");
    var form = el("form", "vb-form");
    overlay.appendChild(form);
    document.body.appendChild(overlay);
    state.modal = overlay;

    var title = el("h3", "", "Добавить слово в vocabulary");
    form.appendChild(title);

    form.appendChild(el("label", "", "Слово"));
    var wordInput = el("input");
    wordInput.type = "text";
    wordInput.value = initialWord || "";
    wordInput.autocomplete = "off";
    wordInput.setAttribute("aria-label", "Слово");
    form.appendChild(wordInput);

    var transcription = el("div", "vb-transcription", "Транскрипция: —");
    form.appendChild(transcription);

    var mastery = el("div", "vb-mastery");
    mastery.hidden = true;
    form.appendChild(mastery);

    form.appendChild(el("label", "", "Перевод (можно редактировать)"));
    var translation = el("textarea");
    translation.rows = 2;
    translation.setAttribute("aria-label", "Перевод");
    form.appendChild(translation);

    form.appendChild(el("label", "", "Пример употребления (можно редактировать)"));
    var example = el("textarea");
    example.rows = 3;
    example.setAttribute("aria-label", "Пример употребления");
    // По умолчанию пример — предложение из набранного текста, где выбрали слово.
    var sourceExample = initialExample === undefined ? exampleFor(null, initialWord, options) : initialExample;
    var autoExample = String(sourceExample || "").replace(/\s+/g, " ").trim().slice(0, 600);
    example.value = autoExample;
    form.appendChild(example);

    var hitsBox = el("div", "vb-section");
    hitsBox.appendChild(el("div", "vb-section-title", "Варианты из карточек и словаря"));
    var hits = el("div", "vb-hits");
    hitsBox.appendChild(hits);
    form.appendChild(hitsBox);

    var errorBox = el("div", "vb-error");
    errorBox.hidden = true;
    form.appendChild(errorBox);

    var actions = el("div", "vb-actions");
    var cancel = el("button", "vb-ghost", "Отмена");
    cancel.type = "button";
    var submit = el("button", "vb-primary", "Отправить в vocabulary");
    submit.type = "submit";
    actions.appendChild(cancel);
    actions.appendChild(submit);
    form.appendChild(actions);

    var editing = {
      cardId: "",
      replaceWord: "",
      lastWord: initialWord || "",
      partOfSpeech: "",
      definition: "",
      sourceDictID: "",
      sourcePriority: 10,
      transcription: ""
    };

    function setError(message) {
      errorBox.textContent = message || "";
      errorBox.hidden = !message;
    }

    function applyHit(hit, fromCard) {
      var text = hitText(hit.original_definition || hit.definition || hit.definition_html);
      if (text && !translation.value.trim()) translation.value = text.slice(0, 300);
      if (hit.example && !example.value.trim()) example.value = String(hit.example).slice(0, 600);
      if (hit.transcription) {
        editing.transcription = String(hit.transcription);
        transcription.textContent = "Транскрипция: " + editing.transcription + " (из словаря, не редактируется)";
      }
      if (hit.part_of_speech) editing.partOfSpeech = String(hit.part_of_speech);
      if (!fromCard) {
        if (text) editing.definition = text;
        if (hit.dict_id) editing.sourceDictID = String(hit.dict_id);
        if (hit.source_priority !== undefined) editing.sourcePriority = Number(hit.source_priority) || 10;
      }
    }

    function applyCard(card) {
      editing.cardId = card.id || "";
      editing.replaceWord = card.word || "";
      editing.transcription = card.transcription || "";
      editing.partOfSpeech = card.part_of_speech || "";
      editing.definition = card.definition || "";
      editing.sourceDictID = card.source_dict_id || "";
      editing.sourcePriority = Number(card.source_priority) || 10;
      transcription.textContent = "Транскрипция: " + (editing.transcription || "—") +
        (editing.transcription ? " (из карточки, не редактируется)" : "");
      if (card.translation && !translation.value.trim()) translation.value = card.translation;
      if (card.example && !example.value.trim()) example.value = card.example;
      mastery.hidden = false;
      mastery.textContent = "Карточка найдена: уровень изученности " + (card.mastery || 0) +
        "/5, повторений: " + (card.repetitions || 0) + ". Можно изменить перевод и пример.";
      title.textContent = "Карточка в vocabulary";
    }

    function addHitButton(source, text, meta, word, onChoose, speakWord) {
      var row = el("button", "vb-hit");
      row.type = "button";
      var body = el("div", "vb-hit-body");
      body.appendChild(el("div", "vb-hit-meta", meta));
      body.appendChild(el("div", "vb-hit-text", text.slice(0, 180) || "Без толкования"));
      row.appendChild(body);
      var speakBtn = el("button", "vb-speak", "▶");
      speakBtn.type = "button";
      speakBtn.title = "Озвучить слово";
      speakBtn.setAttribute("aria-label", "Озвучить слово");
      speakBtn.addEventListener("click", function (event) {
        event.stopPropagation();
        speak(speakWord || word, undefined, speakBtn);
      });
      row.appendChild(speakBtn);
      row.addEventListener("click", function () {
        onChoose();
        submit.focus();
      });
      hits.appendChild(row);
    }

    async function refresh() {
      var seq = ++state.suggestSeq;
      var word = wordInput.value.trim();
      hits.textContent = "";
      if (!word) {
        mastery.hidden = true;
        editing.cardId = "";
        editing.replaceWord = "";
        editing.lastWord = "";
        title.textContent = "Добавить слово в vocabulary";
        return;
      }
      setError("");
      var changed = lower(editing.lastWord) !== lower(word);
      editing.lastWord = word;
      if (changed && !exactCardFor(word)) {
        // Слово изменилось: старые поля и привязку к другой карточке не переносим.
        // Привязка к редактируемой карточке (cardId/replaceWord) сохраняется,
        // чтобы при сохранении заменить слово, а не создать дубликат.
        translation.value = "";
        example.value = autoExample;
        editing.transcription = "";
        editing.definition = "";
        editing.partOfSpeech = "";
        editing.sourceDictID = "";
        mastery.hidden = true;
        title.textContent = "Добавить слово в vocabulary";
        transcription.textContent = "Транскрипция: —";
      }
      try {
        // Приоритет: сначала карточки пользователя, затем словарь skdict.
        var found = await searchCards(word);
        if (seq !== state.suggestSeq) return;
        var exact = (found.cards || []).filter(function (c) { return lower(c.word) === lower(word); })[0];
        var hadCard = !!exact;
        function exactCardFor(w) {
          return editing.cardId && lower(editing.replaceWord) === lower(w);
        }
        if (exact) {
          applyCard(exact);
          addHitButton("card", exact.translation || exact.definition || exact.word,
            "Карточка · уровень " + (exact.mastery || 0) + "/5", exact.word, function () {
              translation.value = exact.translation || "";
              if (exact.example && !example.value.trim()) example.value = exact.example;
            }, exact.word);
        }
        (found.cards || []).forEach(function (card) {
          if (exact && card.id === exact.id) return;
          addHitButton("card", card.translation || card.definition || card.word,
            "Похожая карточка · " + card.word, card.word, function () {
              wordInput.value = card.word;
              refresh();
            }, card.word);
        });

        // Подсказки словаря приходят и при редактировании слова из карточки.
        var looked = await lookup(word);
        if (seq !== state.suggestSeq) return;
        (looked.results || []).slice(0, 8).forEach(function (hit) {
          var text = hitText(hit);
          var preview = text + (hit.example ? " · Пример: " + String(hit.example) : "");
          var meta = [hit.dict_name || "skdict", hit.part_of_speech || "",
            hit.transcription || ""].filter(Boolean).join(" · ");
          addHitButton("dict", preview, meta, word, function () {
            applyHit(hit, false);
            if (text && !translation.value.trim()) translation.value = text.slice(0, 300);
          }, word);
        });
        if (!hadCard && !(looked.results || []).length) {
          hits.appendChild(el("div", "vb-hit-meta", "В карточках и словаре ничего не нашлось — введите перевод вручную."));
        }
        // Озвучка текущего слова доступна всегда (Kokoro через vocabulary).
        var speakRow = el("div", "vb-section");
        var speakBtn = el("button", "vb-speak", "▶ Озвучить «" + word + "»");
        speakBtn.type = "button";
        speakBtn.addEventListener("click", function () { speak(word, undefined, speakBtn); });
        speakRow.appendChild(speakBtn);
        hits.appendChild(speakRow);
      } catch (err) {
        if (seq === state.suggestSeq) setError(err.message || "не удалось загрузить подсказки");
      }
    }

    wordInput.addEventListener("input", function () {
      if (state.suggestTimer) clearTimeout(state.suggestTimer);
      state.suggestTimer = setTimeout(refresh, 320);
    });

    function finish() {
      var opts = state.activeOpts;
      state.modal = null;
      state.activeOpts = null;
      overlay.remove();
      if (opts && opts.onResume) opts.onResume();
    }

    cancel.addEventListener("click", function () { finish(); });
    overlay.addEventListener("click", function (event) {
      if (event.target === overlay) finish();
    });
    form.addEventListener("keydown", function (event) {
      if (event.key === "Escape") { event.preventDefault(); finish(); }
    });
    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      setError("");
      submit.disabled = true;
      var word = wordInput.value.trim();
      var tr = translation.value.trim();
      if (!word || !tr) {
        setError("Укажите слово и перевод.");
        submit.disabled = false;
        return;
      }
      var payload = {
        word: word,
        translation: tr,
        example: example.value.trim(),
        definition: editing.definition,
        part_of_speech: editing.partOfSpeech,
        transcription: editing.transcription,
        source_dict_id: editing.sourceDictID,
        source_priority: editing.sourcePriority,
        deck_title: state.cfg.unsorted_deck
      };
      if (editing.cardId) {
        payload.card_id = editing.cardId;
        if (lower(editing.replaceWord) !== lower(word)) payload.replace_word = editing.replaceWord;
      }
      try {
        var saved = await saveCard(payload);
        toast(saved.replaced ? "Слово заменено в vocabulary" : "Слово отправлено в vocabulary");
        finish();
        if (options.onDone) options.onDone(saved);
      } catch (err) {
        setError(err.message || "не удалось сохранить карточку");
      } finally {
        submit.disabled = false;
      }
    });

    wordInput.focus();
    wordInput.select();
    refresh();
  }

  global.VocabBridge = {
    init: init,
    enabled: enabled,
    me: me,
    config: config,
    searchCards: searchCards,
    lookup: lookup,
    saveCard: saveCard,
    speak: speak,
    markWords: markWords,
    markWordsSimple: markWordsSimple,
    attach: attach,
    openForm: openForm,
    hideMenu: hideMenu
  };
})(window);
