// The app's own server (kit: portable/windows, F-170): the package's start.mjs on its Node, started by the app itself.
// Node goes into a Job Object that ends it, and everything it started (Claude Code), when the app's handle closes:
// Quit, a crash, a kill from Task Manager. Windows has no SIGTERM, so a normal stop closes Node's stdin, which
// start.mjs takes as the stop (MIA_PORTABLE_HOST=desktop) and turns into the server's own SIGTERM handler, so the
// exit handlers run as on a Mac (src/web/main.ts); 3 s later the job ends whatever is left.
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Text;
using System.Threading;

namespace MiaDesktop
{
  sealed class Server
  {
    public enum Outcome { Started, AlreadyAnswering, Failed }

    readonly object gate = new object();
    int port;
    Process node;
    IntPtr job = IntPtr.Zero;
    bool stopping;
    bool owned;
    bool running;
    StreamWriter log;

    public int Port { get { lock (gate) return port; } }
    public Uri Url => new Uri("http://127.0.0.1:" + Port.ToString(CultureInfo.InvariantCulture) + "/");
    /// <summary>Whether the app started the server that answers (Quit stops only that one)</summary>
    public bool Owned { get { lock (gate) return owned; } }
    /// <summary>Set once the app showed the server it started: only such a server's end is reported</summary>
    public bool Running { get { lock (gate) return running; } set { lock (gate) running = value; } }
    public bool Alive { get { lock (gate) return node != null && !node.HasExited; } }
    /// <summary>On a worker thread, when a server the app started and showed ends by itself: the end of its log</summary>
    public event Action<string> UnexpectedExit;
    public string FailedWhy { get; private set; } = "";

    public Server() { port = ConfiguredPort(); }

    /// <summary>PORT from the person's settings.env, else the app's, else 3000, as dotenv reads it</summary>
    public static int ConfiguredPort()
    {
      foreach (var file in new[] { Env.SettingsFile, Env.PackageDir == null ? null : Path.Combine(Env.PackageDir, "settings.env") })
      {
        if (file == null) continue;
        try
        {
          var p = Policy.PortIn(File.ReadAllText(file));
          if (p.HasValue) return p.Value;
        }
        catch { /* not there */ }
      }
      return 3000;
    }

    /// <summary>Whether the server answers its health check: a new connection each time (F-160), no proxy</summary>
    public bool Answers(int timeoutMs = 2000)
    {
      try
      {
        var r = (HttpWebRequest)WebRequest.Create(new Uri(Url, "healthz"));
        r.Timeout = timeoutMs;
        r.ReadWriteTimeout = timeoutMs;
        r.KeepAlive = false;
        r.Proxy = null;
        r.CachePolicy = new System.Net.Cache.RequestCachePolicy(System.Net.Cache.RequestCacheLevel.NoCacheNoStore);
        using (var res = (HttpWebResponse)r.GetResponse()) return res.StatusCode == HttpStatusCode.OK;
      }
      catch { return false; }
    }

    /// <summary>Starts the server unless something answers on the port already, and waits until it answers (a minute
    /// at most); never on the UI thread</summary>
    public Outcome Start(bool firstStart)
    {
      // A restart right after an end: the old Node goes first, or it would answer for the new one
      Process previous;
      lock (gate) previous = node;
      if (previous != null) try { previous.WaitForExit(5000); } catch { /* gone */ }
      if (Answers())
      {
        lock (gate) owned = false;
        return Outcome.AlreadyAnswering;
      }
      var pkg = Env.PackageDir;
      if (pkg == null) return Fail("This build has no server inside (a test build).");
      var exe = Path.Combine(pkg, "runtime", "node.exe");
      if (!File.Exists(exe)) return Fail("The app is incomplete: " + exe + " is missing.");
      try
      {
        Directory.CreateDirectory(Env.SupportDir);
        var w = new StreamWriter(new FileStream(Env.LogFile, firstStart ? FileMode.Create : FileMode.Append, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete), new UTF8Encoding(false)) { AutoFlush = true };
        if (!firstStart) w.WriteLine("\n--- restarted " + DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture) + " ---");
        lock (gate) { log?.Dispose(); log = w; }
      }
      catch (Exception e)
      {
        return Fail(Env.SupportDir + " is not writable: " + e.Message);
      }

      var info = new ProcessStartInfo(exe, "\"" + Path.Combine(pkg, "start.mjs") + "\"")
      {
        WorkingDirectory = pkg,
        UseShellExecute = false,
        CreateNoWindow = true,
        RedirectStandardInput = true,
        RedirectStandardOutput = true,
        RedirectStandardError = true,
        StandardOutputEncoding = Encoding.UTF8,
        StandardErrorEncoding = Encoding.UTF8,
      };
      info.EnvironmentVariables["MIA_PORTABLE_HOME"] = Env.SupportDir;
      // start.mjs: no browser, and the end of stdin stops the server (Windows has no SIGTERM to send)
      info.EnvironmentVariables["MIA_PORTABLE_HOST"] = "desktop";
      var p = new Process { StartInfo = info, EnableRaisingEvents = true };
      p.OutputDataReceived += (_, e) => Write(e.Data);
      p.ErrorDataReceived += (_, e) => Write(e.Data);
      p.Exited += (_, __) => Ended(p);
      lock (gate) stopping = false;
      try { p.Start(); }
      catch (Exception e) { return Fail(e.Message); }
      // Into a job of its own at once (Node starts nothing before it has loaded the app's code). The previous server's
      // job goes now, with anything its Node left behind
      lock (gate)
      {
        if (job != IntPtr.Zero) Native.CloseHandle(job);
        job = Native.KillOnCloseJob();
        if (job == IntPtr.Zero || !Native.AssignProcessToJobObject(job, p.Handle)) Env.Log("server: not in a job object (" + System.Runtime.InteropServices.Marshal.GetLastWin32Error() + "): Quit still stops it");
        node = p;
        owned = true;
      }
      p.BeginOutputReadLine();
      p.BeginErrorReadLine();
      Env.Log("server: started, pid " + p.Id + ", port " + Port);

      // A minute, two on the first start (an antivirus may scan every library then)
      var tries = firstStart ? 240 : 120;
      for (var i = 0; i < tries; i++)
      {
        if (Answers(1000)) return Outcome.Started;
        if (p.HasExited) return Fail(LogTail());
        // The server may listen on another port than the one read here
        var logged = Policy.LoggedPort(ReadLog());
        if (logged.HasValue && logged.Value != Port) lock (gate) port = logged.Value;
        Thread.Sleep(500);
      }
      Stop();
      return Fail("No answer from " + Url + " after " + (tries / 2) + " s. The log: " + Env.LogFile);
    }

    Outcome Fail(string why)
    {
      FailedWhy = why;
      Env.Log("server: did not start");
      return Outcome.Failed;
    }

    void Write(string line)
    {
      if (line == null) return;
      lock (gate) try { log?.WriteLine(line); } catch { /* the log went */ }
    }

    void Ended(Process p)
    {
      bool report;
      lock (gate)
      {
        if (p != node) return;
        report = !stopping && owned && running;
        if (report) running = false;
      }
      Env.Log("server: ended, code " + SafeExitCode(p) + (report ? ", by itself" : ""));
      if (report) UnexpectedExit?.Invoke(LogTail());
    }

    static string SafeExitCode(Process p)
    {
      try { return p.ExitCode.ToString(CultureInfo.InvariantCulture); } catch { return "?"; }
    }

    /// <summary>Stops the server the app started: closes its stdin (the server's own stop, exit handlers included),
    /// waits up to 3 s, then closes the job, which ends whatever is left (Node, Claude Code)</summary>
    public void Stop()
    {
      Process p;
      lock (gate)
      {
        if (!owned || node == null) return;
        stopping = true;
        running = false;
        p = node;
      }
      try { p.StandardInput.Close(); } catch { /* already closed */ }
      var ended = false;
      try { ended = p.WaitForExit(3000); } catch { ended = true; }
      if (!ended) Env.Log("server: no stop after 3 s, ended");
      IntPtr j;
      lock (gate) { j = job; job = IntPtr.Zero; }
      if (j != IntPtr.Zero) Native.CloseHandle(j);
      else if (!ended) try { p.Kill(); } catch { /* gone */ }
      try { p.WaitForExit(2000); } catch { /* gone */ }
    }

    public static string ReadLog()
    {
      try
      {
        using (var s = new FileStream(Env.LogFile, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        using (var r = new StreamReader(s, Encoding.UTF8)) return r.ReadToEnd();
      }
      catch { return null; }
    }

    /// <summary>The end of the server's log, for a message</summary>
    public static string LogTail(int lines = 8)
    {
      var text = ReadLog();
      if (text == null) return "No log at " + Env.LogFile + ".";
      return string.Join("\n", text.Replace("\r", "").Split('\n').Where(l => l.Trim().Length > 0).Reverse().Take(lines).Reverse());
    }
  }
}
