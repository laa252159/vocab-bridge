# vocab-bridge

Модуль для связи сервисов starkuz.ru с [vocabulary](../vocabulary): выбрать слово из набранного текста, найти его в карточках или словаре и добавить/обновить карточку в колоде `unsorted`.

Состоит из трёх частей:

- **Подписанный идентификатор** (`identity.go`): короткоживущий HMAC-SHA256 токен `payload.sig`. Сервис-источник подписывает подтверждённый OAuth-аккаунт (`provider`, `subject`, `email`) общим секретом `VOCAB_BRIDGE_SECRET`, vocabulary проверяет подпись и ищет совпадение аккаунта в `user_identities` (или по подтверждённому email). Секрет не попадает в браузер.
- **Браузерный скрипт** (`vocab-bridge.js`, встраивается через `//go:embed`): универсальные подсказки слов при наведении/клике, пауза набора через `onPause`/`onResume`, форма с редактируемыми словом/переводом/примером, недоступной для редактирования транскрипцией, вариантами из карточек и `skdict` и озвучкой Kokoro. Сначала ищутся карточки пользователя, затем словарь; даже если слово из карточки изменено, подсказки словаря продолжают приходить, а при сохранении старая карточка заменяется новой с сохранением прогресса.
- **Серверная обвязка** (`service.go`, `client.go`): `ServiceConfig.Handler()` отдаёт `/config`, `/token`, `/vocab-bridge.js`; `Client` позволяет сервису ходить в vocabulary с backend.

## Подключение к сервису

1. Добавить модуль в `go.mod`:

```
require github.com/laa252159/vocab-bridge v0.1.0
```

Для приватного репозитория в окружении сборки нужны доступ к GitHub и
`GOPRIVATE=github.com/laa252159/*` (например, токен в `GITHUB_TOKEN` + `git config --global url."https://x-access-token:${GITHUB_TOKEN}@github.com/".insteadOf "https://github.com/"`).

2. Задать окружение: `VOCAB_BRIDGE_SECRET` (тот же, что в vocabulary), `VOCABULARY_URL`, при необходимости `VOCAB_BRIDGE_DECK` (по умолчанию `unsorted`).

3. Смонтировать обработчик на `/vocab-bridge/`:

```go
cfg := bridge.ServiceConfig{
    Enabled:       true,
    VocabularyURL: "https://vocabulary.starkuz.ru",
    Secret:        os.Getenv("VOCAB_BRIDGE_SECRET"),
    Identity: func(r *http.Request) (bridge.Identity, bool) {
        user := currentUser(r)
        if user == nil {
            return bridge.Identity{}, false
        }
        return bridge.Identity{Provider: "...", Subject: "...", Email: user.Email}, true
    },
}
mux.Handle("/vocab-bridge/", cfg.Handler())
```

4. Подключить скрипт на странице и пометить слова:

```html
<script src="/vocab-bridge/vocab-bridge.js"></script>
<script>
  const res = await VocabBridge.init();
  if (res.ok) {
    VocabBridge.attach(container, { onPause: pauseTyping, onResume: resumeTyping });
    VocabBridge.markWordsSimple(container); // для обычного текста
    // или VocabBridge.markWords(target, state.spans); — для текста по символам, как в keymemo
  }
</script>
```

## API vocabulary

| Маршрут | Назначение |
|---|---|
| `GET /api/v1/bridge/config` | флаг включения и имя колоды |
| `GET /api/v1/bridge/me` | проверка совпадения аккаунтов |
| `GET /api/v1/bridge/cards?q=` | поиск по карточкам пользователя |
| `POST /api/v1/bridge/cards` | создать или заменить карточку в `unsorted` |
| `GET /api/v1/bridge/lookup?q=` | статьи `skdict` (толкования, примеры, транскрипции) |
| `GET /api/v1/bridge/speech?text=&voice=` | озвучка Kokoro |

Все маршруты, кроме `/config`, принимают `Authorization: Bearer <токен>`; CORS задаётся переменной `VOCAB_BRIDGE_ORIGINS` в vocabulary.
