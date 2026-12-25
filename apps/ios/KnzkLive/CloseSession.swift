import HaishinKit

/// 配信をやめることをサーバーへ伝え、接続の後片付けは裏に任せる。
///
/// `close()` は返事を最長 3 秒待つので、そのまま待つと、マイクと画面を切り替えるたびに配信が途切れる。
/// 少しだけ待つのは、同じ送信先への次の接続より先に、やめる合図を届けるため。
func closeWithoutWaiting(_ session: any StreamSession) async {
    Task { try? await session.close() }
    // 呼び出し元が取り消されていても待てるように、別の Task で待つ
    await Task { try? await Task.sleep(for: .milliseconds(200)) }.value
}
