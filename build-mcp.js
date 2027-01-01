import { writeFile } from "node:fs/promises";
import { onRequest } from "./functions/mcp.js";

const escape = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
export async function buildGuide(css) {
  // Run the live transport locally without a network request or a database.
  const request = new Request("https://localhost/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  const response = await onRequest({ request, env: {} });
  const body = await response.text();
  const { tools } = JSON.parse(body.match(/^data: (.*)$/m)?.[1] ?? body).result;
  await writeFile("dist/mcp-tools.json", JSON.stringify({ tools }));
  const rows = tools.map(t => `<details class="details"><summary><code>${escape(t.name)}</code> · ${escape(t.description)}</summary>
    <pre>${escape(JSON.stringify(t.inputSchema, null, 2))}</pre></details>`).join("");
  await writeFile("dist/mcp-guide.html", `<!doctype html>
    <html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>wplace MCP</title><link rel="stylesheet" href="./${css}">
    <main class="app-main"><div class="container">
      <section class="card"><a href="./">ホーム</a><h2>wplace MCP</h2>
      <p>接続先：このサイトの <a href="./mcp">/mcp</a>（Streamable HTTP）</p>
      <p>クライアントで tools/list を取得し、tools/call にツール名と引数を渡してください。</p>
      <pre>{"name":"generate_road","arguments":{"kind":"circle","radius":50,"center":"https://wplace.live/?lat=0&amp;lng=0"}}</pre>
      <p>直線には start と end、連続道路には points と corner、ジャンクションには center と radius を指定します。角度は真北から時計回りです。</p>
      <p>convert_map_url の zoom は 0～22 の小数に対応します。cellCenter を true にするとマス中心基準です。省略時はマス内の位置を保持します。</p>
      <p>overlay は本家での配置範囲です。tooLarge または sourceTooLarge の場合は編集画面で分割し、clipped の場合は緯度 ±85° に収まるように移動してください。get_template の download から .wplace を保存できます。</p>
      <p>calculate_paint の requiredPx は両端を除いた区間の見積もりです。generate_road の paintedPx は縁や端部を含む作図画像の非透明画素数で、現地で塗り終えた分は差し引きません。</p>
      <p>作図リンクは地点 URL ではなくマスの座標を含みます。リンクを渡した相手は位置を確認できます。</p>
      <p>list_templates の次ページは nextCursor の値を cursor に渡し、検索条件を維持して offset を省きます。nextCursor が null なら最終ページです。</p>
      <p>upload_template は一覧に公開、share_template はリンク限定です。source は .wplace の全文（1.5 MBまで）。requestKey は投稿ごとに UUID を作り、再送時のみ同じ値を使います。公開時に hideLocation を指定すると緯度・経度 0 付近に移します。</p>
      <p lang="en">Use Streamable HTTP at /mcp. List tools with tools/list. upload_template publishes to the catalog; share_template creates an unlisted link.</p>
      <a href="./mcp-tools.json">JSON</a></section>
      <section class="card">${rows}</section>
    </div></main></html>`);
}
