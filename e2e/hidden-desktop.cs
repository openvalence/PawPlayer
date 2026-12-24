// hidden-desktop.cs -- run one command on a separate, never-displayed Win32 desktop (WinSta0\PawPlayerTest), taken from
// Pawscript's dev/hidden-desktop.cs. e2e/desktop.e2e.mjs compiles it with the C# compiler that ships with Windows into a
// GUI exe and starts the app through it: a window on a desktop that is not the input desktop cannot take focus or knock
// a fullscreen game out, and nothing shows on the owner's screen.
//   env PAWTEST_CMD   the command line to run
//   env PAWTEST_OUT   file for its stdout; PAWTEST_ERR for its stderr (and for this launcher's own errors)
// The command runs with CREATE_NO_WINDOW in a kill-on-close job: when this launcher ends or is killed, the tree ends.
// From an elevated token (the rig's ssh logon is elevated) the command runs as a normal user: the token `runas
// /trustlevel:0x20000` gives, at medium integrity. WebView2 >= 159 hands the browser of an elevated host to the logged-on
// user's explorer, where it cannot reach the app's window and would sit on that user's desktop; and it ignores
// WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS in a high integrity process, which e2e/shell.mjs needs for its debugging port.
// `hidden-desktop.exe close <pid>` posts WM_CLOSE to that process's Tauri window on the desktop, as the title bar's X does.
using System; using System.IO; using System.Text; using System.Runtime.InteropServices; using System.ComponentModel;

static class HiddenDesktop {
  const string Desktop = "PawPlayerTest";
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct STARTUPINFO { public int cb; public string lpReserved, lpDesktop, lpTitle; public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags; public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError; }
  struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
  struct BASIC_LIMIT { public long PerProcessUserTimeLimit, PerJobUserTimeLimit; public uint LimitFlags; public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass, SchedulingClass; }
  struct EXTENDED_LIMIT { public BASIC_LIMIT Basic; public ulong r1, r2, r3, r4, r5, r6; public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed; }
  struct USEROBJECTFLAGS { public int fInherit, fReserved; public uint dwFlags; }
  [DllImport("user32.dll")] static extern IntPtr GetProcessWindowStation();
  [DllImport("user32.dll", SetLastError = true)] static extern bool GetUserObjectInformationW(IntPtr h, int index, ref USEROBJECTFLAGS info, int len, out int needed);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktopW(string name, IntPtr dev, IntPtr mode, uint flags, uint access, IntPtr sa);
  [StructLayout(LayoutKind.Sequential)] struct TOKEN_MANDATORY_LABEL { public IntPtr Sid; public uint Attributes; }
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr proc, uint access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int cls, out int info, int len, out int needed);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool SetTokenInformation(IntPtr token, int cls, ref TOKEN_MANDATORY_LABEL info, int len);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ConvertStringSidToSidW(string s, out IntPtr sid);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool SaferCreateLevel(uint scope, uint level, uint flags, out IntPtr h, IntPtr reserved);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool SaferComputeTokenFromLevel(IntPtr level, IntPtr inToken, out IntPtr outToken, uint flags, IntPtr reserved);
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcessAsUserW(IntPtr token, string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateJobObjectW(IntPtr sa, IntPtr name);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int cls, ref EXTENDED_LIMIT info, int len);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr proc);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetHandleInformation(IntPtr h, uint mask, uint flags);
  [DllImport("kernel32.dll")] static extern uint ResumeThread(IntPtr t);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
  delegate bool EnumProc(IntPtr hwnd, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr OpenDesktopW(string name, uint flags, bool inherit, uint access);
  [DllImport("user32.dll")] static extern bool EnumDesktopWindows(IntPtr desk, EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
  [DllImport("user32.dll")] static extern bool PostMessageW(IntPtr hwnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetThreadDesktop(IntPtr desk);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  // a message to the process's Tauri window only: its other top level windows (tao's event target, the single instance
  // plugin's) are not windows a person can close
  static int Post(int pid, uint msg, IntPtr w) {
    int n = 0; IntPtr loop = IntPtr.Zero;
    // on that desktop; no such desktop (the sim rig's ssh logon): this process's own
    IntPtr desk = OpenDesktopW(Desktop, 0, false, 0x10000000);
    if (desk != IntPtr.Zero) SetThreadDesktop(desk);
    EnumDesktopWindows(desk, (h, l) => {
      int p; GetWindowThreadProcessId(h, out p);
      var c = new StringBuilder(64); GetClassNameW(h, c, 64);
      if (p == pid && c.ToString() == "Tauri Window" && PostMessageW(h, msg, w, IntPtr.Zero)) n++;
      if (p == pid && c.ToString() == "Tao Thread Event Target") loop = h;
      return true;
    }, IntPtr.Zero);
    // With no display Windows sends no WM_PAINT, and tao's loop only ends on the one after its last window is gone (tao
    // event_loop.rs thread_event_target_callback), so the app would sit
    // in GetMessage for ever. It gets the WM_PAINT from here. Up to 10 s, since the app may ask before it closes.
    if (desk == IntPtr.Zero && loop != IntPtr.Zero)
      using (var app = System.Diagnostics.Process.GetProcessById(pid))
        for (int i = 0; i < 100 && !app.WaitForExit(100); i++) PostMessageW(loop, 0x000F, IntPtr.Zero, IntPtr.Zero);   // WM_PAINT
    return n > 0 ? 0 : 3;
  }
  static IntPtr Inheritable(FileStream f) { IntPtr h = f.SafeFileHandle.DangerousGetHandle(); SetHandleInformation(h, 1, 1); return h; }
  static void Check(bool ok, string what) { if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error(), what); }

  static int Main(string[] args) {
    if (args.Length == 2 && args[0] == "close") return Post(int.Parse(args[1]), 0x0010, IntPtr.Zero);   // WM_CLOSE
    var o = new FileStream(Environment.GetEnvironmentVariable("PAWTEST_OUT"), FileMode.Create, FileAccess.Write, FileShare.ReadWrite);
    var e = new FileStream(Environment.GetEnvironmentVariable("PAWTEST_ERR"), FileMode.Create, FileAccess.Write, FileShare.ReadWrite);
    try { return Run(Environment.GetEnvironmentVariable("PAWTEST_CMD"), o, e); }
    catch (Exception x) { var b = Encoding.UTF8.GetBytes("hidden-desktop: " + x.Message + Environment.NewLine); e.Write(b, 0, b.Length); e.Flush(); return 1; }
  }

  static int Run(string cmd, FileStream o, FileStream e) {
    // GENERIC_ALL. Opens the desktop if another instance already made it; this handle keeps it alive while we run.
    // An ssh logon (the sim rig) runs in a window station that is never visible (no WSF_VISIBLE): nothing in it can be shown or
    // take focus, and it cannot reach WinSta0. There the command keeps this process's own desktop.
    var fl = new USEROBJECTFLAGS(); int n;
    bool visible = !GetUserObjectInformationW(GetProcessWindowStation(), 1, ref fl, Marshal.SizeOf(typeof(USEROBJECTFLAGS)), out n) || (fl.dwFlags & 1) != 0;
    if (visible) {
      IntPtr desk = CreateDesktopW(Desktop, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero);
      Check(desk != IntPtr.Zero, "CreateDesktop " + Desktop);
    }
    IntPtr job = CreateJobObjectW(IntPtr.Zero, IntPtr.Zero);
    Check(job != IntPtr.Zero, "CreateJobObject");
    var lim = new EXTENDED_LIMIT(); lim.Basic.LimitFlags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    Check(SetInformationJobObject(job, 9, ref lim, Marshal.SizeOf(typeof(EXTENDED_LIMIT))), "SetInformationJobObject");
    var si = new STARTUPINFO(); si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
    if (visible) si.lpDesktop = @"WinSta0\" + Desktop;
    si.dwFlags = 0x100 | 0x1; si.wShowWindow = 4; // STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW, SW_SHOWNOACTIVATE
    si.hStdOutput = Inheritable(o); si.hStdError = Inheritable(e);
    PROCESS_INFORMATION pi;
    IntPtr self; int elevated, n2;
    Check(OpenProcessToken(GetCurrentProcess(), 0x8, out self), "OpenProcessToken");   // TOKEN_QUERY
    Check(GetTokenInformation(self, 20, out elevated, 4, out n2), "GetTokenInformation");   // TokenElevation
    // CREATE_SUSPENDED (join the job before it can start anything) | CREATE_NO_WINDOW
    if (elevated != 0) {
      IntPtr level, user, medium;   // SAFER_SCOPEID_USER, SAFER_LEVELID_NORMALUSER, SAFER_LEVEL_OPEN
      Check(SaferCreateLevel(2, 0x20000, 1, out level, IntPtr.Zero), "SaferCreateLevel");
      Check(SaferComputeTokenFromLevel(level, IntPtr.Zero, out user, 0, IntPtr.Zero), "SaferComputeTokenFromLevel");
      Check(ConvertStringSidToSidW("S-1-16-8192", out medium), "ConvertStringSidToSid");
      var label = new TOKEN_MANDATORY_LABEL(); label.Sid = medium; label.Attributes = 0x20;   // SE_GROUP_INTEGRITY
      Check(SetTokenInformation(user, 25, ref label, Marshal.SizeOf(typeof(TOKEN_MANDATORY_LABEL))), "SetTokenInformation");   // TokenIntegrityLevel
      Check(CreateProcessAsUserW(user, null, new StringBuilder(cmd), IntPtr.Zero, IntPtr.Zero, true, 0x4 | 0x08000000, IntPtr.Zero, null, ref si, out pi), "CreateProcessAsUser");
    } else
      Check(CreateProcessW(null, new StringBuilder(cmd), IntPtr.Zero, IntPtr.Zero, true, 0x4 | 0x08000000, IntPtr.Zero, null, ref si, out pi), "CreateProcess");
    Check(AssignProcessToJobObject(job, pi.hProcess), "AssignProcessToJobObject");
    ResumeThread(pi.hThread);
    WaitForSingleObject(pi.hProcess, 0xFFFFFFFF);
    uint code; GetExitCodeProcess(pi.hProcess, out code);
    return (int)code;
  }
}
