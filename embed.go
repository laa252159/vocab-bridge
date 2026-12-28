package bridge

import _ "embed"

//go:embed vocab-bridge.js
var browserScript []byte

// Script возвращает браузерный скрипт модуля. Его можно отдать со своего
// маршрута (Handler) или встроить в страницу сервиса.
func Script() []byte { return browserScript }
