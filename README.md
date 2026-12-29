# vocab-bridge

Переиспользуемый модуль для связи сервисов starkuz.ru с [vocabulary](https://github.com/laa252159/vocabulary): пользователь наводит или кликает по слову в набранном тексте, видит предложение добавить его в словарь, а форма сама находит это слово в карточках и в `skdict`, предлагает перевод, пример (то предложение, из которого выбрали слово) и озвучку Kokoro.

Референтная интеграция — [keymemo](https://github.com/laa252159/keymemo) (чекбокс «Работа со словарём»). Модуль не зависит от keymemo и подключается к любому сервису с OAuth-аккаунтом.

## Как это работает

```text
Сервис-источник (keymemo / другой сервис)         vocabulary
┌────────────────────────────────────────┐        ┌─────────────────────────────────────┐
│ 1. Вошедший пользователь               │        │                                     │
│ 2. GET /vocab-bridge/token             │        │                                     │
│    подписывает (provider, subject,     │        │                                     │
│    email) общим VOCAB_BRIDGE_SECRET    │        │                                     │
│ 3. Браузер: /vocab-bridge.js           │        │                                     │
│    VocabBridge.init() ─── Bearer ──────┼───────►│ GET /api/v1/bridge/me               │
│                                        │        │ проверяет совпадение аккаунта        │
│ 4. Наведение/клик по слову             │        │                                     │
│    → меню → пауза набора → форма       │        │                                     │
│    сначала карточки, затем словарь ────┼───────►│ GET /api/v1/bridge/cards?q=...      │
│                                        │        │ GET /api/v1/bridge/lookup?q=...     │
│                                        │        │ GET /api/v1/bridge/speech?text=...  │
│ 5. «Отправить в vocabulary» ───────────┼───────►│ POST /api/v1/bridge/cards           │
│                                        │        │ карточка → колода unsorted          │
└────────────────────────────────────────┘        └─────────────────────────────────────┘
```

**Проверка равенства аккаунтов.** Секрет `VOCAB_BRIDGE_SECRET` известен только серверам, в браузер он не попадает. `/vocab-bridge/token` выдаёт короткоживущий (5 минут по умолчанию) токен вида `base64url(payload).base64url(HMAC-SHA256(payload))`, где `payload` содержит `provider`, `subject`, `email`, `iss`, `exp`. vocabulary проверяет подпись и ищет пользователя в `user_identities` по `(provider, subject)`, при отсутствии — по подтверждённому email. Пользователь с неподтверждённой почтой в vocabulary не может добавлять слова.

**Приоритет и замена.** Сначала ищутся карточки пользователя (точное совпадение первым), затем статьи `skdict`. Если слово взято из карточки и пользователь его изменил, подсказки словаря всё равно приходят; при сохранении старая карточка удаляется, а новая наследует уровень изученности, статистику повторений и принадлежность колодам. Новые карточки всегда попадают в колоду `unsorted`.

## Установка

### 1. Зависимость

В `go.mod` сервиса-источника и `vocabulary`:

```go
require github.com/laa252159/vocab-bridge v0.1.0
```

Репозиторий публичный: дополнительные токены и `GOPRIVATE` для сборки не нужны.

### 2. Переменные окружения

| Где | Переменная | По умолчанию | Назначение |
|---|---|---|---|
| сервис-источник | `VOCAB_BRIDGE_SECRET` | — | общий секрет (≥ 16 символов); пустое значение отключает функцию |
| сервис-источник | `VOCABULARY_URL` | `https://vocab.starkuz.ru` | адрес vocabulary |
| сервис-источник | `VOCAB_BRIDGE_DECK` | `unsorted` | имя колоды для новых карточек |
| vocabulary | `VOCAB_BRIDGE_SECRET` | — | тот же секрет; включает внешний API |
| vocabulary | `VOCAB_BRIDGE_ORIGINS` | `*` | разрешённые `Origin` браузера через запятую |
| vocabulary | `VOCAB_BRIDGE_DECK` | `unsorted` | колода для внешних карточек |

### 3. Серверная часть сервиса-источника

Смонтируйте `ServiceConfig.Handler()` на `/vocab-bridge/`. Он отдаёт три маршрута:

- `GET /vocab-bridge/config` — публичная конфигурация виджета (без секретов);
- `GET /vocab-bridge/token` — подписанный токен для вошедшего пользователя (401 для гостя);
- `GET /vocab-bridge/vocab-bridge.js` — встроенный браузерный скрипт (`//go:embed`).

```go
import (
    "net/http"
    "os"

    bridge "github.com/laa252159/vocab-bridge"
)

func registerVocabBridge(mux *http.ServeMux, storage *Store) {
    cfg := bridge.ServiceConfig{
        Enabled:       true,                             // например, при настроенном секрете
        VocabularyURL: os.Getenv("VOCABULARY_URL"),      // "https://vocab.starkuz.ru"
        UnsortedDeck:  os.Getenv("VOCAB_BRIDGE_DECK"),   // "unsorted"
        Secret:        os.Getenv("VOCAB_BRIDGE_SECRET"),
        Identity: func(r *http.Request) (bridge.Identity, bool) {
            user := currentUser(r) // из сессии вашего сервиса
            if user == nil {
                return bridge.Identity{}, false
            }
            id, err := storage.IdentityByUser(r.Context(), user.ID)
            if err != nil {
                return bridge.Identity{Email: user.Email}, user.Email != ""
            }
            return bridge.Identity{
                Provider: id.Provider,
                Subject:  id.Subject,
                Email:    id.Email,
            }, true
        },
    }
    mux.Handle("/vocab-bridge/", cfg.Handler())
}
```

`Identity` обязана возвращать подтверждённый OAuth-аккаунт: `provider` + `subject` (например, `github` и числовой ID), плюс `email` как запасной способ сопоставления. Если сервис использует apidoc с проверкой «нет маршрутов вне описания», монтируйте через `api.Mount(mux, "/vocab-bridge/", cfg.Handler())`.

### 4. Браузерная часть

Подключите скрипт один раз на странице и вызовите `init()`:

```html
<script src="/vocab-bridge/vocab-bridge.js"></script>
<script>
  const result = await VocabBridge.init(); // {} — параметры поверх /vocab-bridge/config
  if (result.ok) {
    VocabBridge.attach(document.getElementById("target"), {
      onPause: () => pauseTyping(),    // необязательно: приостановить набор
      onResume: () => resumeTyping(),  // необязательно: продолжить набор
      onDone: () => {},                // необязательно: после успешного сохранения
      hoverDelay: 280,                 // необязательно, мс
      getExample: () => target.textContent.trim() // необязательно: предложение из текста хоста
    });
    VocabBridge.markWordsSimple(document.getElementById("target"));
  } else {
    console.warn(result.error); // аккаунты не совпадают, почта не подтверждена и т.д.
  }
</script>
```

Методы `VocabBridge`:

| Метод | Что делает |
|---|---|
| `init(userConfig?)` | загружает конфигурацию, получает токен и проверяет `/api/v1/bridge/me`; возвращает `{ok, enabled, user, identity, error}` |
| `enabled()` / `me()` / `config()` | состояние проверки, профиль vocabulary, конфигурация |
| `markWords(container, spans)` | помечает слова в тексте, отрисованном по одному `<span>` на символ (как `#target` в keymemo): добавляет `class="vb-word"` и `data-vocab-word` каждому спану слова, не пересоздавая DOM |
| `markWordsSimple(container)` | оборачивает слова обычного текста в `<span class="vb-word" data-vocab-word="...">` |
| `attach(container, opts)` | наведение → выпадающее меню «Добавить «слово» в словарь»; клик по слову или пункту меню → пауза и форма; пример по умолчанию — предложение из текста, где выбрали слово (`opts.getExample(anchor, word)` переопределяет его) |
| `openForm(word, opts, example?)` | открыть форму программно с подставленным словом и примером |
| `hideMenu()` | закрыть выпадающее меню |
| `searchCards(q)` / `lookup(q)` / `saveCard(payload)` / `speak(text, voice?, button?)` | прямой доступ к тем же вызовам, если нужна своя форма |

В keymemo `markWords` вызывается после каждой перерисовки (`repaint`), потому что `repaint` сбрасывает `className` у спанов; скрипт использует CSS-переменные сервиса (`--accent`, `--surface`, `--border`, `--text`), поэтому подходит и для светлой, и для тёмной темы.

### 5. Backend-клиент (по желанию)

Если сервису удобнее отправлять карточки с сервера, а не из браузера:

```go
c := bridge.NewClient(os.Getenv("VOCABULARY_URL"), os.Getenv("VOCAB_BRIDGE_SECRET"))
id := bridge.Identity{Provider: "github", Subject: "4242", Email: "user@example.com"}

me, err := c.Me(ctx, id)                                  // проверка аккаунта
found, err := c.SearchCards(ctx, id, "bridge")            // поиск в карточках
saved, err := c.SaveCard(ctx, id, bridge.SaveCardRequest{
    CardInput: bridge.CardInput{Word: "bridge", Translation: "мост"},
})
```

## API vocabulary

Все маршруты, кроме `/config`, требуют `Authorization: Bearer <токен>`; кросс-доменные вызовы из браузера обслуживаются CORS по `VOCAB_BRIDGE_ORIGINS` (cookie не используются).

| Маршрут | Описание |
|---|---|
| `GET /api/v1/bridge/config` | `{enabled, vocabulary_url, dictionary_url, unsorted_deck}` |
| `GET /api/v1/bridge/me` | `{ok, user, identity}` — проверка совпадения аккаунтов |
| `GET /api/v1/bridge/cards?q=` | `{cards, deck}` — точное совпадение первым, затем подстроки |
| `POST /api/v1/bridge/cards` | создать или заменить карточку, `{card, replaced, deck}`; `409` с `existing` при дубликате |
| `GET /api/v1/bridge/lookup?q=&pos=` | `{results}` — толкования, примеры, транскрипции из `skdict` |
| `GET /api/v1/bridge/speech?text=&voice=` | `audio/mpeg` — озвучка Kokoro (голоса `af_`/`am_`) |

Тело `POST /api/v1/bridge/cards`:

```json
{
  "word": "bridges",
  "translation": "мосты",
  "example": "two bridges",
  "definition": "",
  "part_of_speech": "noun",
  "transcription": "",
  "source_dict_id": "",
  "source_priority": 10,
  "card_id": "id-старой-карточки",
  "replace_word": "bridge",
  "deck_title": "unsorted"
}
```

`word` и `translation` обязательны. `card_id` или `replace_word` указывают на редактируемую карточку: если `word` отличается (без учёта регистра), старая карточка удаляется и создаётся новая с сохранением `mastery`, `repetitions` и всех связей с колодами; если слово то же — поля обновляются на месте. `deck_title` должен совпадать с `VOCAB_BRIDGE_DECK` (по умолчанию `unsorted`).

## Разработка

```bash
go test ./...
node --check vocab-bridge.js
node --test script_test.js
go vet ./...
```

Структура: `identity.go` (подпись/проверка токена), `types.go` (JSON-контракты), `client.go` (HTTP-клиент), `service.go` (обработчик сервиса-источника), `embed.go` и `vocab-bridge.js` (браузерная часть).
