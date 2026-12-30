# Vazheh local web host. Uses .NET included with Windows; no Python, no admin rights, no install.
#   serve.ps1          start the server (if not already running) and open the browser
#   serve.ps1 -Stop    stop it
param([int]$Port = 8787, [switch]$Stop, [switch]$NoBrowser)
$ErrorActionPreference = "Stop"
$root = [System.IO.Path]::GetFullPath($PSScriptRoot)
$url = "http://127.0.0.1:$Port/"
$pidFile = Join-Path $root "server.pid"

function Test-Vazheh {
  try { return (Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 "${url}api/ping").Content -match '"vazheh"' } catch { return $false }
}

if ($Stop) {
  try {
    Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Method Post -Headers @{ "X-Vazheh" = "1" } "${url}api/shutdown" | Out-Null
    Write-Host "Vazheh stopped."
  } catch {
    # not answering: end the process that was recorded, but only if it really is this server
    $killed = $false
    if (Test-Path -LiteralPath $pidFile) {
      $id = [int](Get-Content -LiteralPath $pidFile | Select-Object -First 1)
      $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
      if ($p -and $p.CommandLine -like "*serve.ps1*") { Stop-Process -Id $id -Force; $killed = $true }
    }
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
      Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like "*serve.ps1*" -and $_.CommandLine -notlike "*-Stop*" } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force; $killed = $true }
    if ($killed) { Write-Host "Vazheh stopped." } else { Write-Host "Vazheh was not running." }
  }
  Remove-Item -LiteralPath $pidFile -ErrorAction SilentlyContinue
  return
}

$code = @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

public static class VazhehServer {
  static string root;
  static int port;
  static TcpListener listener;
  static volatile bool stopping;
  static readonly object fileLock = new object();
  static readonly Regex ModelName = new Regex(@"^[A-Za-z0-9_-]+\.(tzf|onnx|tpar|bin)\.gz$");
  static readonly Dictionary<string, string> Types = new Dictionary<string, string> {
    {".html", "text/html; charset=utf-8"}, {".js", "text/javascript; charset=utf-8"}, {".mjs", "text/javascript; charset=utf-8"},
    {".css", "text/css; charset=utf-8"}, {".json", "application/json; charset=utf-8"}, {".webmanifest", "application/manifest+json"},
    {".wasm", "application/wasm"}, {".webp", "image/webp"}, {".png", "image/png"}, {".svg", "image/svg+xml"},
    {".woff2", "font/woff2"}, {".txt", "text/plain; charset=utf-8"}, {".ico", "image/x-icon"}
  };

  public static void Listen(string folder, int onPort) {
    root = Path.GetFullPath(folder).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
    port = onPort;
    listener = new TcpListener(IPAddress.Loopback, port);
    listener.Start(64);
  }

  public static void Run() {
    while (!stopping) {
      TcpClient client;
      try { client = listener.AcceptTcpClient(); } catch (SocketException) { break; } catch (ObjectDisposedException) { break; }
      // one thread per connection: a browser's idle spare connection must not block the others
      Thread t = new Thread(Handle);
      t.IsBackground = true;
      t.Start(client);
    }
  }

  static string ReadLine(Stream s) {
    StringBuilder b = new StringBuilder();
    for (;;) {
      int c = s.ReadByte();
      if (c < 0) return b.Length == 0 ? null : b.ToString();
      if (c == '\n') return b.ToString().TrimEnd('\r');
      b.Append((char)c);
      if (b.Length > 8192) throw new InvalidDataException("header too long");
    }
  }

  static void Head(Stream s, string status, string type, long length) {
    string h = "HTTP/1.1 " + status + "\r\nContent-Type: " + type + "\r\nContent-Length: " + length +
      "\r\nConnection: close\r\nCache-Control: no-cache\r\nCross-Origin-Opener-Policy: same-origin" +
      "\r\nCross-Origin-Embedder-Policy: require-corp\r\nCross-Origin-Resource-Policy: same-origin\r\n\r\n";
    byte[] bytes = Encoding.ASCII.GetBytes(h);
    s.Write(bytes, 0, bytes.Length);
  }

  static void Send(Stream s, string status, string text, string type) {
    byte[] body = Encoding.UTF8.GetBytes(text);
    Head(s, status, type, body.Length);
    s.Write(body, 0, body.Length);
  }

  static void Json(Stream s, string text) { Send(s, "200 OK", text, "application/json; charset=utf-8"); }

  // write to a temporary file first, so a half-written file is never used
  static void Save(Stream body, long length, string path) {
    Directory.CreateDirectory(Path.GetDirectoryName(path));
    string temp = path + "." + Guid.NewGuid().ToString("N") + ".part";
    try {
      using (FileStream f = File.Create(temp)) {
        byte[] buffer = new byte[65536];
        while (length > 0) {
          int n = body.Read(buffer, 0, (int)Math.Min(buffer.Length, length));
          if (n <= 0) throw new EndOfStreamException();
          f.Write(buffer, 0, n);
          length -= n;
        }
      }
      lock (fileLock) {
        if (File.Exists(path)) File.Delete(path);
        File.Move(temp, path);
      }
    } finally {
      if (File.Exists(temp)) File.Delete(temp);
    }
  }

  static void Api(Stream s, string method, string name, long length) {
    string progress = Path.Combine(root, "progress", "progress.json");
    string models = Path.Combine(root, "models");
    if (name == "ping") Json(s, "{\"app\":\"vazheh\"}");
    else if (name == "shutdown" && method == "POST") {
      Json(s, "{}"); s.Flush();
      stopping = true; listener.Stop();
    } else if (name == "progress") {
      if (method == "PUT") { Save(s, length, progress); Json(s, "{}"); }
      else if (method == "DELETE") { lock (fileLock) { if (File.Exists(progress)) File.Delete(progress); } Json(s, "{}"); }
      else { string text; lock (fileLock) { text = File.Exists(progress) ? File.ReadAllText(progress) : "null"; } Json(s, text); }
    } else if (name == "models") {
      List<string> list = new List<string>();
      if (Directory.Exists(models))
        foreach (string f in Directory.GetFiles(models, "*.gz"))
          if (ModelName.IsMatch(Path.GetFileName(f))) list.Add("\"" + Path.GetFileName(f) + "\"");
      Json(s, "[" + string.Join(",", list.ToArray()) + "]");
    } else if (name.StartsWith("models/") && ModelName.IsMatch(name.Substring(7)) && (method == "PUT" || method == "DELETE")) {
      string path = Path.Combine(models, name.Substring(7));
      if (method == "PUT") Save(s, length, path); else if (File.Exists(path)) File.Delete(path);
      Json(s, "{}");
    } else Send(s, "404 Not Found", "Not found", "text/plain");
  }

  static void Log(string text) {
    try { lock (fileLock) File.AppendAllText(Path.Combine(root, "server.log"), DateTime.Now + " " + text + "\r\n"); } catch {}
  }

  // antivirus scans can hold a file for a moment, so try a few times
  static bool Readable(string path) {
    for (int i = 0; i < 5; i++) {
      try { using (new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) return true; }
      catch (UnauthorizedAccessException) { }
      catch (IOException) { }
      Thread.Sleep(200);
    }
    return false;
  }

  static void Handle(object state) {
    using (TcpClient client = (TcpClient)state) {
      try {
        client.ReceiveTimeout = 15000;
        client.SendTimeout = 60000;
        Stream s = new BufferedStream(client.GetStream(), 65536);
        Stream input = client.GetStream();
        string request = ReadLine(input);
        if (request == null) return;
        string[] parts = request.Split(' ');
        string method = parts[0];
        string host = "", origin = null, marker = null;
        long length = 0;
        string line;
        while (!string.IsNullOrEmpty(line = ReadLine(input))) {
          int colon = line.IndexOf(':');
          if (colon < 0) continue;
          string key = line.Substring(0, colon).ToLowerInvariant(), value = line.Substring(colon + 1).Trim();
          if (key == "host") host = value;
          else if (key == "origin") origin = value;
          else if (key == "x-vazheh") marker = value;
          else if (key == "content-length") long.TryParse(value, out length);
        }
        // only this computer, addressed by its own name; changes only from the app itself
        bool ownHost = host == "127.0.0.1:" + port || host == "localhost:" + port;
        bool change = method != "GET" && method != "HEAD";
        if (!ownHost || (change && (marker != "1" || (origin != null && origin != "http://" + host)))) {
          Send(s, "403 Forbidden", "Forbidden", "text/plain");
          s.Flush();
          return;
        }
        string relative = Uri.UnescapeDataString(parts[1].Split('?')[0].TrimStart('/'));
        if (relative.Length == 0) relative = "index.html";
        if (relative.StartsWith("api/")) Api(new Duplex(input, s), method, relative.Substring(4), length);
        else {
          string path = Path.GetFullPath(Path.Combine(root, relative));
          if (!path.StartsWith(root, StringComparison.OrdinalIgnoreCase) || !File.Exists(path)) Send(s, "404 Not Found", "Not found", "text/plain");
          else if (!Readable(path)) {
            Log("blocked by Windows or antivirus: " + path);
            Send(s, "403 Forbidden", "Blocked by Windows or antivirus. Run fix-access.bat.", "text/plain");
          } else {
            string type;
            if (!Types.TryGetValue(Path.GetExtension(path).ToLowerInvariant(), out type)) type = "application/octet-stream";
            using (FileStream f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) {
              Head(s, "200 OK", type, f.Length);
              if (method != "HEAD") f.CopyTo(s);
            }
          }
        }
        s.Flush();
      } catch (Exception e) {
        // a closed browser tab must not stop the server
        if (!(e is IOException)) Log(e.Message);
      }
    }
  }

  // request body comes from the socket, the answer goes to the buffered stream
  class Duplex : Stream {
    readonly Stream from, to;
    public Duplex(Stream from, Stream to) { this.from = from; this.to = to; }
    public override int Read(byte[] b, int o, int c) { return from.Read(b, o, c); }
    public override void Write(byte[] b, int o, int c) { to.Write(b, o, c); }
    public override void Flush() { to.Flush(); }
    public override bool CanRead { get { return true; } }
    public override bool CanWrite { get { return true; } }
    public override bool CanSeek { get { return false; } }
    public override long Length { get { throw new NotSupportedException(); } }
    public override long Position { get { throw new NotSupportedException(); } set { throw new NotSupportedException(); } }
    public override long Seek(long o, SeekOrigin r) { throw new NotSupportedException(); }
    public override void SetLength(long v) { throw new NotSupportedException(); }
  }
}
'@

function Show-Problem($text) {
  try { (New-Object -ComObject WScript.Shell).Popup($text, 30, "Vazheh", 48) | Out-Null } catch { Write-Host $text }
}

try {
  Add-Type -TypeDefinition $code
  try { [VazhehServer]::Listen($root, $Port) }
  catch {
    if (Test-Vazheh) { if (-not $NoBrowser) { Start-Process $url } }
    else { Show-Problem "Port $Port is used by another program. Close it (or run stop-web.bat) and try again." }
    return
  }
  Set-Content -LiteralPath $pidFile -Value $PID
  $blocked = @(Get-ChildItem -LiteralPath (Join-Path $root "js") -Filter *.js | Where-Object {
    try { [System.IO.File]::OpenRead($_.FullName).Dispose(); $false } catch { $true } })
  if ($blocked.Count) { Show-Problem "Windows is blocking: $($blocked.Name -join ', ')`nRun fix-access.bat in the Vazheh folder." }
  if (-not $NoBrowser) { Start-Process $url }  # the port is open, so the page loads at once
  [VazhehServer]::Run()
  Remove-Item -LiteralPath $pidFile -ErrorAction SilentlyContinue
} catch {
  Show-Problem "Vazheh could not start: $($_.Exception.Message)"
}
