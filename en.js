const labels = {
  __proto__: null,
  "メニュー": "Menu",
  "ホーム": "Home",
  "地図URL変換ツール": "Map URL converter",
  "道路地図URL変換ツール": "Road map URL converter",
  "URL座標変換ツール": "URL to coordinates",
  "折れ線プランナー": "Polyline planner",
  "ペイント量計算ツール": "Paint calculator",
  "ペイント計算ツール": "Paint calculator",
  "完成予定日計算": "Completion date calculator",
  "道路作図": "Road designer",
  "ジャンクションテンプレート": "Junction templates",
  "開く": "Open",
  "結果": "Results",
  "詳細": "Details",
  "計算する": "Calculate",
  "共有URL": "Share URL",
  "共有URLをコピー": "Copy share URL",
  "共有URLをコピーしました。": "Share URL copied.",
  "下の共有URLを選択してコピーしてください。": "Select and copy the share URL below.",
  "入力をクリア": "Clear inputs",
  "この端末の保存内容を削除できませんでした。": "Could not clear saved inputs on this device.",
  "この端末では入力内容を保存できません。": "Cannot save inputs on this device.",
  "共有URLの計算条件を復元できませんでした。": "Could not restore the calculation settings from the share URL.",
  "共有URLから計算条件を復元しました。": "Calculation settings restored from the share URL.",
  "この端末に保存した入力内容を復元しました。": "Saved inputs restored from this device.",
  "© wplace沖ノ鳥島開発 道路公社技術部": "© wplace Okinotorishima Development, Road Corporation Engineering Department",

  "wplace作業支援ツール": "wplace tools",
  "wplaceツール": "wplace tools",
  "へようこそ": "Welcome to ",
  "RC Tools は wplace の道路敷設・地図反映作業を効率化するためのツール集です。":
    "RC Tools helps you build roads and update the map on wplace.",
  "必要なツールを選んでご利用ください。": "Choose a tool below.",
  "wplace道路地図のURLと現地のURLを相互に変換できます。":
    "Convert between road map URLs and location URLs on wplace.",
  "wplace の URL の緯度・経度から世界座標、チャンク座標、タイル座標に変換できます。":
    "Convert latitude and longitude in a wplace URL to world, chunk and tile coordinates.",
  "始点と終点の座標から道路の折れ点を計算し、折れ線の作成が容易にできます。":
    "Find the bend in a road from its start and end coordinates.",
  "2地点のURLから、xy方向の距離と必要なペイント量(px)を計算します。(傾きが1を跨ぐ道路には使用できません)":
    "Calculate x and y distances and paint needed (px) from two URLs. Not for roads whose slope crosses 1.",
  "2つの日付と残りペイント数から、完成予定日・進捗速度・人数換算を推定します。":
    "Estimate the finish date, work rate and equivalent number of painters from two dates and remaining paint counts.",

  "wplace の道路敷設・地図反映作業を効率化するための支援ツール集です。URL変換、折れ線プランナー、ペイント量計算など、作業に便利な機能をまとめて提供します。":
    "Tools for building roads and updating the wplace map, including a URL converter, polyline planner and paint calculator.",
  "wplace の道路地図URLと現地URLを相互変換できるツールです。座標の解析やズーム値の調整にも対応しています。":
    "Convert between wplace road map and location URLs, check coordinates and adjust the zoom level.",
  "wplace の URL から世界座標、チャンク座標(mod4000)、タイル座標(mod1000)へ変換できるツールです。":
    "Convert a wplace URL to world, chunk (mod 4000) and tile (mod 1000) coordinates.",
  "wplace 上の始点と終点のURLから、最適な折れ点と傾きを自動計算できる折れ線プランナーです。道路の折れ位置・チャンク座標・傾斜を算出し、wplaceで開けるリンクも生成します。":
    "Find a road's bend, slopes and chunk coordinates from start and end URLs and open the points on wplace.",
  "wplace の2地点のURLから距離差分を計算し、必要なペイント量(px)を求めるツールです。道路幅や重ね幅を指定して正確な必要ピクセル数を算出できます。":
    "Calculate distance and paint needed (px) from two wplace URLs, road width and overlap.",
  "2つの日付と残りペイント数から、完成予定日・進捗速度・人数換算を推定するツールです。":
    "Estimate the finish date, work rate and equivalent number of painters from two dates and remaining paint counts.",

  "変換モード": "Conversion mode",
  "地図 → 現地": "Road map → Location",
  "地図 → 現地（マス中心）": "Road map → Location (cell center)",
  "現地 → 地図（マス中心）": "Location → Road map (cell center)",
  "ズーム値は0～22で指定してください": "Enter a zoom level from 0 to 22.",
  "タイル境界では、wplace の画素情報と共有位置が異なる場合があります。ここでは共有位置を表示します。": "At tile boundaries, Wplace pixel information may differ from the shared location. The shared location is shown here.",
  "wplaceでマスの中心を選択": "Select the cell center on Wplace",
  "残りペイント数は整数で入力してください。3桁ごとの区切りには「,」「.」または空白が使えます。": "Enter whole numbers for remaining paint. You can separate groups of three digits with a comma, period or space.",
  "1人あたり100px/42分を目安にしています。": "Assumes 100 px per painter every 42 minutes.",
  "両端を除いた区間の見積もりです。現地の塗り済み分は差し引きません。": "Excludes both endpoints. Already painted pixels are not deducted.",
  "現地 → 地図": "Location → Road map",
  "ズーム値": "Zoom level",
  "URL を入力": "Enter a URL",
  "変換する": "Convert",
  "変換結果": "Conversion results",
  "変換結果（地図 → 現地）": "Results (road map → location)",
  "変換結果（現地 → 地図）": "Results (location → road map)",
  "入力座標": "Input coordinates",
  "出力結果": "Output",
  "出力結果（右側）": "Output (right)",
  "出力結果（左側）": "Output (left)",
  "⇒ 現地をwplaceで開く": "⇒ Open location on wplace",
  "⇒ 道路地図をwplaceで開く": "⇒ Open road map on wplace",
  "⇒ 道路地図(右)をwplaceで開く": "⇒ Open road map (right) on wplace",
  "⇒ 道路地図(左)をwplaceで開く": "⇒ Open road map (left) on wplace",
  "wplace URL を各座標形式に変換します。": "Convert a wplace URL to each coordinate format.",
  "確認する": "Show coordinates",
  "世界座標": "World coordinates",
  "チャンク座標 (mod4000)": "Chunk coordinates (mod 4000)",
  "タイル座標 (mod1000)": "Tile coordinates (mod 1000)",

  "始点URL": "Start URL",
  "終点URL": "End URL",
  "折る順序": "Segment order",
  "自動（誤差が小さい方）": "Auto (least error)",
  "始点側の傾きを緩やかにする": "Gentler slope first",
  "始点側の傾きを急にする": "Steeper slope first",
  "始点：[チャンク]（座標）": "Start: [chunk] (coordinates)",
  "折れ点：[チャンク]（座標）": "Bend: [chunk] (coordinates)",
  "終点：[チャンク]（座標）": "End: [chunk] (coordinates)",
  "始点をwplaceで開く": "Open start on wplace",
  "折れ点をwplaceで開く": "Open bend on wplace",
  "終点をwplaceで開く": "Open end on wplace",
  "始点側の傾き": "Starting slope",
  "終点側の傾き": "Ending slope",
  "垂直": "Vertical",

  "地点1 URL": "Point 1 URL",
  "地点2 URL": "Point 2 URL",
  "道路幅(px)": "Road width (px)",
  "重ね幅": "Overlap",
  "※傾きが1を跨ぐ道路には使用できません": "Not for roads whose slope crosses 1.",
  "XY差分（world px）": "X and Y distances (world px)",
  "必要ペイント(px)": "Paint needed (px)",
  "map座標": "Map coordinates",
  "日付1": "Date 1",
  "日付2": "Date 2",
  "残りペイント数1": "Remaining paint 1",
  "残りペイント数2": "Remaining paint 2",
  "完成予定日": "Estimated finish date",
  "1分当たりに進むペイント数": "Paint per minute",
  "人数換算": "Equivalent number of painters",

  "図形": "Shape",
  "円": "Circle",
  "円弧": "Arc",
  "クロソイド": "Clothoid",
  "直線": "Straight line",
  "連続道路": "Multi-segment road",
  "ラウンドアバウト": "Roundabout",
  "クローバー型": "Cloverleaf",
  "トランペット型": "Trumpet",
  "地点URL（通る順に1行1件、2～128件）": "Point URLs (2 to 128, one per line in route order)",
  "折れ点の接続": "Bend type",
  "円弧で丸める": "Round with arcs",
  "クロソイドで丸める": "Round with clothoids",
  "折れ線のまま": "Keep sharp bends",
  "短い区間では半径と緩和区間長を自動で縮めます。": "The radius and transition length shrink automatically on short segments.",
  "並行間隔(px)": "Parallel spacing (px)",
  "0で1本。2本なら道路幅より広い中心線間隔を指定。": "Use 0 for one road. For two, set the centerline spacing greater than the road width.",
  "分岐数": "Number of arms",
  "接続道路長(px)": "Arm length (px)",
  "回転角(度)": "Rotation (degrees)",
  "半径は環道・ループの中心線まで。接続道路は外側に延び、回転は時計回りです。":
    "Radius is measured to the centerline of the ring or loop. Arms extend outward. Rotation is clockwise.",
  "中心地点URL": "Center URL",
  "進入地点URL": "Entry URL",
  "交点URL": "Intersection URL",
  "退出地点URL": "Exit URL",
  "緩和区間長(px)": "Transition length (px)",
  "開始角(度)": "Start angle (degrees)",
  "終了角(度)": "End angle (degrees)",
  "半径(px)": "Radius (px)",
  "縁幅(px)": "Edge width (px)",
  "路面色": "Road color",
  "縁色": "Edge color",
  "作図する": "Draw",
  "作図条件の共有URL": "Road settings URL",
  "作図条件を共有": "Share road settings",
  "作図条件を確認してください": "Check the road settings.",
  "作図設定を再読み込み": "Reload road settings",
  "編集画面を読み込めません。閉じてもう一度開いてください。": "Could not load the editor. Close and reopen it to retry.",
  "入力をリセット": "Reset inputs",
  "作図中…": "Drawing…",
  "作図できませんでした": "Could not draw the road.",
  "作図できませんでした。ページを再読み込みしてください。": "Could not draw the road. Reload the page.",
  "プレビュー": "Preview",
  "テンプレート": "Template",
  ".wplace をダウンロード": "Download .wplace",
  "共有リンクを発行": "Create share link",
  "テンプレート一覧": "Template catalog",
  "名前で検索": "Search by name",
  "表示するテンプレート": "Templates to display",
  "すべて": "All",
  "お気に入り": "Favorites",
  "最近使った項目": "Recently used",
  "公式のみ": "Official only",
  "画像を表示": "Show images",
  "前へ": "Previous",
  "次へ": "Next",
  "お気に入りを保存できません": "Could not save favorites.",
  "公開時に設置地点を原点に移す": "Move to the origin when publishing",
  "一覧に公開するのは選択したファイルです。編集後の内容を公開するには、ダウンロードして選び直してください。": "Publishing uses the selected file. To publish your edits, download the edited file and select it again.",
  "PNG から作成": "Create from PNG",
  "投稿管理を読み込めません": "Could not load submission management.",
  "編集・集計": "Edit and analyze",
  "下書きを復元": "Restore draft",
  "別のタブで下書きが更新されました": "The draft was updated in another tab.",
  "別のタブで下書きが削除されました": "The draft was deleted in another tab.",
  "作図結果のペイント量": "Paint in drawing",
  "下書きを削除": "Delete draft",
  "下書きを削除できません": "Could not delete the draft.",
  "この端末に自動保存しました": "Autosaved on this device.",
  "下書きを保存できません": "Could not save the draft.",
  "下書きが見つかりません": "Draft not found.",
  "共有する .wplace ファイル（1.5 MBまで）": ".wplace file to share (up to 1.5 MB)",
  "アップロードして一覧に公開": "Upload and publish to catalog",
  "公開したテンプレート": "Published template",
  "設置地点（中心の wplace URL）": "Placement (wplace URL of center)",
  "公式": "Official",
  "登録されているテンプレートはありません。": "No templates in the catalog.",

  "テンプレート編集": "Template editor",
  "作図ツール": "Drawing tool",
  "ペン": "Pen",
  "消しゴム": "Eraser",
  "スポイト": "Eyedropper",
  "表示を移動": "Pan",
  "対称作図": "Symmetry",
  "対称なし": "No symmetry",
  "左右対称": "Mirror left and right",
  "上下対称": "Mirror top and bottom",
  "四方向": "Four-way",
  "点対称": "Point symmetry",
  "描画・置換先": "Drawing and replacement color",
  "透明": "Transparent",
  "元に戻す": "Undo",
  "やり直す": "Redo",
  "縮小": "Zoom out",
  "全体": "Fit",
  "拡大": "Zoom in",
  "合成を確定": "Apply merge",
  "編集に戻る": "Back to editing",
  "原本を保存": "Save original",
  "原本のみ保存できます。": "Only the original can be saved.",
  "保存用に不足した ID・名前を補いました。": "Missing ID or name filled in for download.",
  "本家の配置上限を超えています。編集・集計から mod4000 で分割してください。": "This exceeds the Wplace overlay limit. Split it by mod4000 in the editor.",
  "本家では緯度 ±85° を超えた部分が縮みます。設置地点を調整してください。": "Wplace compresses overlays beyond ±85° latitude. Adjust the placement.",
  "未設置です。設置地点を指定すると位置が保存されます。": "Not placed yet. Set a location to save the position.",
  "解放済みの色は取得できないため、全色で試算します。": "Your unlocked colors are unavailable. This estimate uses all colors.",
  "使用色に候補外の色があります。本家では別の色に変換されます。": "Some colors are not in the allowed palette. Wplace will replace them.",
  "使用色をテンプレートの候補に追加": "Add used colors to the template palette",
  "本家の表示を確認": "Preview in Wplace colors",
  "表示どおりに変換": "Apply preview",
  "配置サイズで編集": "Edit at map size",
  "原寸で編集中です。配置サイズに変換すると元の PNG が置き換わります。": "Editing at original size. Converting to map size replaces the embedded PNG.",
  "本家と同じ方向で線を補間": "Match Wplace line drawing",
  "Studio の透明度判定で合成（α128 以上）": "Use Studio opacity threshold (alpha ≥ 128)",
  "原寸で配置": "Use original size",
  "分割する画像": "Image to split",
  "配置サイズ（元の色）": "Map size, original colors",
  "配置サイズ（本家の色に変換後）": "Map size, Wplace colors",
  "原寸（元の色）": "Original size and colors",
  "ディザリングによる色の変化を避けるには、全体を本家の色に変換してから分割してください。": "To preserve dithering across boundaries, convert the full image to Wplace colors before splitting.",
  "編集キャンバス": "Editing canvas",
  "左上 (0, 0)": "Top left (0, 0)",
  "左90°": "90° left",
  "右90°": "90° right",
  "左右反転": "Flip horizontally",
  "上下反転": "Flip vertically",
  "使用色・色置換": "Colors and replacement",
  "透明を除き、半透明も 1 px として集計します。色を押すと置換元に指定できます。16 bit PNG は編集時に各成分を 8 bit に変換します。":
    "Partly transparent pixels count as 1 px. Fully transparent pixels are excluded. Select a color to replace. Editing a 16-bit PNG converts each channel to 8 bits.",
  "置換元なし": "No source color",
  "描画色に置換": "Replace with drawing color",
  "合成・接続点の整列": "Merge and align anchors",
  "追加する .wplace": ".wplace file to add",
  "または公開テンプレートの URL / ID": "Or public template URL / ID",
  "共有 URL または 16 文字の ID": "Share URL or 16-character ID",
  "取得": "Load",
  "合成位置": "Merge position",
  "bounds で配置": "Use bounds",
  "左上から相対配置": "Offset from top left",
  "接続点を重ねる": "Align anchors",
  "重なり順": "Layer order",
  "追加画像を優先": "Added image on top",
  "元画像を優先": "Original on top",
  "右へ X": "Right X",
  "下へ Y": "Down Y",
  "各画像の左上が (0, 0) です。座標を入力するか、画像を押して選びます。":
    "The top left of each image is (0, 0). Enter coordinates or select a point on the image.",
  "元 X": "Original X",
  "元 Y": "Original Y",
  "元画像から選ぶ": "Pick from original",
  "追加 X": "Added X",
  "追加 Y": "Added Y",
  "追加画像のプレビューと接続点選択": "Preview added image and select anchor",
  "移動": "Pan",
  "追加画像を縮小": "Zoom out on added image",
  "追加画像を拡大": "Zoom in on added image",
  "合成プレビュー": "Preview merge",
  "追加画像を外す": "Remove added image",
  "bounds で配置すると両方の画像を地図上のサイズに合わせます。その他の合成は原寸です。透明は透過し、半透明は混色しません。確定後に次の画像を追加できます。":
    "Placement by bounds uses both images at map size. Other merge modes use original sizes. Transparent pixels show through. Partly transparent colors are not blended. Apply the merge before adding another image.",
  "差分・線の途切れ・幅の検査": "Changes, gaps and width",
  "読込時との差分": "Compare with original",
  "途切れを検査": "Check for gaps",
  "検査を置換元の色に限定": "Check only the source color",
  "幅・段差を検査": "Check edges",
  "幅・段差の検査は、縦・横の直線の縁にある 1 px の凹凸が対象です。": "The edge check looks for 1 px bumps or notches on straight horizontal or vertical edges.",
  "縦・横・斜めの 1 px の抜けを探します。破線なども候補になるため、画像上で確認してください。":
    "Find 1 px gaps in horizontal, vertical and diagonal lines. Check the image, as dashed lines can also be flagged.",
  "次の候補へ": "Next possible gap",
  "PNG 保存・境界で分割": "Save PNG or split at boundaries",
  "PNG を保存": "Save PNG",
  "分割単位": "Split size",
  "分割する": "Split",
  "完全透明の区画を除外": "Skip fully transparent sections",
  "すべて透明です": "All sections are transparent.",
  "世界座標の境界ごとに .wplace を作成します。最大 64 個、合計 12 MB までです。":
    "Create a .wplace file for each world grid cell, up to 64 files and 12 MB in total.",
  "上限 4,194,304 画素・.wplace 1.5 MB。履歴は最大 32 操作（40 MiB）です。":
    "Limits: 4,194,304 pixels and 1.5 MB per .wplace file. History holds up to 32 actions (40 MiB).",
  "編集を反映中…": "Applying changes…",
  "変更はありません": "No changes.",
  "元画像の接続点を押してください": "Select an anchor on the original image.",
  "追加画像を読込中…": "Loading added image…",
  "合成プレビュー（未確定）": "Merge preview (not applied)",
  "差分を計算中…": "Comparing images…",
  "検査中…": "Checking…",
  "置換元の色を選んでください": "Select a source color.",
  "分割中…": "Splitting…",
  "一括 ZIP を作成": "Create ZIP archive",
  "ZIP を作成中…": "Creating ZIP…",
  "ZIP を保存": "Save ZIP",
  "編集画像を読込中…": "Loading image for editing…",
  ".wplace の形式を確認してください": "Check the .wplace file format.",

  "送信確認": "Verify submission",
  "キャンセル": "Cancel",
  "送信をキャンセルしました": "Submission canceled.",
  "スパム": "Spam",
  "不適切な内容": "Inappropriate content",
  "権利侵害": "Rights infringement",
  "その他": "Other",
  "対応済み": "Mark as resolved",
  "この投稿への通報をすべて閉じますか？": "Close all reports about this submission?",
  "非公開にする": "Make private",
  "共有リンクからも閲覧できなくなります。非公開にしますか？":
    "This will also disable access via the share link. Make private?",
  "削除する": "Delete",
  "本文を削除します。元に戻せません。よろしいですか？": "Delete the content? This cannot be undone.",
  "該当する投稿はありません": "No matching submissions.",
  "非公開": "Private",
  "公開": "Public",
  "リンク限定": "Link only",
  "設置地点を原点に移動": "Moved to the origin",
  "設置地点を維持": "Original placement",
  "自分の投稿": "My submissions",
  "通報一覧": "Reports",
  "ログアウト": "Sign out",
  "GitHubでログイン": "Sign in with GitHub",
  "ログイン後に新規作成した投稿を管理できます。": "You can manage submissions created after signing in.",
  "通報理由": "Reason for reporting",
  "この投稿を通報": "Report submission",
  "この投稿を通報しますか？": "Report this submission?",
  "通報を受け付けました": "Report received.",

  "変換エラー": "Conversion error",
  "URL解析エラー": "URL parsing error",
  "URLの解析または計算でエラー": "URL parsing or calculation error",
  "計算エラー": "Calculation error",
  "URL形式が不正です": "Invalid URL.",
  "URLに lat / lng が見つかりません": "The URL must include lat and lng.",
  "入力URLは道路地図範囲外です。": "The URL is outside the road map.",
  "入力座標は道路地図に対応しません。": "These coordinates have no match on the road map.",
  "2地点が日付変更線(±180°)を跨いでいる可能性があります。\nOK: 日付変更線を跨ぐ（短い方）\nキャンセル: 跨がない（長い方）":
    "The route may cross the International Date Line (±180°).\nOK: Cross it (shorter route)\nCancel: Do not cross it (longer route)",
  "日付変更線を跨ぐか指定してください": "Specify whether to cross the International Date Line.",
  "「計算する」を押して日付変更線の経路を選び直してください":
    "Click Calculate to choose the route across the International Date Line again.",
  "完成予定日が計算可能な範囲を超えています": "The estimated finish date is outside the supported range.",
  "日付が未入力、または形式が不正です": "The date is missing or invalid.",
  "存在しない日付です": "This date does not exist.",
  "存在しない時刻です": "This local time does not exist.",
  "残りペイント数1が不正です": "Invalid remaining paint count for date 1.",
  "残りペイント数2が不正です": "Invalid remaining paint count for date 2.",
  "2つの日付が同一です（差が0分）": "The dates are identical (0 minutes apart).",
  "残りが増えています（後の観測の残りが多い）。入力を確認してください":
    "The remaining paint count increased at the later reading. Check your entries.",
  "進捗が0です（残りが変わっていません）": "No progress: the remaining paint count has not changed.",

  "作図区間を短くしてください": "Shorten the road segment.",
  "緩和区間長を短くするか、交点の位置を調整してください": "Shorten the transition or move the intersection.",
  "曲線を短くしてください": "Shorten the curve.",
  "半径か緩和区間長を小さくしてください": "Reduce the radius or transition length.",
  "図形を指定してください": "Select a shape.",
  "半径を小さくしてください": "Reduce the radius.",
  "道幅・重ね幅は整数で指定してください": "Enter whole numbers for road width and overlap.",
  "道路色を選択してください": "Select a road color.",
  "道路幅に対して半径が小さすぎます": "The radius is too small for this road width.",
  "分岐数は整数で指定してください": "Enter a whole number of arms.",
  "範囲を小さくするか、世界の端から離してください": "Reduce the area or move away from the edge of the world.",
  "地点URLを2～128件指定してください": "Enter 2 to 128 point URLs.",
  "折れ点の形を選択してください": "Select a bend shape.",
  "折り返す地点を調整してください": "Adjust the point where the road doubles back.",
  "並行道路の間隔を小さくしてください": "Reduce the spacing between parallel roads.",
  "並行間隔は0か道路幅より大きい整数で指定してください": "Enter 0 or a whole number greater than the road width for parallel spacing.",
  "並行間隔と半径を確認してください": "Check the parallel spacing and radius.",
  "ジャンクションに並行間隔は指定できません": "Parallel spacing is not available for junctions.",
  "並行道路の間隔を小さくするか、折れ点を離してください": "Reduce the spacing between parallel roads or move the bends farther apart.",
  "緯度・経度を含む wplace URL を入力してください": "Enter a wplace URL with latitude and longitude.",
  "テンプレートが地図の範囲を超えます": "The template extends beyond the map.",
  "アップロード上限は1.5 MBです": "The upload limit is 1.5 MB.",
  ".wplace 形式を確認してください": "Check the .wplace file format.",
  "PNG画像を確認してください": "Check the PNG image.",
  "テンプレートの保存先に接続できません": "Could not connect to template storage.",
  "テンプレートが見つかりません": "Template not found.",
  "一覧を取得できません": "Could not load the catalog.",
  "再送キーを指定してください": "Provide an idempotency key.",
  "名前は256文字以内で指定してください": "Use no more than 256 characters for the name.",
  "共有IDまたは再送キーの内容が異なります": "The share ID or idempotency key refers to different content.",
  "ファイルを指定してください": "Select a file.",
  "編集範囲は 4,194,304 画素までです。合成位置や画像サイズを確認してください。":
    "The editing area is limited to 4,194,304 pixels. Check the placement and image size.",
  "画像が地図の範囲を超えます。設置位置を調整してください。": "The image extends beyond the map. Adjust its position.",
  "変換を選択してください": "Select a transformation.",
  "整数で指定してください。接続点は各画像の範囲内に置いてください。": "Use whole numbers and keep each anchor inside its image.",
  "分割単位を確認してください": "Check the split size.",
  "共有 URL または 16 文字のテンプレート ID を入力してください": "Enter a share URL or a 16-character template ID.",
  "テンプレートを取得できません。ID を確認してください。": "Could not load the template. Check its ID.",
  "テンプレートが 1.5 MB を超えます": "The template exceeds 1.5 MB.",
  ".wplace の上限は 1.5 MB です": "The .wplace file limit is 1.5 MB.",
  "一度の分割は 64 ファイルまでです。分割単位を大きくしてください。":
    "You can split into up to 64 files at a time. Increase the split size.",
  "分割ファイルの合計が 12 MB を超えます": "The split files exceed 12 MB in total.",
  "編集後の .wplace が 1.5 MB を超えます": "The edited .wplace file exceeds 1.5 MB.",
  "PNG のフィルターが不正です": "Invalid PNG filter.",
  "PNG の展開に失敗しました": "Could not decompress the PNG.",
  "PNG のデータが破損しています": "The PNG is corrupt.",
  "アニメーション PNG は編集できません": "Animated PNGs cannot be edited.",
  "PNG の透過色が不正です": "Invalid PNG transparency color.",
  "PNG の色番号が不正です": "Invalid PNG color index.",
  "PNG を含む .wplace の上限は 1.5 MB です": "The .wplace file including the PNG cannot exceed 1.5 MB.",
  "PNG ファイルを選択してください": "Select a PNG file.",
  "HQ などの専用キャンバスには対応していません。世界地図用の .wplace を選択してください": "HQ and other special canvases are not supported. Choose a world map .wplace file.",
  "このツールは PNG 画像を含む .wplace のみに対応しています": "Only .wplace files with a PNG image are supported.",
  "不透明度（opacity）は 0～1 の範囲で指定してください": "Set opacity to a value from 0 to 1.",
  "処理に失敗しました。時間をおいて再試行してください": "The request failed. Try again later.",
  "送信元を確認できません": "Could not verify the request origin.",
  "ページの指定を確認してください": "Check the page number.",
  "検索条件を確認してください": "Check the search criteria.",
  "テンプレートIDは50件以内で指定してください": "Specify up to 50 template IDs.",
  "共有IDまたは再送キーを使用できません": "The share ID or idempotency key cannot be used.",
  "送信回数を確認できません": "Could not check the submission count.",
  "送信確認の設定が不完全です": "Submission verification is not fully configured.",
  "送信確認に失敗しました。もう一度お試しください": "Submission verification failed. Try again.",
  "送信確認サービスに接続できません": "Could not connect to the verification service.",
  "送信確認を記録できません": "Could not record submission verification.",
  "ログインが必要です。ページを再読み込みしてください": "Sign-in required. Reload the page.",
  "セッションを確認できません。ページを再読み込みしてください": "Could not verify your session. Reload the page.",
  "ログインを開始できません": "Could not start sign-in.",
  "ログインできませんでした。最初からやり直してください": "Could not sign in. Start over.",
  "GitHubと通信できません。時間をおいて再試行してください": "Could not reach GitHub. Try again later.",
  "操作できるテンプレートが見つかりません": "No template available for this action.",
  "ログインが必要です": "Sign-in required.",
  "この一覧は表示できません": "You cannot view this list.",
  "通報内容を確認してください": "Check your report.",
  "この操作はできません": "This action is not available.",
  "送信内容を指定してください": "Provide content to submit.",
  "UTF-8 の送信内容を確認してください": "Check that the submitted content is UTF-8.",
  "JSON 形式で送信してください": "Submit in JSON format.",
  "送信内容が長すぎます": "The submission is too long.",
  "JSON 形式を確認してください": "Check the JSON format.",
  "ログインは無効です": "Sign-in is disabled.",
};

for (const [label, field] of Object.entries({
  "経度": "longitude", "緯度": "latitude", "緩和区間長": "transition length",
  "開始角": "start angle", "終了角": "end angle", "半径": "radius",
  "道路幅": "road width", "縁幅": "edge width",
  "接続道路長": "arm length", "回転角": "rotation", "分岐数": "number of arms",
  "並行間隔": "parallel spacing",
})) labels[label + "の範囲を確認してください"] = "Check the " + field + " range.";

// Only replace known line headings: #debug also includes the original URL.
const headings = {
  __proto__: null,
  "＜入力URL＞": "Input URL",
  "＜始点＞": "Start",
  "＜折れ点＞": "Bend",
  "＜終点＞": "End",
  "＜地点1＞": "Point 1",
  "＜地点2＞": "Point 2",
  "世界座標": "World coordinates",
  "チャンク座標": "Chunk coordinates",
  "タイル座標": "Tile coordinates",
  "チャンク": "Chunk",
  "タイル": "Tile",
  "map座標": "Map coordinates",
  "地点1 map座標": "Point 1 map coordinates",
  "地点2 map座標": "Point 2 map coordinates",
  "道路幅": "Road width",
  "重ね幅": "Overlap",
  "傾きaで進むx方向の距離": "X distance at slope a",
  "傾きbで進むx方向の距離": "X distance at slope b",
  "2日付間の分数": "Minutes between readings",
  "ペイント差": "Paint used",
  "毎分ペイント数": "Paint per minute",
  "一人が一分当たりに塗れる量": "Paint per person per minute",
  "人数": "Painters",
  "完成日": "Finish date",
};

function resultLine(line) {
  if (headings[line]) return headings[line];
  if (line.startsWith("日付"))
    return line.replace(/^日付([12])=(.*?)  残ペイント([12])=/, "Date $1=$2  Remaining paint $3=");
  if (line.startsWith("終点誤差"))
    return line.replace(/^終点誤差（x方向：(.*?) , y方向：(.*?)）$/, "Endpoint error (x: $1, y: $2)");
  return line.replace(/^([^:=：]+?)( *=|:|：)/, (match, label, sep) =>
    headings[label] ? headings[label] + (sep === "：" ? ": " : sep) : match);
}

function editorText(text) {
  return text
    .replace(/^([\d.]+) 倍$/, "$1×")
    .replace(/^([\d,]+) 色・合計 ([\d,]+) px$/, (_, n, px) =>
      n + (n === "1" ? " color, " : " colors, ") + px + " px total")
    .replace(/^置換元: /, "Source: ")
    .replace(/^(Source: )?パレット外 /, "$1Off-palette ")
    .replace(/(^| \/ )半透明 ([\d,]+) px/, "$1Partly transparent $2 px")
    .replace(/（自動変換なし）$/, " (no automatic conversion)")
    .replace(/^相対位置 (.+) \/ 合成後 (.+)$/, "Offset $1 / Merged size $2")
    .replace(/^追加（青緑）([\d,]+) \/ 削除（赤）([\d,]+) \/ 色変更（橙）([\d,]+) px$/,
      "Added (teal) $1 / Removed (red) $2 / Recolored (orange) $3 px")
    .replace(/^途切れ候補（赤）([\d,]+) px$/, "Possible gaps (red): $1 px")
    .replace(/^途切れ候補 \((\d+), (\d+)\)$/, "Possible gap ($1, $2)")
    .replace(/^幅・段差の候補（赤）([\d,]+) px$/, "Possible edge issues (red): $1 px")
    .replace(/^幅・段差の候補 \((\d+), (\d+)\)$/, "Possible edge issue ($1, $2)")
    .replace(/^分割中… (\d+) \/ (\d+)$/, "Splitting… $1 / $2");
}

function translate(text, element) {
  if (labels[text]) return labels[text];
  if (text.startsWith("本家の表示サイズ: ")) return text.replace("本家の表示サイズ: ", "Wplace size: ");
  if (text.startsWith("本家の表示: ")) return text.replace("本家の表示: ", "Wplace: ").replace("途切れ候補 ", "Possible gaps: ");
  if (text.startsWith("wplace ") && labels[text.slice(7)])
    return "wplace " + labels[text.slice(7)];
  if (text.endsWith("を開く") && labels[text.slice(0, -3)])
    return "Open " + labels[text.slice(0, -3)];
  if (element.closest(".wp-editor")) return editorText(text);
  if (element.closest("#moderation")) {
    const reason = /^(スパム|不適切な内容|権利侵害|その他)( × \d+)$/.exec(text);
    if (reason) return labels[reason[1]] + reason[2];
  }
  if (element.matches('[role="status"]'))
    text = text.replace(/^送信回数の上限です。(\d+)秒後に再試行してください$/, "Submission limit reached. Try again in $1 seconds.");
  switch (element.id) {
    case "form-error":
      return text.replace(
        /^(変換エラー|URL解析エラー|URLの解析または計算でエラー|計算エラー): (.*)$/s,
        (_, type, message) => labels[type] + ": " + (labels[message] ?? message),
      );
    case "debug":
    case "mapBoth":
      return text.split("\n").map(resultLine).join("\n");
    case "outPeople":
      return text.replace(/^([\d.]+) 人$/, (_, count) => count + (+count === 1 ? " painter" : " painters"));
    case "message":
      return text
        .replace(/^(\d+)番目の地点: (.*)$/, (_, n, reason) => "Point " + n + ": " + (labels[reason] ?? reason))
        .replace(/^設置地点（中心）: \((\d+), (\d+)\)$/, "Placement (center): ($1, $2)")
        .replace(/^(\d+)番目と(\d+)番目の地点が同じ画素です$/, "Points $1 and $2 are on the same pixel.");
  }
  return text;
}

const attributes = ["aria-label", "title", "placeholder", "alt", "content"];

function visitAttribute(element, name, handle) {
  if (name === "content" && !element.matches('meta[name="description"]')) return;
  const attr = element.getAttributeNode(name);
  if (attr) handle(attr, element);
}

function visit(node, handle) {
  if (node.nodeType === Node.TEXT_NODE) {
    handle(node, node.parentElement);
  } else if (node.nodeType === Node.ELEMENT_NODE) {
    for (const name of attributes) visitAttribute(node, name, handle);
    for (const child of node.childNodes) visit(child, handle);
  }
}

// form-tools copies the current (possibly already translated) label into this error.
function validationError(element, originals) {
  const field = element.closest("form")?.querySelector('[aria-errormessage="form-error"]');
  if (!field?.validationMessage) return;
  const label = field.labels[0].firstChild;
  const name = originals.get(label)?.value ?? label.data;
  const v = field.validity;
  let message = field.validationMessage;
  if (v.valueMissing) message = "Fill in this field.";
  else if (v.typeMismatch) message = "Enter a valid URL.";
  else if (v.rangeUnderflow) message = "Enter a value of at least " + field.min + ".";
  else if (v.rangeOverflow) message = "Enter a value of at most " + field.max + ".";
  else if (v.stepMismatch || v.badInput) message = "Enter a valid value.";
  return {
    value: name + ": " + field.validationMessage,
    english: (labels[name] ?? name) + ": " + message,
  };
}

export function enableEnglish() {
  // Text and Attr nodes retain their exact whitespace, including after a re-render.
  const originals = new WeakMap();
  function apply(node, element) {
    const value = node.nodeValue;
    if (originals.get(node)?.english === value) return;
    originals.delete(node);
    if (element?.id === "form-error" && node.nodeType === Node.TEXT_NODE) {
      const error = validationError(element, originals);
      if (error) {
        originals.set(node, error);
        if (value !== error.english) node.nodeValue = error.english;
        return;
      }
    }
    const text = value.trim();
    if (!text || !element || !/[ぁ-ヿ一-龯]/.test(text)) return;
    // A textarea's text and an option without a value are form data.
    if (node.nodeType === Node.TEXT_NODE && element.matches("textarea,option:not([value])")) return;
    if (element.closest('script,style,code,[contenteditable],[translate="no"],#shared,#langBtn,[data-id="layerName"]')) return;
    // Catalog link text is a template name, even when it matches a UI label.
    if (element.closest("#catalog a") && !element.matches(".official-badge")) return;
    const translated = translate(text, element);
    if (translated === text) return;
    const english = value.replace(text, () => translated);
    originals.set(node, { value, english });
    node.nodeValue = english;
  }

  const root = document.documentElement;
  // Keep the styled brand span, but change the word order in English.
  const brand = document.querySelector(".welcome h2 span");
  const welcome = brand?.nextSibling;
  if (welcome?.nodeValue?.trim() === "へようこそ") brand.before(welcome);
  visit(root, apply);
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (!record.target.isConnected) continue;
      if (record.type === "childList") {
        for (const child of record.addedNodes) {
          if (child.isConnected) visit(child, apply);
        }
      } else if (record.type === "attributes") {
        visitAttribute(record.target, record.attributeName, apply);
      } else {
        visit(record.target, apply);
      }
    }
  });
  observer.observe(root, {
    subtree: true, childList: true, characterData: true, attributeFilter: attributes,
  });

  // Native prompts are not observed. Moderation includes the template ID on line one.
  const { confirm } = window;
  function ask(text) {
    if (typeof text !== "string") return confirm.call(window, text);
    const prompt = text.replace(/^([\w-]{16}\n)(.+)$/, (_, id, question) =>
      id + (labels[question] ?? question));
    return confirm.call(window, labels[prompt] ?? prompt);
  }
  if (document.querySelector("#paint-form,#moderation")) window.confirm = ask;
  return () => {
    observer.disconnect();
    if (window.confirm === ask) window.confirm = confirm;
    visit(root, node => {
      const original = originals.get(node);
      if (original && original.english === node.nodeValue) node.nodeValue = original.value;
    });
    if (welcome && brand.previousSibling === welcome) brand.after(welcome);
  };
}
