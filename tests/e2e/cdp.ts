/**
 * Petit client Chrome DevTools Protocol, sans dépendance (WebSocket natif de Node).
 * Sert uniquement aux tests e2e : lancement de Chrome headless, envoi de commandes, événements.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, readdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

type Params = Record<string, unknown>;
export type CdpEvent = { method: string; params: Params; sessionId?: string };
type Pending = {
  resolve: (v: Params) => void;
  reject: (e: Error) => void;
  method: string;
  timer: ReturnType<typeof setTimeout>;
};

/** Délai maximal d'une commande CDP : un Chrome muet fait échouer le test au lieu de le bloquer. */
const COMMAND_TIMEOUT_MS = 60_000;
/** Délai maximal d'ouverture du port DevTools au lancement de Chrome. */
const LAUNCH_TIMEOUT_MS = 30_000;
/** Taille gardée de la fin de la sortie d'erreur de Chrome, pour diagnostiquer un lancement raté. */
const STDERR_TAIL_BYTES = 4096;

export class Cdp {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Set<(e: CdpEvent) => void>();

  private readonly ws: WebSocket;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (msg) => {
      const data = JSON.parse(String(msg.data)) as Params & { id?: number; sessionId?: string };
      if (typeof data["id"] === "number") {
        const p = this.pending.get(data["id"]);
        if (!p) return;
        this.pending.delete(data["id"]);
        clearTimeout(p.timer);
        const error = data["error"] as { message?: string } | undefined;
        if (error) p.reject(new Error(`${p.method} : ${error.message ?? "erreur CDP"}`));
        else p.resolve((data["result"] as Params | undefined) ?? {});
      } else {
        const event: CdpEvent = {
          method: String(data["method"]),
          params: (data["params"] as Params | undefined) ?? {},
        };
        if (data.sessionId) event.sessionId = data.sessionId;
        for (const l of this.listeners) l(event);
      }
    });
    ws.addEventListener("close", () => {
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error(`${p.method} : connexion fermée`));
      }
      this.pending.clear();
    });
  }

  static async connect(url: string): Promise<Cdp> {
    const ws = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error("WebSocket DevTools : délai de connexion dépassé"));
      }, COMMAND_TIMEOUT_MS);
      ws.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      ws.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          reject(new Error("WebSocket DevTools inaccessible"));
        },
        { once: true },
      );
    });
    return new Cdp(ws);
  }

  send(method: string, params: Params = {}, sessionId?: string): Promise<Params> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} : pas de réponse de Chrome après ${COMMAND_TIMEOUT_MS} ms`));
      }, COMMAND_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, method, timer });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  on(listener: (e: CdpEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  close(): void {
    this.ws.close();
  }
}

/** Cherche un Chrome/Chromium : CHROME_PATH, emplacements usuels (Linux, macOS), cache « Chrome for Testing ». */
export function findChrome(): string | undefined {
  const fromEnv = process.env["CHROME_PATH"];
  if (fromEnv) return existsSync(fromEnv) ? fromEnv : undefined;
  const fixed = [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ];
  for (const path of fixed) if (existsSync(path)) return path;
  // ~/.cache/puppeteer/chrome/<version>/chrome-linux64/chrome et équivalents.
  const roots = [join(homedir(), ".cache", "puppeteer", "chrome")];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const v of readdirSync(root).sort().reverse()) {
      for (const sub of [
        "chrome-linux64/chrome",
        "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
      ]) {
        const p = join(root, v, sub);
        if (existsSync(p)) return p;
      }
    }
  }
  return undefined;
}

export interface ChromeProcess {
  browser: Cdp;
  close(): Promise<void>;
}

/** Lance Chrome headless avec un profil neuf et jetable, et se connecte au protocole DevTools. */
export async function launchChrome(executable: string): Promise<ChromeProcess> {
  const profile = mkdtempSync(join(tmpdir(), "lessive-e2e-"));
  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--disable-extensions",
    "--disable-sync",
    "--disable-component-update",
    "--disable-background-networking",
    "--disable-default-apps",
    "--metrics-recording-only",
    "--mute-audio",
    "about:blank",
  ];
  if (typeof process.getuid === "function" && process.getuid() === 0) args.unshift("--no-sandbox");
  // stderr est lu en continu (sinon Chrome peut se bloquer sur un tube plein) et seule sa fin est
  // gardée : elle explique un lancement raté, sans rien retenir des pages testées. Chrome a son
  // propre groupe de processus, pour arrêter aussi ses sous-processus (crashpad, zygote…).
  const child: ChildProcess = spawn(executable, args, {
    stdio: ["ignore", "ignore", "pipe"],
    detached: process.platform !== "win32",
  });
  let stderrTail = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    stderrTail = (stderrTail + chunk).slice(-STDERR_TAIL_BYTES);
  });
  let exitCode: number | null | undefined;
  const exited = new Promise<never>((_, reject) =>
    child.once("exit", (code, signal) => {
      exitCode = code;
      reject(new Error(`Chrome s'est arrêté (code ${code ?? signal})`));
    }),
  );
  exited.catch(() => undefined);
  const kill = async (): Promise<void> => {
    if (child.pid !== undefined && process.platform !== "win32") {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // Groupe déjà terminé.
      }
    }
    if (exitCode === undefined) {
      child.kill("SIGKILL");
      await Promise.race([exited.catch(() => undefined), new Promise((r) => setTimeout(r, 2000))]);
    }
    // Un sous-processus survivant pourrait garder le tube ouvert, et Node avec lui.
    child.stderr?.destroy();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  };
  const portFile = join(profile, "DevToolsActivePort");
  let browser: Cdp;
  try {
    const wsUrl = await Promise.race([
      (async () => {
        const t0 = Date.now();
        while (Date.now() - t0 < LAUNCH_TIMEOUT_MS && exitCode === undefined) {
          if (existsSync(portFile)) {
            const [port, path] = readFileSync(portFile, "utf8").trim().split("\n");
            if (port && path) return `ws://127.0.0.1:${port}${path}`;
          }
          await new Promise((r) => setTimeout(r, 100));
        }
        throw new Error(`Chrome n'a pas ouvert le port DevTools en ${LAUNCH_TIMEOUT_MS} ms`);
      })(),
      exited,
    ]);
    browser = await Cdp.connect(wsUrl);
  } catch (err) {
    // Sans cet arrêt, le processus Chrome orphelin garde Node en vie et la suite ne se termine jamais.
    await kill();
    const tail = stderrTail.trim();
    throw new Error(
      `${(err as Error).message} (${executable})${tail ? `\n--- fin de la sortie d'erreur de Chrome ---\n${tail}` : ""}`,
      { cause: err },
    );
  }
  return {
    browser,
    async close() {
      browser.close();
      await kill();
    },
  };
}
