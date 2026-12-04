/**
 * 無料枠のアイドルスリープ対策。画面が見えている間だけ 5 分おきに叩く。
 */
export function startKeepalive(): void {
  let timer: number | null = null;

  const ping = (): void => {
    if (document.visibilityState !== "visible") return;
    void fetch("/api/keepalive", { cache: "no-store" }).catch(() => {});
  };

  const stop = (): void => {
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
  };

  const start = (): void => {
    stop();
    timer = window.setInterval(ping, 5 * 60 * 1000);
  };

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      ping();
      start();
    } else {
      stop();
    }
  });

  start();
}
