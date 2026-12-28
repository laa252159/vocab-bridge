package bridge

import (
	"encoding/json"
	"net/http"
	"path"
	"strings"
	"time"
)

// ServiceConfig — настройки серверной части модуля в сервисе-источнике.
// Секрет никогда не попадает в браузер: он нужен только для подписи короткоживущего
// токена в /token и проверки этого токена на стороне vocabulary.
type ServiceConfig struct {
	Enabled       bool
	VocabularyURL string
	SkdictURL     string
	TTSURL        string
	UnsortedDeck  string
	DefaultVoice  string
	Secret        string
	TokenTTL      time.Duration
	// Identity возвращает подтверждённый OAuth-аккаунт вошедшего пользователя
	// сервиса-источника. Если вернуть false, /token отвечает 401.
	Identity func(r *http.Request) (Identity, bool)
}

// Handler отдаёт три публичных для своего домена маршрута модуля:
// GET /config — настройки виджета, GET /token — подписанный токен вошедшего
// пользователя, GET /vocab-bridge.js — браузерный скрипт.
func (c ServiceConfig) Handler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Обработчик монтируется на /vocab-bridge/, поэтому r.URL.Path
		// содержит полный путь; берём последний сегмент, чтобы работало
		// и при монтировании под другим префиксом.
		route := "/" + path.Base(r.URL.Path)
		switch {
		case r.Method == http.MethodGet && route == "/config":
			c.writeJSON(w, http.StatusOK, c.WidgetConfig())
		case r.Method == http.MethodGet && route == "/token":
			c.token(w, r)
		case r.Method == http.MethodGet && route == "/vocab-bridge.js":
			w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
			w.Header().Set("Cache-Control", "no-cache")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			_, _ = w.Write(Script())
		default:
			http.NotFound(w, r)
		}
	})
}

// WidgetConfig возвращает конфигурацию для браузерного скрипта без секретов.
func (c ServiceConfig) WidgetConfig() WidgetConfig {
	deck := strings.TrimSpace(c.UnsortedDeck)
	if deck == "" {
		deck = "unsorted"
	}
	voice := strings.TrimSpace(c.DefaultVoice)
	if voice == "" {
		voice = "af_heart"
	}
	return WidgetConfig{
		Enabled:       c.Enabled && CheckSecret(c.Secret) == nil,
		VocabularyURL: strings.TrimRight(c.VocabularyURL, "/"),
		SkdictURL:     strings.TrimRight(c.SkdictURL, "/"),
		TTSURL:        strings.TrimRight(c.TTSURL, "/"),
		UnsortedDeck:  deck,
		DefaultVoice:  voice,
		TokenURL:      "/vocab-bridge/token",
	}
}

func (c ServiceConfig) token(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !c.Enabled {
		c.writeError(w, http.StatusNotImplemented, "работа со словарём не включена")
		return
	}
	if err := CheckSecret(c.Secret); err != nil {
		c.writeError(w, http.StatusNotImplemented, "связь со словарём не настроена")
		return
	}
	if c.Identity == nil {
		c.writeError(w, http.StatusNotImplemented, "сервис не передаёт аккаунт пользователя")
		return
	}
	id, ok := c.Identity(r)
	if !ok {
		c.writeError(w, http.StatusUnauthorized, "нужен вход через внешний аккаунт")
		return
	}
	id.Issuer = "vocab-bridge"
	ttl := c.TokenTTL
	if ttl <= 0 {
		ttl = DefaultTokenTTL
	}
	token, err := Sign(c.Secret, id, ttl)
	if err != nil {
		c.writeError(w, http.StatusInternalServerError, "не удалось подписать токен связи")
		return
	}
	c.writeJSON(w, http.StatusOK, TokenResponse{Token: token, ExpiresIn: int(ttl / time.Second)})
}

func (c ServiceConfig) writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func (c ServiceConfig) writeError(w http.ResponseWriter, status int, message string) {
	c.writeJSON(w, status, map[string]string{"error": message})
}
