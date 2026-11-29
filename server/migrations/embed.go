// Package migrations embeds the goose SQL migrations. Migrations are append-only:
// never edit an existing file (CLAUDE.md rule 6).
package migrations

import "embed"

//go:embed *.sql
var FS embed.FS
