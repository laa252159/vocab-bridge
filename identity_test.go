package bridge

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestSignVerify(t *testing.T) {
	const secret = "unit-test-shared-secret"
	id := Identity{Provider: "github", Subject: "4242", Email: "user@example.com", Issuer: "vocab-bridge"}
	token, err := Sign(secret, id, time.Minute)
	if err != nil {
		t.Fatalf("Sign: %v", err)
	}
	got, err := Verify(secret, token)
	if err != nil {
		t.Fatalf("Verify: %v", err)
	}
	if got.Provider != id.Provider || got.Subject != id.Subject || got.Email != id.Email || got.Issuer != id.Issuer {
		t.Fatalf("идентификатор изменился: %+v", got)
	}
	if got.ExpiresAt <= time.Now().Unix() {
		t.Fatal("срок действия не задан")
	}
	if _, err := Verify("another-shared-secret", token); err != ErrToken {
		t.Errorf("чужой секрет: got %v, want ErrToken", err)
	}
	if _, err := Verify(secret, token+"x"); err != ErrToken {
		t.Errorf("подмена подписи: got %v, want ErrToken", err)
	}
	expired, err := Sign(secret, id, -time.Minute)
	if err != nil {
		t.Fatalf("Sign expired: %v", err)
	}
	if _, err := Verify(secret, expired); err != ErrExpired {
		t.Errorf("истёкший токен: got %v, want ErrExpired", err)
	}
}

func TestValidation(t *testing.T) {
	if err := CheckSecret("short"); err != ErrSecret {
		t.Errorf("короткий секрет: %v", err)
	}
	if _, err := Sign("proper-long-secret", Identity{Email: "a@b.com"}, 0); err != nil {
		t.Errorf("email-идентификатор должен быть допустим: %v", err)
	}
	if _, err := Sign("proper-long-secret", Identity{}, 0); err != ErrEmptyID {
		t.Errorf("пустой идентификатор: %v", err)
	}
}

func TestServiceHandler(t *testing.T) {
	const secret = "handler-test-shared-secret"
	cfg := ServiceConfig{
		Enabled:       true,
		VocabularyURL: "https://vocabulary.starkuz.ru/",
		UnsortedDeck:  "unsorted",
		DefaultVoice:  "af_heart",
		Secret:        secret,
		Identity: func(*http.Request) (Identity, bool) {
			return Identity{Provider: "github", Subject: "7", Email: "a@b.com"}, true
		},
	}
	h := cfg.Handler()

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/config", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /config -> %d", rec.Code)
	}
	var widget WidgetConfig
	if err := json.Unmarshal(rec.Body.Bytes(), &widget); err != nil {
		t.Fatalf("config JSON: %v", err)
	}
	if !widget.Enabled || widget.VocabularyURL != "https://vocabulary.starkuz.ru" ||
		widget.UnsortedDeck != "unsorted" || widget.TokenURL != "/vocab-bridge/token" {
		t.Fatalf("неверная конфигурация: %+v", widget)
	}
	if strings.Contains(rec.Body.String(), secret) {
		t.Fatal("секрет попал в публичную конфигурацию")
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/vocab-bridge.js", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "VocabBridge") {
		t.Fatalf("GET /vocab-bridge.js -> %d", rec.Code)
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/token", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /token -> %d: %s", rec.Code, rec.Body.String())
	}
	var tok TokenResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &tok); err != nil {
		t.Fatalf("token JSON: %v", err)
	}
	id, err := Verify(secret, tok.Token)
	if err != nil || id.Provider != "github" || id.Subject != "7" {
		t.Fatalf("проверка токена: %+v, %v", id, err)
	}

	cfg.Identity = func(*http.Request) (Identity, bool) { return Identity{}, false }
	rec = httptest.NewRecorder()
	cfg.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/token", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("гость должен получить 401, Got %d", rec.Code)
	}

	// При монтировании через ServeMux в URL остаётся полный префикс.
	cfg.Identity = func(*http.Request) (Identity, bool) {
		return Identity{Provider: "github", Subject: "7", Email: "a@b.com"}, true
	}
	mux := http.NewServeMux()
	mux.Handle("/vocab-bridge/", cfg.Handler())
	for _, suffix := range []string{"config", "token", "vocab-bridge.js"} {
		rec = httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/vocab-bridge/"+suffix, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("GET /vocab-bridge/%s (mounted) -> %d: %s", suffix, rec.Code, rec.Body.String())
		}
	}
}

func TestClient(t *testing.T) {
	const secret = "client-test-shared-secret"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") == "" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		if _, err := Verify(secret, strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")); err != nil {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/api/v1/bridge/me" {
			_, _ = w.Write([]byte(`{"ok":true,"user":{"id":"u1","active":true}}`))
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()

	c := NewClient(srv.URL, secret)
	me, err := c.Me(context.Background(), Identity{Provider: "github", Subject: "9"})
	if err != nil || !me.OK || me.User.ID != "u1" {
		t.Fatalf("Me: %+v, %v", me, err)
	}
}
