# 実データのラベル付きフィクスチャ (3.4 (e))

保護者が判定を上書きした回答を `node tools/rejudge/src/main.ts --export-labeled` で書き出すと、ここに JSON が置かれます。
`judge.test.ts` が「保護者のラベルと自動判定が一致するか」を一致率として報告します（運用開始後に追加していく）。

形式: `{ "char": "湯", "boxSize": 300, "strictness": "easy", "label": true, "strokes": [...] }`
