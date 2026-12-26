# テンプレート投稿の運用

## 導入順序

1. Pages の各環境に専用の D1 を `DB` としてバインドする。本番とプレビューで DB、OAuth App、Turnstile の鍵を共用しない。管理対象のホストと、旧デプロイを含む同じ DB へのアクセス経路を確認する。
2. バックアップと復元手順を確認し、検証環境から進める。新規 DB は `0001` から `0008_compact_writes.sql` まで順に適用してからデプロイする。既存の `0007` 環境では下記の順序を守る。
3. 外部設定なしで一覧、リンク共有、公開、通報、管理拒否を確認する。その後、必要な外部設定だけを追加して再デプロイし、下記の確認項目を試す。本番作業は別途承認を得てから行う。

### 0007 から 0008 への更新

1. プレビューで先に新しい Functions、MCP、静的アセットを配信する。新コードは旧 DB にも対応する。移行まで期限切れの制限枠と再送キーの物理削除が止まるが、期限判定は継続する。
2. 旧版への書き込み経路を止め、復元ポイントを確認し、`0008_compact_writes.sql` を適用する。古い一覧索引を削除し、投稿制限を期限・バケットの複合主キーに置き換える。有効な制限回数と使用済みトークンを移し、テンプレート本体には触れない。
3. 一覧、取得、投稿、再送、回数制限を確認後、本番でも同じ手順を実施する。旧コードは `rowid` とバケット単独の一意制約に依存するため、移行後にアプリだけ旧版に戻すと投稿に失敗する。切り戻し時は互換版を使う。

**注意:** 旧版は `state` を確認しない。旧版にアクセスできると非公開ファイルを直接取得できる。旧プレビューや別名ホストを含め、同じ DB に旧版を接続したまま運用しない。障害時は投稿・取得経路を止め、状態判定を維持した修正版に切り替える。DB の時点復元では削除した本文や失効したセッションも戻り得るので、公開再開前に再点検し、セッションとログイン待ち状態を失効させる。

## ローカル確認

既存依存と `node:sqlite` が使える Node.js で実行する。以下のテストは実 DB に接続しない。Chrome のテストも全リクエストをローカルで処理する。

```powershell
node --test tests/storage.test.js
$env:STORAGE_BROWSER = "1"
node --test tests/storage-ui.test.js
```

ローカルの Pages で試す場合だけ、既存の Wrangler で `wrangler d1 migrations apply DB --config wrangler.local.jsonc --local` を実行する。既存のビルド済みアセットと、同じローカル DB を使う。テスト専用の保存先を指定する場合は Pages と移行の両方で同じ `--persist-to` を使う。リモート DB を指定しない。[D1 の移行手順](https://developers.cloudflare.com/d1/reference/migrations/)

## 設定

すべて任意。未設定なら匿名の公開・リンク共有・通報を利用できる。ログインも管理もできない。レート制限は常に有効。

| 名前 | 種別 | 用途 |
| --- | --- | --- |
| `APP_ORIGIN` | 変数 | ログインを許す唯一の HTTPS オリジン。例: `https://roads.example`。末尾スラッシュやパスなし |
| `GITHUB_CLIENT_ID` | 変数 | ログイン専用 GitHub OAuth App の Client ID |
| `GITHUB_CLIENT_SECRET` | Secret | 同じアプリの Client secret |
| `GITHUB_ADMIN_IDS` | 変数 | 管理者の GitHub 数値 ID をカンマ区切りで指定。未設定なら管理者なし |
| `TURNSTILE_SITE_KEY` | 変数 | ブラウザに渡すサイトキー |
| `TURNSTILE_SECRET_KEY` | Secret | 同じウィジェットの Siteverify 用キー |
| `RATE_LIMIT_SECRET` | Secret | IP 由来の短期ハッシュに混ぜるランダムな値。本番では十分長い環境別の値を推奨 |

Secret は [Pages の暗号化されたバインディング](https://developers.cloudflare.com/pages/functions/bindings/#secrets) に設定する。リポジトリ、静的ファイル、通常の変数、MCP 引数に入れない。Cookie、認可コード、コールバックのクエリ、CSRF・Turnstile トークン、再送キー、投稿本文をアクセスログや障害報告に残さない。API と MCP は既存ミドルウェアの `private, no-store` を維持し、CDN や Service Worker でも保存しない。認証 API に他オリジンからの読み取りを許可しない。

### GitHub

- `APP_ORIGIN`、Client ID、Secret がそろい、リクエストのオリジンが一致したときだけログイン可能。登録するコールバックは `https://roads.example/api/auth/callback` のホストを対象環境に置き換えたもの。ログイン後は固定の `/junctionTemplates` に戻る。別画面へ移動するため、編集結果は先に手元に残す。
- [GitHub OAuth の Web フロー](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)で、10分間有効な一度限りの state と PKCE S256 を使う。[追加スコープなし](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps)で [GET /user](https://docs.github.com/en/rest/users/users#get-the-authenticated-user) を呼び、数値 ID と表示用ログイン名を使う。以前に広い権限を付与したアプリを流用しない。アクセストークンはブラウザに渡さず DB にも保存しない。
- Cookie は `__Host-` 接頭辞、`Secure; HttpOnly; SameSite=Lax; Path=/`、Domain なし。セッションは最長8時間。D1 にはランダムなセッション値のハッシュを保存する。ログアウトでサーバー側も失効する。GitHub 側の権限取り消しを継続監視しない。緊急失効時は対象の `login_sessions.user_id` のレコードを削除する。管理権限剥奪時は環境設定も更新する。
- 管理者はログイン名や GitHub 側の管理者フラグではなく、毎回 `GITHUB_ADMIN_IDS` と完全一致で判定する。管理設定を止めるだけでは既存セッション行は消えない。再有効化前に必要に応じて失効させる。

### Turnstile

- 両方の鍵が未設定ならスクリプトも検証通信も行わない。片方だけの設定は、投稿・通報を拒否する。管理とログアウトは引き続き可能。ウィジェットの許可ホストを対象サイトに限定する。
- ブラウザは送信のたびに [明示レンダリング](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/) でトークンを取得する。マウントしていない道路作図でも利用可能。[CSP](https://developers.cloudflare.com/turnstile/reference/content-security-policy/) の `script-src` と `frame-src` に `https://challenges.cloudflare.com` を許可する。
- サーバーでは [Siteverify](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/) の成功、リクエストのホスト名との一致、操作ごとの action を確認する。公開は `publish`、リンク共有は `share`、通報は `report`。トークンは最大2048文字、5分、一度限り。同時再利用に備えて D1 でもハッシュを300秒間予約する。検証通信に失敗したら拒否する。
- API は `X-Turnstile-Token`、MCP は同ヘッダーまたは `turnstileToken` で渡す。再送時もトークンは取り直す。**人による検証ができないクライアントは有効化後に投稿できない。** 管理者、API、MCP への例外はない。読み取りには不要。

## API と保存期間

- `GET /api/templates` と `catalog(db, options)` は `{id,name,official}` の配列。公式優先、次に名前、ID 順。公開中のものにだけ条件を AND 適用する。名前 `q` は最大256文字の部分一致。ASCII の大文字小文字は区別せず、`%` と `_` は文字どおり。正規化やあいまい検索はしない。`official=1` または `true` で公式のみ。`limit` は1～100（既定50）、`offset` は0以上（既定0）。`ids` は16文字の ID の配列、REST ではカンマ区切り、最大50件。空配列・`?ids=` なら0件。指定順にはならない。
- 次ページは `X-Next-Cursor`（MCP は `nextCursor`）を同じ検索条件の `cursor` に渡す。`ids` または正の `offset` との併用は不可。カーソルはページ末尾の並び順を表し、閲覧権限や一覧のスナップショットではない。公式区分や名前の変更で順序が変わる場合は先頭から取得し直す。
- `GET /api/templates/<ID>?format=png` は画像だけを返す。元ファイルと同様に有効状態を毎回確認し、非公開・削除済みなら404。HTTP キャッシュや Service Worker には保存しない。
- `POST /api/templates` はリンク限定、`?listed=1` は公開。UTF-8 で1,500,000バイトまで。`Idempotency-Key` にはリクエストごとに新しい UUID を指定し、同じ投稿の再送時だけ使い回す。新規キーの SHA-256 を `template_retries` に24時間保存する。期限内に異なる内容や公開区分で再送すると409。期限後も同じ本文・公開区分なら同じ内容由来 ID。旧 `template_requests` と従来の `templates.request_key` は維持する。
- サイト・REST・MCP の投稿は、同じ Pages の `CF-Connecting-IP` ごとに固定の1分枠で計20回。通報は別枠で5回、ログイン開始は10回。再送や検証失敗も枠を使う。REST は429と `Retry-After`（秒）、MCP はツールエラー。IP ヘッダーがない環境は共通枠。転送ヘッダーを信頼しない。共有回線では同じ枠になり、IP の切替や分境界での集中は防げない。[Cloudflare の IP ヘッダー仕様](https://developers.cloudflare.com/fundamentals/reference/http-headers/#cf-connecting-ip)
- MCP ではリクエストごとに `await guardSubmission(request, env, listed, token)` を `share` の前に呼ぶ。ヘッダーを使う場合は第4引数を省略する。MCP は匿名。ブラウザは `await submissionHeaders(listed)` の返り値を投稿ヘッダーにマージする。
- `GET /api/auth/session` は `oauth`、`siteKey`（無効時 null、設定不備時 false）、`user`（未ログイン時 null）を返す。ログイン開始は同一オリジンの `POST /api/auth/login` と `X-Requested-With: moderation`。ログイン中は投稿、通報、管理、`POST /api/auth/logout` に同一 Origin と `X-CSRF-Token: <user.csrf>` が必要。CSRF トークンは URL に載せない。
- 再送キーの予約と本文の新規保存は [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch) でまとめる。0008 では制限枠・トークンの新規追加時と再送キーの予約時に、トリガーが該当テーブルの期限切れ行を最大32件削除する。カウンターの加算だけでは掃除しない。ログイン待ち状態・セッションは各操作時に最大32件掃除する。期限が来れば掃除前でも無効。無通信時には物理削除されない。いずれも `expires_at` は Unix 秒。

## 通報と対応

1. 表示中の非公式投稿から理由を選び通報する。匿名でも可能。通報は投稿・理由別の件数で、人数ではない。自動で非公開にはしない。ログイン未設定でも通報は蓄積されるので、対応前に管理者を設定する。
2. 管理者は「通報一覧」から内容を確認し、対応不要なら「対応済み」でその投稿への全通報を閉じる。所有者は「自分の投稿」から操作できる。権限はログイン中に初めて作成した投稿にだけ付く。匿名投稿、旧投稿、他人の投稿を再送しても取得できない。公式投稿は管理者でも対象外。
3. 「非公開にする」は本文を残し、一覧・直接 URL・MCP の読み取りをすべて止める。「削除する」は本文・名前・所有者を消し、同一 ID の復活を防ぐ記録を残す。どちらも通報を閉じる。再公開の UI はない。元の URL やファイルを既に取得した人のコピー、別の公開区分・別の本文から作った ID、バックアップの内容までは取り消せない。

管理 API は `GET /api/moderation?id=...` で操作可否、`?view=mine` または管理者の `?view=reports` で一覧（20件ずつ、`offset`）。`POST /api/moderation` は同一 Origin と JSON 本文（上限1024バイト）の `{id,action,reason}`。action は `report`、`hide`、`delete`、`dismiss`。reason は通報時のみ `spam`、`abuse`、`rights`、`other` から選ぶ。

切り替え時は公式の保護、他人の投稿への操作拒否、無効な CSRF・期限切れトークンの拒否、非公開・削除後の直接取得と再送の拒否を確認する。検証には使い捨ての非公式投稿を使い、実ユーザーの投稿では試さない。
