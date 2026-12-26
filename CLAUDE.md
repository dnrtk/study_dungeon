# CLAUDE.md — かんじダンジョン 作業ルール

1. 最初に `docs/requirements.md`（要件定義書＋実装指示書）を読む。仕様と実装が食い違うときは、勝手に決めずに質問する。
2. フェーズの順に進める。各フェーズの最後に全テストを実行し、受け入れ基準の達成状況を報告する。
3. ドメインのコードで現在時刻を直接取らない（Go は `server/internal/clock`、TS は注入した時計／`performance.now()` を基準にした相対時刻）。
4. 判定の閾値（`web/packages/judge/judge-config.json`）、報酬の数値、ゲームバランス（`content/game/*.json`）は設定ファイルに置き、コードに書かない。
5. 子ども向けの文言は `web/app/src/text/kid.ts` に集める。漢字を使う語は `{漢字|かな}` で書き、画面では `useKidText()` で取り出す（子どもの学年までに習う字だけでできた語は漢字、それ以外はかな。クエストの出題中は答えの字を含む語をかなにする）。
6. マイグレーションは追加のみ（`server/migrations/0000N_*.sql`）。既存のマイグレーションを書き換えない。学習履歴（attempts、review_logs、reward_ledger）は消さない。
7. 外部への通信（CDN、アクセス解析、外部フォント）を入れない。フォントは同梱（BIZ UDPゴシック, OFL）。
8. 大きな依存ライブラリを足す前に相談する。ライセンスは `THIRD_PARTY.md` にまとめる。
9. コミットは小さく、Conventional Commits 形式で。

## 構成と主なコマンド

| 場所 | 中身 | コマンド |
| --- | --- | --- |
| `server/` | Go API・スケジューラ（FSRS）・時間計測・報酬 | `cd server && go test ./...` |
| `server/internal/store/queries/*.sql` | sqlc のクエリ | `docker run --rm -v "$PWD/server:/src" -w /src sqlc/sqlc generate` |
| `web/packages/judge` | 手書き判定（純粋関数） | `pnpm --filter @kd/judge test` |
| `web/packages/item-types` | 出題形式プラグイン（kanji.* / yoji.* / music.*） | |
| `web/packages/monster-art` | パーツ合成のモンスター SVG | `pnpm --filter @kd/monster-art test` |
| `web/packages/battle` | シード固定のバトルエンジン | `pnpm --filter @kd/battle test` |
| `web/app` | React アプリ（/kid と /parent） | `pnpm build` / `pnpm --filter @kd/app e2e` |
| `tools/kanjivg-import` | KanjiVG → `content/kanjivg/*.json` | `pnpm kanjivg-import`（入力は `tools/.cache`） |
| `tools/pack-build` | `sentences.txt` → `pack.yaml`（初回生成用） | `node tools/pack-build/src/main.ts` |
| `tools/pack-build/src/music.ts` | 音楽パック `content/packs/music/pack.yaml` の生成（直接編集せず、これを直して再生成） | `node tools/pack-build/src/music.ts` |
| `tools/pack-lint` | パックの検証 | `pnpm pack-lint` |
| `tools/rejudge` | 保存済み回答の一括再判定 | `pnpm rejudge -- --db data/kanji-dungeon.sqlite` |

- 開発時: `cd server && DATA_DIR=../data CONTENT_DIR=../content WEB_DIR=../web/app/dist go run ./cmd/server` と `pnpm dev`（Vite が /api を 8080 へプロキシ）。
- 全テスト: `cd server && go test ./...` と `pnpm -r test` と `pnpm --filter @kd/app e2e`。
- 要件からの意図的な差分は `docs/2026-11-30_かんじダンジョン実装レポート.html` に記録している。
