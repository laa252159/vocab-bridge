// Package bridge — модуль связи сервисов с персональным вокабуляром.
//
// Серверная часть подписывает идентификатор вошедшего пользователя общим
// секретом (VOCAB_BRIDGE_SECRET) и отдаёт короткоживущий токен браузеру.
// vocabulary проверяет подпись и сопоставляет внешний аккаунт (provider +
// subject, при отсутствии — подтверждённый email) со своим пользователем.
// Браузерная часть лежит в vocab-bridge.js и не знает секрет.
package bridge

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

const (
	// DefaultTokenTTL — срок жизни токена, который модуль отдаёт браузеру.
	DefaultTokenTTL = 5 * time.Minute
	// MinSecretLen — минимальная длина общего секрета.
	MinSecretLen = 16
)

var (
	ErrSecret  = errors.New("секрет связи слишком короткий")
	ErrToken   = errors.New("неверный токен связи")
	ErrExpired = errors.New("токен связи истёк")
	ErrEmptyID = errors.New("в токене нет идентификатора пользователя")
)

// Identity — внешний аккаунт пользователя, который сервис-источник подтвердил
// своим входом (OAuth). vocabulary ищет совпадение с этим аккаунтом.
type Identity struct {
	Provider  string `json:"provider,omitempty"` // github, google, apple
	Subject   string `json:"subject,omitempty"`  // ID пользователя у провайдера
	Email     string `json:"email,omitempty"`    // подтверждённый email
	Issuer    string `json:"iss,omitempty"`      // имя сервиса-источника
	ExpiresAt int64  `json:"exp"`                // Unix-секунды
}

// Valid проверяет, что в идентификаторе есть чем пользователя опознать.
func (id Identity) Valid() bool {
	return (strings.TrimSpace(id.Provider) != "" && strings.TrimSpace(id.Subject) != "") ||
		strings.TrimSpace(id.Email) != ""
}

// CheckSecret проверяет общий секрет на обеих сторонах.
func CheckSecret(secret string) error {
	if len(strings.TrimSpace(secret)) < MinSecretLen {
		return ErrSecret
	}
	return nil
}

// Sign подписывает идентификатор и возвращает токен вида payload.signature.
// ttl == 0 означает DefaultTokenTTL; отрицательный ttl создаёт уже истёкший токен.
func Sign(secret string, id Identity, ttl time.Duration) (string, error) {
	if err := CheckSecret(secret); err != nil {
		return "", err
	}
	if !id.Valid() {
		return "", ErrEmptyID
	}
	if ttl == 0 {
		ttl = DefaultTokenTTL
	}
	id.ExpiresAt = time.Now().Add(ttl).Unix()
	payload, err := json.Marshal(id)
	if err != nil {
		return "", err
	}
	encoded := base64.RawURLEncoding.EncodeToString(payload)
	return encoded + "." + signPayload(secret, []byte(encoded)), nil
}

// Verify проверяет подпись постоянным временем и срок действия токена.
func Verify(secret, token string) (Identity, error) {
	if err := CheckSecret(secret); err != nil {
		return Identity{}, err
	}
	encoded, sig, ok := strings.Cut(token, ".")
	if !ok || encoded == "" || sig == "" {
		return Identity{}, ErrToken
	}
	expected := signPayload(secret, []byte(encoded))
	if subtle.ConstantTimeCompare([]byte(expected), []byte(sig)) != 1 {
		return Identity{}, ErrToken
	}
	payload, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil {
		return Identity{}, fmt.Errorf("%w: %v", ErrToken, err)
	}
	var id Identity
	if err := json.Unmarshal(payload, &id); err != nil {
		return Identity{}, fmt.Errorf("%w: %v", ErrToken, err)
	}
	if id.ExpiresAt <= time.Now().Unix() {
		return Identity{}, ErrExpired
	}
	if !id.Valid() {
		return Identity{}, ErrEmptyID
	}
	return id, nil
}

func signPayload(secret string, payload []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write(payload)
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
}
