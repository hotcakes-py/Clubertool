using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace Clubertool
{
    internal static class Launcher
    {
        private const string MutexName = @"Local\Galdrux.Clubertool";
        private const int FirstPort = 7777;
        private const int LastPort = 7795;

        private static Process nodeProcess;
        private static NotifyIcon tray;
        private static System.Windows.Forms.Timer watchTimer;
        private static string appDir;
        private static string dataDir;
        private static string logPath;
        private static string currentUrl;
        private static string controlToken;
        private static IntPtr jobHandle = IntPtr.Zero;
        private static volatile int detectedPort;
        private static bool stopping;
        private static readonly object logLock = new object();
        private static StreamWriter logWriter;

        [STAThread]
        private static void Main(string[] args)
        {
            bool noBrowser = HasArg(args, "--no-browser");
            bool noTray = HasArg(args, "--no-tray");

            bool createdNew;
            using (Mutex mutex = new Mutex(true, MutexName, out createdNew))
            {
                if (!createdNew)
                {
                    OpenRunningInstance(noBrowser);
                    return;
                }

                try
                {
                    Run(noBrowser, noTray);
                }
                catch (Exception error)
                {
                    ShowError("No se pudo iniciar Clubertool.\n\n" + error.Message, true);
                }
                finally
                {
                    CloseJob();
                    if (logWriter != null)
                    {
                        try { logWriter.Flush(); logWriter.Dispose(); } catch { }
                    }
                }
            }
        }

        private static void Run(bool noBrowser, bool noTray)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string baseDir = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            string portableDir = Path.Combine(baseDir, "Clubertool_data");
            bool usePortable = false;
            try
            {
                Directory.CreateDirectory(portableDir);
                string probe = Path.Combine(portableDir, ".probe");
                File.WriteAllText(probe, "ok");
                File.Delete(probe);
                usePortable = true;
            }
            catch
            {
                usePortable = false;
            }

            dataDir = usePortable
                ? portableDir
                : Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Clubertool");
            appDir = Path.Combine(dataDir, "runtime");
            logPath = Path.Combine(dataDir, "clubertool.log");
            Directory.CreateDirectory(dataDir);
            EnsureLog();
            WriteLog("Clubertool " + BuildInfo.AppVersion + " · inicio");

            PrepareFiles();
            StartNode();

            string url = WaitForServer(45000);
            if (url == null)
            {
                WriteLog("No se pudo abrir el panel a tiempo");
                ShowError(
                    "Clubertool no pudo abrir el panel a tiempo.\n\n" +
                    "Revisa el registro:\n" + logPath, false);
                StopNode();
                return;
            }

            currentUrl = url;
            WriteLog("Panel listo: " + url);
            try { File.WriteAllText(Path.Combine(dataDir, "url.txt"), url); } catch { }

            if (!noBrowser) OpenBrowser(url);

            if (noTray)
            {
                nodeProcess.WaitForExit();
                return;
            }

            ShowTray(url);
            Application.Run();
        }

        /* ---------------------------------------------------------------- */
        /*  Extracción                                                       */
        /* ---------------------------------------------------------------- */

        private static void PrepareFiles()
        {
            string markerPath = Path.Combine(appDir, ".payload");
            bool needsExtract = true;

            try
            {
                if (File.Exists(markerPath))
                {
                    string current = File.ReadAllText(markerPath).Trim();
                    needsExtract = !string.Equals(current, BuildInfo.PayloadHash, StringComparison.OrdinalIgnoreCase);
                }
            }
            catch { }

            if (needsExtract) ExtractPayload(markerPath);

            try
            {
                string guidePath = Path.Combine(dataDir, "LEEME.md");
                string sourceGuide = Path.Combine(appDir, "README.md");
                if (File.Exists(sourceGuide))
                {
                    File.Copy(sourceGuide, guidePath, true);
                }
            }
            catch { }

            string envPath = Path.Combine(dataDir, ".env");
            if (!File.Exists(envPath))
            {
                try
                {
                    string example = Path.Combine(appDir, ".env.example");
                    if (File.Exists(example))
                    {
                        File.Copy(example, envPath);
                    }
                    else
                    {
                        File.WriteAllText(
                            envPath,
                            "# Claves opcionales de reputación\r\n" +
                            "# URLHAUS_AUTH_KEY=\r\n" +
                            "# GOOGLE_SAFE_BROWSING_KEY=\r\n",
                            Encoding.UTF8);
                    }
                }
                catch { }
            }
        }

        private static void ExtractPayload(string markerPath)
        {
            string tempDir = appDir + ".new";
            string oldDir = appDir + ".old";

            if (Directory.Exists(tempDir))
            {
                try { Directory.Delete(tempDir, true); } catch { }
            }
            Directory.CreateDirectory(tempDir);

            using (Stream resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("clubertool.dat"))
            {
                if (resource == null) throw new InvalidOperationException("El paquete interno de Clubertool no está disponible.");
                using (ZipArchive archive = new ZipArchive(resource, ZipArchiveMode.Read))
                {
                    archive.ExtractToDirectory(tempDir);
                }
            }

            File.WriteAllText(Path.Combine(tempDir, ".payload"), BuildInfo.PayloadHash, Encoding.ASCII);

            if (Directory.Exists(oldDir))
            {
                try { Directory.Delete(oldDir, true); } catch { }
            }
            if (Directory.Exists(appDir))
            {
                try { Directory.Move(appDir, oldDir); }
                catch
                {
                    throw new IOException(
                        "No se puede actualizar la carpeta de la aplicación porque está en uso.\n" +
                        "Cierra cualquier instancia anterior de Clubertool y vuelve a intentarlo.");
                }
            }

            Directory.Move(tempDir, appDir);

            if (Directory.Exists(oldDir))
            {
                try { Directory.Delete(oldDir, true); } catch { }
            }
        }

        /* ---------------------------------------------------------------- */
        /*  Proceso Node                                                     */
        /* ---------------------------------------------------------------- */

        private static void StartNode()
        {
            string nodeExe = Path.Combine(appDir, "node.exe");
            string serverJs = Path.Combine(appDir, "server.js");

            if (!File.Exists(nodeExe) || !File.Exists(serverJs))
            {
                throw new InvalidOperationException("Faltan archivos de la aplicación después de la extracción.");
            }

            controlToken = Guid.NewGuid().ToString("N");

            ProcessStartInfo info = new ProcessStartInfo();
            info.FileName = nodeExe;
            info.Arguments = "\"" + serverJs + "\"";
            info.WorkingDirectory = appDir;
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            info.StandardOutputEncoding = Encoding.UTF8;
            info.StandardErrorEncoding = Encoding.UTF8;
            info.EnvironmentVariables["CLUBERTOOL_NO_OPEN"] = "1";
            info.EnvironmentVariables["CLUBERTOOL_CONTROL_TOKEN"] = controlToken;
            info.EnvironmentVariables["CLUBERTOOL_CONFIG_DIR"] = dataDir;
            info.EnvironmentVariables["CLUBERTOOL_EXE_PATH"] = Process.GetCurrentProcess().MainModule.FileName;
            info.EnvironmentVariables["CLUBERTOOL_VERSION"] = BuildInfo.AppVersion;

            EnsureLog();

            nodeProcess = new Process();
            nodeProcess.StartInfo = info;
            nodeProcess.OutputDataReceived += OnOutput;
            nodeProcess.ErrorDataReceived += OnOutput;
            nodeProcess.Start();
            WriteLog("Node PID " + nodeProcess.Id);

            AssignToJob(nodeProcess);

            nodeProcess.BeginOutputReadLine();
            nodeProcess.BeginErrorReadLine();
        }

        private static void OnOutput(object sender, DataReceivedEventArgs args)
        {
            if (args.Data == null) return;
            WriteLog(args.Data);

            Match match = Regex.Match(args.Data, @"http://127\.0\.0\.1:(\d+)");
            if (match.Success)
            {
                int port;
                if (int.TryParse(match.Groups[1].Value, out port) && port >= FirstPort && port <= LastPort)
                {
                    detectedPort = port;
                }
            }
        }

        private static string WaitForServer(int timeoutMs)
        {
            DateTime deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            while (DateTime.UtcNow < deadline)
            {
                if (nodeProcess == null || nodeProcess.HasExited) return null;

                int port = detectedPort;
                if (port > 0 && IsOwnServer(port))
                {
                    return "http://127.0.0.1:" + port;
                }

                if (port == 0)
                {
                    for (int candidate = FirstPort; candidate <= LastPort; candidate++)
                    {
                        if (IsOwnServer(candidate))
                        {
                            detectedPort = candidate;
                            return "http://127.0.0.1:" + candidate;
                        }
                    }
                }

                Thread.Sleep(250);
            }
            return null;
        }

        private static bool IsHealthy(int port)
        {
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/health");
                request.Method = "GET";
                request.Timeout = 700;
                request.ReadWriteTimeout = 700;
                request.Proxy = null;
                request.KeepAlive = false;
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                {
                    if (response.StatusCode != HttpStatusCode.OK) return false;
                    using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                    {
                        string body = reader.ReadToEnd();
                        return body.IndexOf("\"uptime\"", StringComparison.OrdinalIgnoreCase) >= 0;
                    }
                }
            }
            catch
            {
                return false;
            }
        }

        private static bool IsOwnServer(int port)
        {
            if (string.IsNullOrEmpty(controlToken)) return false;
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/control/ping");
                request.Method = "GET";
                request.Timeout = 700;
                request.ReadWriteTimeout = 700;
                request.Proxy = null;
                request.KeepAlive = false;
                request.Headers.Add("x-clubertool-token", controlToken);
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                {
                    if (response.StatusCode != HttpStatusCode.OK) return false;
                    using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                    {
                        string body = reader.ReadToEnd();
                        return body.IndexOf("\"app\":\"clubertool\"", StringComparison.OrdinalIgnoreCase) >= 0;
                    }
                }
            }
            catch
            {
                return false;
            }
        }

        /* ---------------------------------------------------------------- */
        /*  Bandeja del sistema                                              */
        /* ---------------------------------------------------------------- */

        private static void ShowTray(string url)
        {
            tray = new NotifyIcon();
            tray.Icon = LoadTrayIcon();
            tray.Text = "Clubertool";
            tray.Visible = true;

            ContextMenu menu = new ContextMenu();
            menu.MenuItems.Add("Abrir Clubertool", delegate { OpenBrowser(currentUrl); });
            menu.MenuItems.Add("Abrir carpeta de datos", delegate
            {
                try { Process.Start("explorer.exe", dataDir); } catch { }
            });
            menu.MenuItems.Add("-");
            menu.MenuItems.Add("Detener y salir", delegate { StopAndExit(); });
            tray.ContextMenu = menu;
            tray.DoubleClick += delegate { OpenBrowser(currentUrl); };

            try
            {
                tray.ShowBalloonTip(
                    4000,
                    "Clubertool",
                    "El panel está listo. Usa este icono para volver a abrirlo o detenerlo.",
                    ToolTipIcon.Info);
            }
            catch { }

            watchTimer = new System.Windows.Forms.Timer();
            watchTimer.Interval = 2000;
            watchTimer.Tick += delegate
            {
                if (nodeProcess == null || !nodeProcess.HasExited) return;

                watchTimer.Stop();
                if (tray != null)
                {
                    tray.Visible = false;
                    tray.Dispose();
                    tray = null;
                }

                if (!stopping)
                {
                    ShowError(
                        "El motor de Clubertool se detuvo inesperadamente.\n\n" +
                        "Revisa el registro:\n" + logPath, false);
                }
                Application.Exit();
            };
            watchTimer.Start();
        }

        private static Icon LoadTrayIcon()
        {
            try
            {
                string logo = Path.Combine(appDir, "public", "logo.png");
                using (Bitmap original = new Bitmap(logo))
                using (Bitmap resized = new Bitmap(original, new Size(32, 32)))
                {
                    IntPtr handle = resized.GetHicon();
                    try
                    {
                        using (Icon temp = Icon.FromHandle(handle))
                        {
                            return (Icon)temp.Clone();
                        }
                    }
                    finally
                    {
                        DestroyIcon(handle);
                    }
                }
            }
            catch
            {
                return SystemIcons.Application;
            }
        }

        /* ---------------------------------------------------------------- */
        /*  Parada                                                           */
        /* ---------------------------------------------------------------- */

        private static void StopAndExit()
        {
            if (stopping) return;
            stopping = true;
            WriteLog("Deteniendo Clubertool…");

            if (tray != null)
            {
                tray.Visible = false;
                tray.Dispose();
                tray = null;
            }
            if (watchTimer != null) watchTimer.Stop();

            if (nodeProcess != null && !nodeProcess.HasExited)
            {
                TryQuitEndpoint();
                try
                {
                    if (!nodeProcess.WaitForExit(7000))
                    {
                        nodeProcess.Kill();
                        nodeProcess.WaitForExit(3000);
                    }
                }
                catch { }
            }

            Application.Exit();
        }

        private static void StopNode()
        {
            if (nodeProcess == null) return;
            try
            {
                if (!nodeProcess.HasExited)
                {
                    nodeProcess.Kill();
                    nodeProcess.WaitForExit(3000);
                }
            }
            catch { }
        }

        private static void TryQuitEndpoint()
        {
            if (string.IsNullOrEmpty(currentUrl) || string.IsNullOrEmpty(controlToken)) return;
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create(currentUrl + "/api/control/quit");
                request.Method = "POST";
                request.ContentType = "application/json";
                request.ContentLength = 0;
                request.Timeout = 2500;
                request.ReadWriteTimeout = 2500;
                request.Proxy = null;
                request.KeepAlive = false;
                request.Headers.Add("x-clubertool-token", controlToken);
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse()) { }
            }
            catch { }
        }

        /* ---------------------------------------------------------------- */
        /*  Instancia ya abierta                                             */
        /* ---------------------------------------------------------------- */

        private static void OpenRunningInstance(bool noBrowser)
        {
            string url = null;
            string urlPath = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Clubertool",
                "url.txt");

            DateTime deadline = DateTime.UtcNow.AddSeconds(15);
            while (DateTime.UtcNow < deadline)
            {
                try
                {
                    if (File.Exists(urlPath))
                    {
                        string candidate = File.ReadAllText(urlPath).Trim();
                        if (candidate.Length > 0 && IsUrlHealthy(candidate))
                        {
                            url = candidate;
                            break;
                        }
                    }
                }
                catch { }
                Thread.Sleep(300);
            }

            if (url != null)
            {
                if (!noBrowser) OpenBrowser(url);
            }
            else
            {
                MessageBox.Show(
                    "Clubertool ya se está ejecutando, pero el panel no responde.\n\n" +
                    "Abre el icono de Clubertool en la bandeja del sistema o ciérralo desde el Administrador de tareas.",
                    "Clubertool",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information);
            }
        }

        private static bool IsUrlHealthy(string url)
        {
            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri)) return false;
            return IsHealthy(uri.Port);
        }

        private static void OpenBrowser(string url)
        {
            if (string.IsNullOrEmpty(url)) return;
            try
            {
                ProcessStartInfo info = new ProcessStartInfo(url);
                info.UseShellExecute = true;
                Process.Start(info);
            }
            catch { }
        }

        /* ---------------------------------------------------------------- */
        /*  Registro y utilidades                                            */
        /* ---------------------------------------------------------------- */

        private static void EnsureLog()
        {
            if (logWriter != null) return;
            RotateLog();
            logWriter = new StreamWriter(
                new FileStream(logPath, FileMode.Append, FileAccess.Write, FileShare.ReadWrite),
                new UTF8Encoding(false));
            logWriter.AutoFlush = true;
        }

        private static void RotateLog()
        {
            try
            {
                if (File.Exists(logPath) && new FileInfo(logPath).Length > 4 * 1024 * 1024)
                {
                    string previous = logPath + ".old";
                    if (File.Exists(previous)) File.Delete(previous);
                    File.Move(logPath, previous);
                }
            }
            catch { }
        }

        private static void WriteLog(string line)
        {
            lock (logLock)
            {
                try
                {
                    if (logWriter != null)
                    {
                        logWriter.WriteLine(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + line);
                    }
                }
                catch { }
            }
        }

        private static bool HasArg(string[] args, string name)
        {
            foreach (string arg in args)
            {
                if (string.Equals(arg, name, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static void ShowError(string message, bool includeDetails)
        {
            try
            {
                MessageBox.Show(
                    message,
                    "Clubertool",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
            }
            catch { }
        }

        /* ---------------------------------------------------------------- */
        /*  Job de Windows: cierra Node, Tor y Chrome con el lanzador        */
        /* ---------------------------------------------------------------- */

        private static void AssignToJob(Process process)
        {
            try
            {
                jobHandle = CreateJobObject(IntPtr.Zero, null);
                if (jobHandle == IntPtr.Zero) return;

                JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

                int length = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
                IntPtr pointer = Marshal.AllocHGlobal(length);
                try
                {
                    Marshal.StructureToPtr(info, pointer, false);
                    SetInformationJobObject(
                        jobHandle,
                        JobObjectExtendedLimitInformation,
                        pointer,
                        (uint)length);
                }
                finally
                {
                    Marshal.FreeHGlobal(pointer);
                }

                AssignProcessToJobObject(jobHandle, process.Handle);
            }
            catch
            {
                /* sin job: la parada normal sigue funcionando */
            }
        }

        private static void CloseJob()
        {
            if (jobHandle != IntPtr.Zero)
            {
                CloseHandle(jobHandle);
                jobHandle = IntPtr.Zero;
            }
        }

        /* ---------------------------------------------------------------- */
        /*  P/Invoke                                                         */
        /* ---------------------------------------------------------------- */

        private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
        private const int JobObjectExtendedLimitInformation = 9;

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr CreateJobObject(IntPtr attributes, string name);

        [DllImport("kernel32.dll")]
        private static extern bool SetInformationJobObject(
            IntPtr job,
            int infoClass,
            IntPtr info,
            uint infoLength);

        [DllImport("kernel32.dll")]
        private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

        [DllImport("kernel32.dll")]
        private static extern bool CloseHandle(IntPtr handle);

        [DllImport("user32.dll")]
        private static extern bool DestroyIcon(IntPtr icon);
    }
}
