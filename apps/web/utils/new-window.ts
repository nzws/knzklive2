export class NewWindow {
  currentWindow: Window | null = null;

  constructor(id: string, width = 800, height = 600) {
    const left = (screen.width - width) / 2;
    const top = (screen.height - height) / 2;

    // 外部のページからこのページを操作できないように、空のウィンドウを開いて切り離してから移動する
    this.currentWindow = window.open(
      'about:blank',
      id,
      [`width=${width}`, `height=${height}`, `left=${left}`, `top=${top}`].join(
        ','
      )
    );
    if (!this.currentWindow) {
      throw new Error('Failed to open window');
    }
    this.currentWindow.opener = null;
  }

  navigate(url: string): void {
    if (this.currentWindow) {
      this.currentWindow.location.href = url;
    }
  }

  close(): void {
    if (this.currentWindow) {
      this.currentWindow.close();
    }
  }

  async waitForClose(): Promise<void> {
    return new Promise(resolve => {
      const interval = setInterval(() => {
        if (!this.currentWindow || this.currentWindow.closed) {
          clearInterval(interval);
          resolve();
        }
      }, 500);
    });
  }
}
