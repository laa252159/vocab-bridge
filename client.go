package bridge

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Client — серверный клиент API vocabulary от имени подтверждённого
// пользователя. Используется сервисами, которым удобнее ходить в vocabulary
// с backend, а не из браузера.
type Client struct {
	BaseURL string
	Secret  string
	HTTP    *http.Client
	TTL     time.Duration
}

// NewClient создаёт клиента.
func NewClient(baseURL, secret string) *Client {
	return &Client{
		BaseURL: strings.TrimRight(baseURL, "/"),
		Secret:  secret,
		HTTP:    &http.Client{Timeout: 10 * time.Second},
	}
}

// Me проверяет, что аккаунт сервиса совпадает с аккаунтом vocabulary.
func (c *Client) Me(ctx context.Context, id Identity) (MeResponse, error) {
	var out MeResponse
	err := c.do(ctx, id, http.MethodGet, "/api/v1/bridge/me", nil, &out)
	return out, err
}

// SearchCards ищет слова в карточках пользователя.
func (c *Client) SearchCards(ctx context.Context, id Identity, query string) (SearchResponse, error) {
	var out SearchResponse
	u := "/api/v1/bridge/cards?q=" + url.QueryEscape(strings.TrimSpace(query))
	err := c.do(ctx, id, http.MethodGet, u, nil, &out)
	return out, err
}

// SaveCard создаёт или заменяет карточку в колоде unsorted.
func (c *Client) SaveCard(ctx context.Context, id Identity, req SaveCardRequest) (SaveCardResponse, error) {
	var out SaveCardResponse
	body, err := json.Marshal(req)
	if err != nil {
		return out, err
	}
	err = c.do(ctx, id, http.MethodPost, "/api/v1/bridge/cards", body, &out)
	return out, err
}

func (c *Client) do(ctx context.Context, id Identity, method, path string, body []byte, dst any) error {
	token, err := Sign(c.Secret, id, c.TTL)
	if err != nil {
		return err
	}
	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+path, reader)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	client := c.HTTP
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("vocabulary bridge: %w", err)
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("vocabulary bridge: %s: %s", resp.Status, strings.TrimSpace(string(data[:min(len(data), 200)])))
	}
	if dst == nil {
		return nil
	}
	return json.Unmarshal(data, dst)
}
