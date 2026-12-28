package bridge

// Контракты API vocabulary для внешних сервисов. Поля совпадают с JSON-схемой
// vocabulary, поэтому клиент и браузерный скрипт говорят на одном языке.

// User — профиль vocabulary, подтверждённый по совпадению аккаунта.
type User struct {
	ID     string `json:"id"`
	Login  string `json:"login"`
	Email  string `json:"email"`
	Active bool   `json:"active"`
	Voice  string `json:"voice"`
}

// MeResponse — ответ проверки совпадения учётных записей.
type MeResponse struct {
	OK       bool     `json:"ok"`
	User     User     `json:"user"`
	Identity Identity `json:"identity"`
}

// Card — карточка слова из библиотеки vocabulary.
type Card struct {
	ID             string `json:"id"`
	Word           string `json:"word"`
	PartOfSpeech   string `json:"part_of_speech"`
	Transcription  string `json:"transcription"`
	Definition     string `json:"definition"`
	Translation    string `json:"translation"`
	Example        string `json:"example"`
	SourceDictID   string `json:"source_dict_id"`
	SourcePriority int    `json:"source_priority"`
	Repetitions    int    `json:"repetitions"`
	Mastery        int    `json:"mastery"`
	CreatedAt      string `json:"created_at"`
	UpdatedAt      string `json:"updated_at"`
}

// CardInput — редактируемые поля карточки.
type CardInput struct {
	Word           string `json:"word"`
	PartOfSpeech   string `json:"part_of_speech"`
	Transcription  string `json:"transcription"`
	Definition     string `json:"definition"`
	Translation    string `json:"translation"`
	Example        string `json:"example"`
	SourceDictID   string `json:"source_dict_id"`
	SourcePriority int    `json:"source_priority"`
}

// SaveCardRequest — создание или замена карточки из внешнего сервиса.
// CardID или ReplaceWord указывают на карточку, которую редактирует пользователь.
// Если слово изменилось, старая карточка удаляется, а на её место пишется новая
// с сохранением уровня изученности и принадлежности колодам.
type SaveCardRequest struct {
	CardInput
	CardID      string `json:"card_id,omitempty"`
	ReplaceWord string `json:"replace_word,omitempty"`
	DeckTitle   string `json:"deck_title,omitempty"`
}

// SaveCardResponse — результат сохранения карточки.
type SaveCardResponse struct {
	Card     Card   `json:"card"`
	Replaced bool   `json:"replaced"`
	Deck     string `json:"deck"`
}

// SearchResponse — поиск слов в карточках пользователя.
type SearchResponse struct {
	Cards []Card `json:"cards"`
	Deck  string `json:"deck"`
}

// TokenResponse — ответ эндпоинта /vocab-bridge/token.
type TokenResponse struct {
	Token     string `json:"token"`
	ExpiresIn int    `json:"expires_in"`
}

// WidgetConfig — публичная конфигурация для браузерного скрипта.
type WidgetConfig struct {
	Enabled       bool   `json:"enabled"`
	VocabularyURL string `json:"vocabulary_url"`
	SkdictURL     string `json:"skdict_url"`
	TTSURL        string `json:"tts_url"`
	UnsortedDeck  string `json:"unsorted_deck"`
	DefaultVoice  string `json:"default_voice"`
	TokenURL      string `json:"token_url"`
}
