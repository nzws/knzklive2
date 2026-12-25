# knzklive2/ios

> 配信者向け iOS アプリ（検証版）

今は「他のアプリに切り替えても画面配信が続くか」を確かめるための最小限のアプリです。
ログイン、配信の作成、コメント表示はまだありません。

## 必要なもの

- Xcode 27 以降
- iOS 27 以降の iPhone 実機（画面の取り込みはシミュレータでは動きません）

## ビルド

1. `Config/Local.xcconfig` を作り、自分のチーム ID を書く

   ```
   DEVELOPMENT_TEAM = ABCDE12345
   ```

2. `KnzkLive.xcodeproj` を開き、iPhone を選んで実行する

## 裏で配信が続くかの確認

1. Mac で配信サーバーを立てる

   ```sh
   docker run --rm -p 1935:1935 -p 8080:8080 ossrs/srs:5
   ```

2. iPhone と Mac を同じ Wi-Fi につなぎ、アプリで次のように入力する
   - サーバー: `rtmp://<Mac の IP アドレス>/live`
   - ストリームキー: `test`
3. 「画面を選んで配信を始める」から画面全体とマイクを選ぶ
4. Mac で映像を見る

   ```sh
   ffplay -fflags nobuffer http://localhost:8080/live/test.flv
   ```

5. 他のアプリに切り替え、1 時間ほど普段どおりに使う
6. アプリに戻って「記録」を見る

記録に「アプリが止まっていました」や「取り込みが止まりました」がなく、裏にいる間も 1 分ごとの行が続いていれば成功です。
画面に動きがない間は、取り込みのフレーム数が少なくても問題ありません。
記録は「記録を共有」から書き出せます。

## 使用ライブラリ

- [HaishinKit](https://github.com/HaishinKit/HaishinKit.swift) (BSD-3-Clause)
