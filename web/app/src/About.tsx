import { Link } from 'react-router';
import { ParentBack } from './parent/ParentShell';

/** このアプリについて: credits and licenses (3.1 requires the KanjiVG credit). */
export function About() {
  return (
    <div className="p-shell">
      <header className="p-header">
        <ParentBack />
        <Link to="/parent" className="p-brand">
          かんじダンジョン <small>保護者</small>
        </Link>
      </header>
      <main className="p-main">
        <section className="p-card">
          <h1>このアプリについて</h1>
          <p>かんじダンジョンは、家庭内で使う、漢字の書き取りとピアノの楽譜の練習アプリです。外部へのデータ送信・広告・課金はありません。</p>
          <h2>使わせていただいているデータ・素材</h2>
          <ul className="p-credits">
            <li>
              <strong>KanjiVG</strong>（筆順・字形データ） © Ulrich Apel — <a href="https://kanjivg.tagaini.net/">kanjivg.tagaini.net</a>{' '}
              — <a href="https://creativecommons.org/licenses/by-sa/3.0/">CC BY-SA 3.0</a>。アプリ内のお手本と筆順アニメはこのデータを変換して使っています。
            </li>
            <li>
              <strong>KANJIDIC2</strong>（読み・学年） © Electronic Dictionary Research and Development Group — <a href="https://www.edrdg.org/edrdg/licence.html">CC BY-SA 4.0</a>
            </li>
            <li>
              <strong>BIZ UDPゴシック</strong>（フォント） © The BIZ UDGothic Project Authors — SIL Open Font License 1.1
            </li>
            <li>
              <strong>Bravura</strong>（音楽記号の形） © Steinberg Media Technologies GmbH — SIL Open Font License 1.1
            </li>
            <li>
              <strong>go-fsrs</strong>（復習スケジューラ FSRS） — MIT License
            </li>
            <li>React, React Router, TanStack Query, Vite（MIT）、modernc.org/sqlite（BSD-3-Clause）、goose（MIT）ほか。一覧はリポジトリの THIRD_PARTY.md を参照してください。</li>
          </ul>
          <p>モンスターの名前と絵はこのアプリのオリジナルです。効果音は Web Audio で合成しています。</p>
        </section>
      </main>
    </div>
  );
}
