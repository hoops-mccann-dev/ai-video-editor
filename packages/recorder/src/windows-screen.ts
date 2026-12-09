/**
 * Windows screen facts for capture, read without a native module and without
 * administrator rights: the top-level windows that can be recorded, and the
 * DXGI outputs that `ddagrab` numbers its screens by. Both come from a short
 * PowerShell script (compiled C# calling user32 and dxgi) whose text output is
 * parsed here. Nothing in this file reads pixels; it only reads window titles
 * and the screen layout.
 */
import { execFile } from "node:child_process";

export interface CaptureWindow {
  /** The window handle as `0x` hex, taken from the listing and nowhere else. */
  hwnd: string;
  title: string;
  /** The window's size in physical pixels. */
  width: number;
  height: number;
}

export interface DxgiOutput {
  adapter: number;
  index: number;
  /** Desktop rectangle in physical pixels (the virtual-desktop origin). */
  x: number;
  y: number;
  width: number;
  height: number;
  attached: boolean;
}

export interface DxgiListing {
  /** Names of the display adapters, in DXGI order (adapter 0 first). */
  adapters: string[];
  outputs: DxgiOutput[];
}

const compileHeader = `
$ErrorActionPreference = 'Stop'
`;

/**
 * Enumerates visible, restored, non-cloaked top-level windows that have a
 * title and are at least 64 by 64 pixels, leaving out tool windows, the
 * desktop and the window's own process. One line per window:
 * `W<TAB>hex handle<TAB>width<TAB>height<TAB>base64(UTF-8 title)`.
 */
export function windowListScript(ownProcessId: number): string {
  if (!Number.isSafeInteger(ownProcessId) || ownProcessId < 0)
    throw new Error("The process id must be a whole number.");
  return `${compileHeader}
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class UrushiWindows {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int size);
  public static string List(uint own) {
    try { SetProcessDPIAware(); } catch { }
    var lines = new List<string>();
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      int cloaked = 0;
      if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      int ex = GetWindowLong(h, -20);
      if ((ex & 0x80) != 0 && (ex & 0x40000) == 0) return true;
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (own != 0 && pid == own) return true;
      int n = GetWindowTextLength(h);
      if (n <= 0 || n > 200) return true;
      var sb = new StringBuilder(n + 1);
      GetWindowText(h, sb, sb.Capacity);
      string title = sb.ToString();
      if (title == "Program Manager") return true;
      RECT r; if (!GetWindowRect(h, out r)) return true;
      int w = r.R - r.L, hh = r.B - r.T;
      if (w < 64 || hh < 64) return true;
      lines.Add("W\\t0x" + h.ToInt64().ToString("x") + "\\t" + w + "\\t" + hh + "\\t" + Convert.ToBase64String(Encoding.UTF8.GetBytes(title)));
      return true;
    }, IntPtr.Zero);
    return string.Join("\\n", lines.ToArray());
  }
}
"@
[Console]::Out.Write([UrushiWindows]::List([uint32]${ownProcessId}))
`;
}

/**
 * Lists the DXGI adapters and their outputs with desktop rectangles, the way
 * `ddagrab`'s `output_idx` counts them (it opens the default adapter, which is
 * adapter 0). Lines: `A<TAB>index<TAB>name` and
 * `O<TAB>adapter<TAB>index<TAB>left<TAB>top<TAB>right<TAB>bottom<TAB>attached`.
 */
export function dxgiListScript(): string {
  return `${compileHeader}
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class UrushiDxgi {
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct AdapterDesc {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Description;
    public uint VendorId, DeviceId, SubSysId, Revision;
    public UIntPtr DedicatedVideoMemory, DedicatedSystemMemory, SharedSystemMemory;
    public uint LuidLow; public int LuidHigh;
  }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct OutputDesc {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
    public RECT Desktop; public int Attached; public int Rotation; public IntPtr Monitor;
  }
  [ComImport, Guid("7b7166ec-21c7-44ae-b21a-c9ae321ae369"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFactory {
    [PreserveSig] int P1(); [PreserveSig] int P2(); [PreserveSig] int P3(); [PreserveSig] int P4();
    [PreserveSig] int EnumAdapters(uint i, out IntPtr adapter);
  }
  [ComImport, Guid("2411e7e1-12ac-4ccf-bd14-9798e8534dc0"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IAdapter {
    [PreserveSig] int P1(); [PreserveSig] int P2(); [PreserveSig] int P3(); [PreserveSig] int P4();
    [PreserveSig] int EnumOutputs(uint i, out IntPtr output);
    [PreserveSig] int GetDesc(out AdapterDesc d);
  }
  [ComImport, Guid("ae02eedb-c735-4690-8d52-5a8dc20213aa"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IOutput {
    [PreserveSig] int P1(); [PreserveSig] int P2(); [PreserveSig] int P3(); [PreserveSig] int P4();
    [PreserveSig] int GetDesc(out OutputDesc d);
  }
  [DllImport("dxgi.dll")] static extern int CreateDXGIFactory(ref Guid iid, out IntPtr factory);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  public static string List() {
    try { SetProcessDPIAware(); } catch { }
    var lines = new List<string>();
    Guid iid = new Guid("7b7166ec-21c7-44ae-b21a-c9ae321ae369");
    IntPtr f;
    if (CreateDXGIFactory(ref iid, out f) != 0) return "";
    var factory = (IFactory)Marshal.GetObjectForIUnknown(f);
    for (uint a = 0; a < 8; a++) {
      IntPtr ap;
      if (factory.EnumAdapters(a, out ap) != 0) break;
      var adapter = (IAdapter)Marshal.GetObjectForIUnknown(ap);
      AdapterDesc ad; adapter.GetDesc(out ad);
      lines.Add("A\\t" + a + "\\t" + ad.Description.Replace("\\t", " "));
      for (uint o = 0; o < 16; o++) {
        IntPtr op;
        if (adapter.EnumOutputs(o, out op) != 0) break;
        var output = (IOutput)Marshal.GetObjectForIUnknown(op);
        OutputDesc od; output.GetDesc(out od);
        lines.Add("O\\t" + a + "\\t" + o + "\\t" + od.Desktop.L + "\\t" + od.Desktop.T + "\\t" + od.Desktop.R + "\\t" + od.Desktop.B + "\\t" + od.Attached);
        Marshal.ReleaseComObject(output); Marshal.Release(op);
      }
      Marshal.ReleaseComObject(adapter); Marshal.Release(ap);
    }
    Marshal.ReleaseComObject(factory); Marshal.Release(f);
    return string.Join("\\n", lines.ToArray());
  }
}
"@
[Console]::Out.Write([UrushiDxgi]::List())
`;
}

/** Runs a PowerShell script (passed encoded, so no quoting) and returns stdout. */
export function runPowerShell(
  script: string,
  timeoutMs = 20_000,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-EncodedCommand",
        Buffer.from(script, "utf16le").toString("base64"),
      ],
      {
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
        encoding: "utf8",
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
}

const handlePattern = /^0x[0-9a-f]{1,16}$/u;

/** Parses the window listing; malformed lines are skipped. */
export function parseWindowList(text: string): CaptureWindow[] {
  const windows: CaptureWindow[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/u)) {
    const fields = line.split("\t");
    if (fields.length !== 5 || fields[0] !== "W") continue;
    const [, hwnd, width, height, encoded] = fields as [
      string,
      string,
      string,
      string,
      string,
    ];
    if (!handlePattern.test(hwnd) || seen.has(hwnd)) continue;
    const w = Number(width);
    const h = Number(height);
    if (
      !Number.isSafeInteger(w) ||
      !Number.isSafeInteger(h) ||
      w < 64 ||
      h < 64 ||
      w > 16_384 ||
      h > 16_384 ||
      !/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)
    )
      continue;
    const title = Buffer.from(encoded, "base64").toString("utf8");
    // Control characters could break a command line or the dialog; none of
    // the windows worth recording has them in its title.
    if (title.length === 0 || /[\u0000-\u001f\u007f�]/u.test(title)) continue;
    seen.add(hwnd);
    windows.push({ hwnd, title, width: w, height: h });
  }
  return windows.slice(0, 64);
}

/** Parses the DXGI listing. */
export function parseDxgiList(text: string): DxgiListing {
  const adapters: string[] = [];
  const outputs: DxgiOutput[] = [];
  for (const line of text.split(/\r?\n/u)) {
    const fields = line.split("\t");
    if (fields[0] === "A" && fields.length === 3) {
      if (Number(fields[1]) === adapters.length)
        adapters.push(fields[2]!.slice(0, 120));
    } else if (fields[0] === "O" && fields.length === 8) {
      const [, adapter, index, left, top, right, bottom, attached] = fields.map(
        Number,
      ) as [number, number, number, number, number, number, number, number];
      if (![adapter, index, left, top, right, bottom].every(Number.isInteger))
        continue;
      if (right <= left || bottom <= top) continue;
      outputs.push({
        adapter,
        index,
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
        attached: attached !== 0,
      });
    }
  }
  return { adapters, outputs };
}

/**
 * The `ddagrab` output index of a display, or null when it is not certain.
 *
 * Assumption (documented in docs/06): `ddagrab` opens the default D3D11
 * device, whose adapter is DXGI adapter 0, and `output_idx` counts that
 * adapter's outputs. A display is therefore captured with ddagrab only when
 * exactly one attached output of adapter 0 has exactly the display's physical
 * rectangle. A display on another adapter (a laptop's second GPU), a
 * rectangle no output has (a scaling mismatch) or two outputs with the same
 * rectangle (a duplicated display) returns null, and the caller records with
 * gdigrab instead.
 */
export function dxgiOutputFor(
  display: { x: number; y: number; width: number; height: number },
  listing: DxgiListing,
): number | null {
  const matches = listing.outputs.filter(
    (output) =>
      output.adapter === 0 &&
      output.attached &&
      output.x === display.x &&
      output.y === display.y &&
      output.width === display.width &&
      output.height === display.height,
  );
  // Another adapter's output at the same place means the picture may come
  // from the other GPU; do not guess.
  const elsewhere = listing.outputs.some(
    (output) =>
      output.adapter !== 0 &&
      output.attached &&
      output.x === display.x &&
      output.y === display.y,
  );
  return matches.length === 1 && !elsewhere ? matches[0]!.index : null;
}
