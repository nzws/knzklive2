/** 認証が終わる順番が入れ替わっても、後から来た接続を優先するための記録 */
export class ConnectionOrder {
  private last = 0;
  private accepted = new Map<number, number>();

  /** 接続が来たときに呼ぶ */
  next() {
    return ++this.last;
  }

  /** 認証できたときに呼ぶ。より新しい接続を受け付けていれば false */
  accept(liveId: number, order: number) {
    if ((this.accepted.get(liveId) ?? 0) > order) {
      return false;
    }
    this.accepted.set(liveId, order);
    return true;
  }
}
