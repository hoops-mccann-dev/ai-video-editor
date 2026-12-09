import { spawn, type ChildProcess } from "node:child_process";

/**
 * Starts the computer-sound helper (`urushi-engine loopback`) and reads the
 * local port it prints (`PORT <n>`); FFmpeg then reads raw 32-bit float
 * stereo from that port. Rejects, with the helper stopped, when it does not
 * report a port in time or ends first. Shared by a take and by the level
 * meter in the recording dialog.
 */
export async function startLoopbackHelper(loopback: {
  executable: string;
  args: string[];
}): Promise<{ process: ChildProcess; port: number }> {
  const helper = spawn(loopback.executable, loopback.args, {
    shell: false,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  helper.stderr.resume();
  const port = await new Promise<number>((resolve, reject) => {
    let text = "";
    const timer = setTimeout(() => reject(new Error("timeout")), 8000);
    helper.stdout.setEncoding("utf8");
    helper.stdout.on("data", (chunk: string) => {
      text += chunk;
      const match = /^PORT (\d{1,5})\r?\n/mu.exec(text);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    helper.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    helper.once("close", () => {
      clearTimeout(timer);
      reject(new Error("closed"));
    });
  }).catch((error: unknown) => {
    helper.kill();
    throw error;
  });
  return { process: helper, port };
}
