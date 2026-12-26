# Third-party software and data

## Data / fonts (bundled)

| Name | Use | License |
| --- | --- | --- |
| KanjiVG (Ulrich Apel), release r20260714 | stroke shapes and order → `content/kanjivg/*.json` | CC BY-SA 3.0 |
| KANJIDIC2 (EDRDG) | grades (学年別漢字配当表 2020), readings → `content/kanji/education-kanji.json` | CC BY-SA 4.0 |
| Bravura (Steinberg Media Technologies GmbH) | outlines of clefs, accidentals and the note head → `web/packages/item-types/src/music/glyphs.ts` | SIL OFL 1.1 (`web/packages/item-types/licenses/Bravura-OFL.txt`) |
| BIZ UDPGothic (Morisawa / Google Fonts) | UI font → `web/app/public/fonts` | SIL OFL 1.1 (`web/app/public/fonts/OFL.txt`) |

Derived data files above are shared under the same licenses (ShareAlike). The in-app "このアプリについて" page shows the credits.

## Go modules

| Module | License |
| --- | --- |
| github.com/open-spaced-repetition/go-fsrs/v4 | MIT |
| modernc.org/sqlite (and modernc.org/* deps) | BSD-3-Clause |
| github.com/pressly/goose/v3 | MIT |
| golang.org/x/crypto (argon2) | BSD-3-Clause |
| gopkg.in/yaml.v3 | MIT / Apache-2.0 |
| sqlc (code generator, build-time only, via Docker) | MIT |

## npm packages

| Package | License |
| --- | --- |
| react, react-dom | MIT |
| react-router | MIT |
| @tanstack/react-query | MIT |
| vite, @vitejs/plugin-react | MIT |
| typescript | Apache-2.0 |
| vitest, @playwright/test, jsdom (dev) | MIT / Apache-2.0 |
| yaml (tools) | ISC |
