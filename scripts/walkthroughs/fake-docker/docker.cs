using System;
using System.Diagnostics;
using System.IO;
using System.Text;

// docker.exe: forwards to `node fake-docker.mjs <args>` next to it, with the same stdio and exit code.
class FakeDocker {
  static string Quote(string a) {
    if (a.Length > 0 && a.IndexOfAny(new[] { ' ', '\t', '"' }) < 0) return a;
    var sb = new StringBuilder("\"");
    int slashes = 0;
    foreach (char ch in a) {
      if (ch == '\\') { slashes++; continue; }
      if (ch == '"') sb.Append('\\', slashes * 2 + 1);
      else sb.Append('\\', slashes);
      slashes = 0;
      sb.Append(ch);
    }
    sb.Append('\\', slashes * 2).Append('"');
    return sb.ToString();
  }

  [System.Runtime.InteropServices.DllImport("kernel32.dll")]
  static extern IntPtr GetStdHandle(int which);
  [System.Runtime.InteropServices.DllImport("kernel32.dll")]
  static extern bool SetHandleInformation(IntPtr handle, int mask, int flags);

  static int Main(string[] args) {
    // Our own stdin/stdout/stderr must not leak into node and the background "containers" it
    // starts, or the caller never sees our output end.
    foreach (int which in new[] { -10, -11, -12 }) SetHandleInformation(GetStdHandle(which), 1, 0);
    string dir = AppDomain.CurrentDomain.BaseDirectory;
    string node = Environment.GetEnvironmentVariable("FAKE_DOCKER_NODE") ?? "node.exe";
    var line = new StringBuilder(Quote(Path.Combine(dir, "fake-docker.mjs")));
    foreach (var a in args) line.Append(' ').Append(Quote(a));
    // Output is copied rather than inherited: a background "container" started by `run` would
    // otherwise hold the caller's pipes open, and real docker never does that.
    var psi = new ProcessStartInfo(node, line.ToString()) {
      UseShellExecute = false,
      RedirectStandardOutput = true,
      RedirectStandardError = true,
      StandardOutputEncoding = new UTF8Encoding(false),
      StandardErrorEncoding = new UTF8Encoding(false),
    };
    var stdout = Console.OpenStandardOutput();
    var stderr = Console.OpenStandardError();
    var utf8 = new UTF8Encoding(false);
    object gate = new object();
    using (var p = new Process { StartInfo = psi }) {
      p.OutputDataReceived += (s, e) => { if (e.Data != null) lock (gate) { var b = utf8.GetBytes(e.Data + "\n"); stdout.Write(b, 0, b.Length); stdout.Flush(); } };
      p.ErrorDataReceived += (s, e) => { if (e.Data != null) lock (gate) { var b = utf8.GetBytes(e.Data + "\n"); stderr.Write(b, 0, b.Length); stderr.Flush(); } };
      p.Start();
      p.BeginOutputReadLine();
      p.BeginErrorReadLine();
      // WaitForExit(ms) doesn't wait for the pipes to close, only for node to exit.
      while (!p.WaitForExit(int.MaxValue)) { }
      System.Threading.Thread.Sleep(150);
      return p.ExitCode;
    }
  }
}
