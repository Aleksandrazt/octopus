// Команда запускает сервис уведомлений
package main

import "conductor/common-go/app"

// main запускает сервис уведомлений
func main() {
	app.Main("notifications", "8081")
}
