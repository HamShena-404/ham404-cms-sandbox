# ham404-cms-sandbox
Ham_404 CMS deployment test with synthetic data

GitHub Pages と Cloudflare Workers の隔離された CMS 検証用です。登録データと画像はすべて架空です。

- GitHub Pages のソースは `main` の `/ (root)`。
- 検証用の Pages URL は `https://hamshena-404.github.io/ham404-cms-sandbox/`。
- Worker と CMS の検証コードは `feature/preview-environment` にあります。

## 検証 Worker の構成

- 操作画面 Worker `ham404-cms-sandbox-control`
  - ビルド `node preview-environment/cloudflare/build.mjs control`
  - デプロイ `npx wrangler@4 deploy --config preview-environment/cloudflare/control.toml`
- 制作サイト Worker `ham404-cms-sandbox-site`
  - ビルド `node preview-environment/cloudflare/build.mjs site`
  - デプロイ `npx wrangler@4 deploy --config preview-environment/cloudflare/site.toml`
- CMS Worker `ham404-cms-sandbox`
  - ビルド `node cms/build.mjs`
  - デプロイ `npx wrangler@4 deploy --config cms/wrangler.toml`

各 Worker のビルド対象はこのリポジトリの `feature/preview-environment` だけです。操作画面と制作サイトには、両者の固定 HTTPS オリジンをそれぞれ `HAM404_CONTROL_ORIGIN` と `HAM404_SITE_ORIGIN` に設定します。CMS の D1 ID は検証用のものに差し替え、R2 には非公開の検証バケットを指定します。実際の認証情報は Cloudflare 側の Secrets で管理します。

CMS の Pages 反映試験は、検証専用 GitHub App をこのリポジトリだけにインストールし、検証環境で `ENABLE_SANDBOX=true` を設定したときに有効になります。初期値は `false` です。
