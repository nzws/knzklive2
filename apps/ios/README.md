# knzklive2/ios

> 配信者向け iOS アプリ（開発中）

- 音声とサムネイル画像だけで配信を始める。Web の「ブラウザから配信」に当たる
- 配信中に左下の「画面を共有」を押すと、ほかのアプリの画面と音も配信できる。やめるとマイクだけに戻る
- 配信の状態とミュートボタンは、ロック画面と Dynamic Island にも出る

ログインには、Web の環境変数 `IOS_APP_IDS` に「チーム ID.バンドル ID」を設定しておく必要があります。
開発用のビルドでは、ログイン画面の「サーバーなしで試す」から画面と送信を確かめられます。

## 必要なもの

- Xcode 27 以降
- iOS 27 以降の iPhone 実機（画面の配信はシミュレータでは動きません）

## ビルド

1. `Config/Local.xcconfig` を作り、自分のチーム ID を書く

   ```
   DEVELOPMENT_TEAM = ABCDE12345
   ```

2. `KnzkLive.xcodeproj` を開き、iPhone を選んで実行する

ログイン画面の一番下に、バージョンとビルド番号が出ます。コミットも表示するには、ビルド時に渡します。

```sh
xcodebuild ... CURRENT_PROJECT_VERSION=$(git rev-list --count HEAD) BUILD_COMMIT=$(git rev-parse --short HEAD)
```

検証用に別の ID でビルドするには `APP_BUNDLE_ID` を渡します。拡張の ID も一緒に変わります。
「サーバーなしで試す」は Debug ビルドだけに入ります。

## Lint とテスト

```sh
xcrun swift-format lint --strict --recursive .      # 整形とルールの確認
xcrun swift-format format --in-place --recursive . # 整形
swift test                                         # ユニットテスト
```

ユニットテストは、iOS の画面や機器を使わない部分だけを Mac の上で動かします。対象のファイルは `Package.swift` に書きます。
`apps/ios` を変更してプッシュすると（`production` を除く）、GitHub Actions でも同じ確認と実機向けのビルドが動きます。

## サーバーなしで試す

1. Mac で配信サーバーを立てる

   ```sh
   docker run --rm -p 1935:1935 -p 8080:8080 ossrs/srs:5
   ```

2. iPhone と Mac を同じ Wi-Fi につなぎ、ログイン画面の「サーバーなしで試す」に次のように入力する
   - サーバー: `rtmp://<Mac の IP アドレス>/live`
   - ストリームキー: `test`
3. 配信を始め、Mac で確かめる

   ```sh
   ffplay -fflags nobuffer http://localhost:8080/live/test.flv
   ```

コメントは見本が流れます。裏にいる間の動作は、配信メニューの「接続の記録」で確かめられます。

## 使用ライブラリ

- [HaishinKit](https://github.com/HaishinKit/HaishinKit.swift) (BSD-3-Clause)
