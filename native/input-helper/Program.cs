using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

namespace CyberShieldInputHelper
{
    internal static class Program
    {
        private const uint INPUT_MOUSE = 0;
        private const uint INPUT_KEYBOARD = 1;

        private const uint MOUSEEVENTF_MOVE = 0x0001;
        private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        private const uint MOUSEEVENTF_LEFTUP = 0x0004;
        private const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        private const uint MOUSEEVENTF_RIGHTUP = 0x0010;
        private const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
        private const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
        private const uint MOUSEEVENTF_XDOWN = 0x0080;
        private const uint MOUSEEVENTF_XUP = 0x0100;
        private const uint MOUSEEVENTF_WHEEL = 0x0800;
        private const uint MOUSEEVENTF_HWHEEL = 0x1000;
        private const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
        private const uint MOUSEEVENTF_ABSOLUTE = 0x8000;

        private const uint XBUTTON1 = 0x0001;
        private const uint XBUTTON2 = 0x0002;

        private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
        private const uint KEYEVENTF_KEYUP = 0x0002;
        private const uint KEYEVENTF_UNICODE = 0x0004;
        private const uint KEYEVENTF_SCANCODE = 0x0008;

        private const int SM_XVIRTUALSCREEN = 76;
        private const int SM_YVIRTUALSCREEN = 77;
        private const int SM_CXVIRTUALSCREEN = 78;
        private const int SM_CYVIRTUALSCREEN = 79;

        private const uint DESKTOP_READOBJECTS = 0x0001;
        private const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
        private const uint TOKEN_QUERY = 0x0008;
        private const int TokenElevation = 20;

        [StructLayout(LayoutKind.Sequential)]
        private struct POINT
        {
            public int x;
            public int y;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct INPUT
        {
            public uint type;
            public InputUnion u;
        }

        [StructLayout(LayoutKind.Explicit)]
        private struct InputUnion
        {
            [FieldOffset(0)]
            public MOUSEINPUT mi;
            [FieldOffset(0)]
            public KEYBDINPUT ki;
            [FieldOffset(0)]
            public HARDWAREINPUT hi;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public UIntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public UIntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct HARDWAREINPUT
        {
            public uint uMsg;
            public ushort wParamL;
            public ushort wParamH;
        }

        [DllImport("user32.dll", SetLastError = true)]
        private static extern uint SendInput(uint nInputs, [MarshalAs(UnmanagedType.LPArray), In] INPUT[] pInputs, int cbSize);

        [DllImport("user32.dll")]
        private static extern int GetSystemMetrics(int nIndex);

        [DllImport("user32.dll")]
        private static extern IntPtr WindowFromPoint(POINT point);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        private static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern IntPtr OpenInputDesktop(uint dwFlags, bool fInherit, uint dwDesiredAccess);

        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool CloseDesktop(IntPtr hDesktop);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool OpenProcessToken(IntPtr ProcessHandle, uint DesiredAccess, out IntPtr TokenHandle);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool GetTokenInformation(
            IntPtr TokenHandle,
            int TokenInformationClass,
            out int TokenInformation,
            int TokenInformationLength,
            out int ReturnLength);

        private struct ScancodeSpec
        {
            public ushort Scan;
            public bool Extended;

            public ScancodeSpec(ushort scan, bool extended)
            {
                Scan = scan;
                Extended = extended;
            }
        }

        private static readonly Dictionary<string, ScancodeSpec> KeyMap = BuildKeyMap();

        private static readonly object StateLock = new object();
        private static readonly object EmitLock = new object();

        private static readonly HashSet<uint> ExcludedPids = new HashSet<uint>();
        private static readonly HashSet<string> HeldButtons = new HashSet<string>();
        private static readonly Dictionary<string, ScancodeSpec> HeldKeys = new Dictionary<string, ScancodeSpec>();

        private static bool _dryRun = false;
        private static int _watchdogMs = 1500;
        private static long _currentEpoch = 0;
        private static bool _watchdogArmed = false;
        private static long _lastHeartbeatTicks = Stopwatch.GetTimestamp();
        private static volatile bool _running = true;

        private static bool _helperIsElevated = false;
        private static string _lastStatusState = "active";
        private static string _lastStatusReason = null;

        private static Dictionary<string, ScancodeSpec> BuildKeyMap()
        {
            var m = new Dictionary<string, ScancodeSpec>(StringComparer.Ordinal);
            // Digits row
            m.Add("Escape", new ScancodeSpec(0x01, false));
            m.Add("Digit1", new ScancodeSpec(0x02, false));
            m.Add("Digit2", new ScancodeSpec(0x03, false));
            m.Add("Digit3", new ScancodeSpec(0x04, false));
            m.Add("Digit4", new ScancodeSpec(0x05, false));
            m.Add("Digit5", new ScancodeSpec(0x06, false));
            m.Add("Digit6", new ScancodeSpec(0x07, false));
            m.Add("Digit7", new ScancodeSpec(0x08, false));
            m.Add("Digit8", new ScancodeSpec(0x09, false));
            m.Add("Digit9", new ScancodeSpec(0x0A, false));
            m.Add("Digit0", new ScancodeSpec(0x0B, false));
            m.Add("Minus", new ScancodeSpec(0x0C, false));
            m.Add("Equal", new ScancodeSpec(0x0D, false));
            m.Add("Backspace", new ScancodeSpec(0x0E, false));
            m.Add("Tab", new ScancodeSpec(0x0F, false));

            // Top letter row
            m.Add("KeyQ", new ScancodeSpec(0x10, false));
            m.Add("KeyW", new ScancodeSpec(0x11, false));
            m.Add("KeyE", new ScancodeSpec(0x12, false));
            m.Add("KeyR", new ScancodeSpec(0x13, false));
            m.Add("KeyT", new ScancodeSpec(0x14, false));
            m.Add("KeyY", new ScancodeSpec(0x15, false));
            m.Add("KeyU", new ScancodeSpec(0x16, false));
            m.Add("KeyI", new ScancodeSpec(0x17, false));
            m.Add("KeyO", new ScancodeSpec(0x18, false));
            m.Add("KeyP", new ScancodeSpec(0x19, false));
            m.Add("BracketLeft", new ScancodeSpec(0x1A, false));
            m.Add("BracketRight", new ScancodeSpec(0x1B, false));
            m.Add("Enter", new ScancodeSpec(0x1C, false));
            m.Add("ControlLeft", new ScancodeSpec(0x1D, false));

            // Middle letter row
            m.Add("KeyA", new ScancodeSpec(0x1E, false));
            m.Add("KeyS", new ScancodeSpec(0x1F, false));
            m.Add("KeyD", new ScancodeSpec(0x20, false));
            m.Add("KeyF", new ScancodeSpec(0x21, false));
            m.Add("KeyG", new ScancodeSpec(0x22, false));
            m.Add("KeyH", new ScancodeSpec(0x23, false));
            m.Add("KeyJ", new ScancodeSpec(0x24, false));
            m.Add("KeyK", new ScancodeSpec(0x25, false));
            m.Add("KeyL", new ScancodeSpec(0x26, false));
            m.Add("Semicolon", new ScancodeSpec(0x27, false));
            m.Add("Quote", new ScancodeSpec(0x28, false));
            m.Add("Backquote", new ScancodeSpec(0x29, false));
            m.Add("ShiftLeft", new ScancodeSpec(0x2A, false));
            m.Add("Backslash", new ScancodeSpec(0x2B, false));

            // Bottom letter row
            m.Add("KeyZ", new ScancodeSpec(0x2C, false));
            m.Add("KeyX", new ScancodeSpec(0x2D, false));
            m.Add("KeyC", new ScancodeSpec(0x2E, false));
            m.Add("KeyV", new ScancodeSpec(0x2F, false));
            m.Add("KeyB", new ScancodeSpec(0x30, false));
            m.Add("KeyN", new ScancodeSpec(0x31, false));
            m.Add("KeyM", new ScancodeSpec(0x32, false));
            m.Add("Comma", new ScancodeSpec(0x33, false));
            m.Add("Period", new ScancodeSpec(0x34, false));
            m.Add("Slash", new ScancodeSpec(0x35, false));
            m.Add("ShiftRight", new ScancodeSpec(0x36, false));
            m.Add("NumpadMultiply", new ScancodeSpec(0x37, false));
            m.Add("AltLeft", new ScancodeSpec(0x38, false));
            m.Add("Space", new ScancodeSpec(0x39, false));
            m.Add("CapsLock", new ScancodeSpec(0x3A, false));

            // Function keys
            m.Add("F1", new ScancodeSpec(0x3B, false));
            m.Add("F2", new ScancodeSpec(0x3C, false));
            m.Add("F3", new ScancodeSpec(0x3D, false));
            m.Add("F4", new ScancodeSpec(0x3E, false));
            m.Add("F5", new ScancodeSpec(0x3F, false));
            m.Add("F6", new ScancodeSpec(0x40, false));
            m.Add("F7", new ScancodeSpec(0x41, false));
            m.Add("F8", new ScancodeSpec(0x42, false));
            m.Add("F9", new ScancodeSpec(0x43, false));
            m.Add("F10", new ScancodeSpec(0x44, false));
            m.Add("NumLock", new ScancodeSpec(0x45, false));
            m.Add("ScrollLock", new ScancodeSpec(0x46, false));

            // Numpad
            m.Add("Numpad7", new ScancodeSpec(0x47, false));
            m.Add("Numpad8", new ScancodeSpec(0x48, false));
            m.Add("Numpad9", new ScancodeSpec(0x49, false));
            m.Add("NumpadSubtract", new ScancodeSpec(0x4A, false));
            m.Add("Numpad4", new ScancodeSpec(0x4B, false));
            m.Add("Numpad5", new ScancodeSpec(0x4C, false));
            m.Add("Numpad6", new ScancodeSpec(0x4D, false));
            m.Add("NumpadAdd", new ScancodeSpec(0x4E, false));
            m.Add("Numpad1", new ScancodeSpec(0x4F, false));
            m.Add("Numpad2", new ScancodeSpec(0x50, false));
            m.Add("Numpad3", new ScancodeSpec(0x51, false));
            m.Add("Numpad0", new ScancodeSpec(0x52, false));
            m.Add("NumpadDecimal", new ScancodeSpec(0x53, false));
            m.Add("F11", new ScancodeSpec(0x57, false));
            m.Add("F12", new ScancodeSpec(0x58, false));

            // Extended keys (0xE0 prefix -> KEYEVENTF_EXTENDEDKEY)
            m.Add("NumpadEnter", new ScancodeSpec(0x1C, true));
            m.Add("ControlRight", new ScancodeSpec(0x1D, true));
            m.Add("NumpadDivide", new ScancodeSpec(0x35, true));
            m.Add("PrintScreen", new ScancodeSpec(0x37, true));
            m.Add("AltRight", new ScancodeSpec(0x38, true));
            m.Add("Home", new ScancodeSpec(0x47, true));
            m.Add("ArrowUp", new ScancodeSpec(0x48, true));
            m.Add("PageUp", new ScancodeSpec(0x49, true));
            m.Add("ArrowLeft", new ScancodeSpec(0x4B, true));
            m.Add("ArrowRight", new ScancodeSpec(0x4D, true));
            m.Add("End", new ScancodeSpec(0x4F, true));
            m.Add("ArrowDown", new ScancodeSpec(0x50, true));
            m.Add("PageDown", new ScancodeSpec(0x51, true));
            m.Add("Insert", new ScancodeSpec(0x52, true));
            m.Add("Delete", new ScancodeSpec(0x53, true));
            m.Add("MetaLeft", new ScancodeSpec(0x5B, true));
            m.Add("MetaRight", new ScancodeSpec(0x5C, true));
            m.Add("ContextMenu", new ScancodeSpec(0x5D, true));

            return m;
        }

        private sealed class JsonValue
        {
            public string Str;
            public double Num;
            public bool Bool;
            public bool IsString;
            public bool IsNumber;
            public bool IsBool;
        }

        private static Dictionary<string, JsonValue> ParseFlatJson(string line)
        {
            var dict = new Dictionary<string, JsonValue>(StringComparer.Ordinal);
            if (string.IsNullOrEmpty(line)) return null;
            int idx = 0;
            int len = line.Length;

            SkipWs(line, ref idx, len);
            if (idx >= len || line[idx] != '{') return null;
            idx++;

            while (idx < len)
            {
                SkipWs(line, ref idx, len);
                if (idx >= len) return null;
                if (line[idx] == '}') return dict;

                if (line[idx] == ',')
                {
                    idx++;
                    SkipWs(line, ref idx, len);
                }
                if (idx >= len || line[idx] == '}') return dict;
                if (line[idx] != '"') return null;

                string key;
                if (!TryReadJsonString(line, ref idx, len, out key)) return null;

                SkipWs(line, ref idx, len);
                if (idx >= len || line[idx] != ':') return null;
                idx++;
                SkipWs(line, ref idx, len);
                if (idx >= len) return null;

                char ch = line[idx];
                if (ch == '"')
                {
                    string sVal;
                    if (!TryReadJsonString(line, ref idx, len, out sVal)) return null;
                    dict[key] = new JsonValue { Str = sVal, IsString = true };
                }
                else if (ch == 't' && idx + 4 <= len && line.Substring(idx, 4) == "true")
                {
                    idx += 4;
                    dict[key] = new JsonValue { Bool = true, IsBool = true };
                }
                else if (ch == 'f' && idx + 5 <= len && line.Substring(idx, 5) == "false")
                {
                    idx += 5;
                    dict[key] = new JsonValue { Bool = false, IsBool = true };
                }
                else if (ch == 'n' && idx + 4 <= len && line.Substring(idx, 4) == "null")
                {
                    idx += 4;
                    dict[key] = new JsonValue();
                }
                else if (ch == '-' || (ch >= '0' && ch <= '9'))
                {
                    int start = idx;
                    if (ch == '-') idx++;
                    while (idx < len)
                    {
                        char nch = line[idx];
                        if ((nch >= '0' && nch <= '9') || nch == '.' || nch == 'e' || nch == 'E' || nch == '+' || nch == '-')
                        {
                            idx++;
                        }
                        else
                        {
                            break;
                        }
                    }
                    double dVal;
                    if (!double.TryParse(line.Substring(start, idx - start), NumberStyles.Float, CultureInfo.InvariantCulture, out dVal))
                    {
                        return null;
                    }
                    dict[key] = new JsonValue { Num = dVal, IsNumber = true };
                }
                else
                {
                    return null;
                }
            }
            return null;
        }

        private static void SkipWs(string s, ref int idx, int len)
        {
            while (idx < len)
            {
                char c = s[idx];
                if (c == ' ' || c == '\t' || c == '\r' || c == '\n') idx++;
                else break;
            }
        }

        private static bool TryReadJsonString(string s, ref int idx, int len, out string result)
        {
            result = null;
            if (idx >= len || s[idx] != '"') return false;
            idx++;
            var sb = new StringBuilder();
            while (idx < len)
            {
                char c = s[idx++];
                if (c == '"')
                {
                    result = sb.ToString();
                    return true;
                }
                if (c == '\\')
                {
                    if (idx >= len) return false;
                    char esc = s[idx++];
                    switch (esc)
                    {
                        case '"': sb.Append('"'); break;
                        case '\\': sb.Append('\\'); break;
                        case '/': sb.Append('/'); break;
                        case 'b': sb.Append('\b'); break;
                        case 'f': sb.Append('\f'); break;
                        case 'n': sb.Append('\n'); break;
                        case 'r': sb.Append('\r'); break;
                        case 't': sb.Append('\t'); break;
                        case 'u':
                            if (idx + 4 > len) return false;
                            ushort codeUnit;
                            if (!ushort.TryParse(s.Substring(idx, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out codeUnit))
                            {
                                return false;
                            }
                            idx += 4;
                            sb.Append((char)codeUnit);
                            break;
                        default:
                            return false;
                    }
                }
                else
                {
                    sb.Append(c);
                }
            }
            return false;
        }

        private static string EscapeJson(string raw)
        {
            if (raw == null) return "null";
            var sb = new StringBuilder(raw.Length + 8);
            sb.Append('"');
            for (int i = 0; i < raw.Length; i++)
            {
                char c = raw[i];
                switch (c)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < 0x20) sb.AppendFormat("\\u{0:X4}", (int)c);
                        else sb.Append(c);
                        break;
                }
            }
            sb.Append('"');
            return sb.ToString();
        }

        private static void EmitJson(string jsonLine)
        {
            lock (EmitLock)
            {
                Console.Out.WriteLine(jsonLine);
                Console.Out.Flush();
            }
        }

        private static bool IsProcessElevated(IntPtr hProcess)
        {
            IntPtr token;
            if (!OpenProcessToken(hProcess, TOKEN_QUERY, out token)) return false;
            try
            {
                int elev;
                int retLen;
                if (GetTokenInformation(token, TokenElevation, out elev, sizeof(int), out retLen))
                {
                    return elev != 0;
                }
                return false;
            }
            finally
            {
                CloseHandle(token);
            }
        }

        private static bool IsSelfExcludedPidForPoint(int px, int py)
        {
            if (_dryRun || ExcludedPids.Count == 0) return false;
            var pt = new POINT { x = px, y = py };
            IntPtr hwnd = WindowFromPoint(pt);
            if (hwnd == IntPtr.Zero) return false;
            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            return pid != 0 && ExcludedPids.Contains(pid);
        }

        private static bool IsSelfExcludedPidForCursor()
        {
            if (_dryRun || ExcludedPids.Count == 0) return false;
            POINT pt;
            if (!GetCursorPos(out pt)) return false;
            IntPtr hwnd = WindowFromPoint(pt);
            if (hwnd == IntPtr.Zero) return false;
            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            return pid != 0 && ExcludedPids.Contains(pid);
        }

        private static bool IsSelfExcludedPidForForeground()
        {
            if (_dryRun || ExcludedPids.Count == 0) return false;
            IntPtr hwnd = GetForegroundWindow();
            if (hwnd == IntPtr.Zero) return false;
            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            return pid != 0 && ExcludedPids.Contains(pid);
        }

        private static void UpdateDesktopAndUipiStatus(bool sendInputReturnedZero)
        {
            if (_dryRun) return;

            string nextState = "active";
            string nextReason = null;

            IntPtr desk = OpenInputDesktop(0, false, DESKTOP_READOBJECTS);
            if (desk == IntPtr.Zero)
            {
                nextState = "paused";
                nextReason = "SECURE_DESKTOP";
            }
            else
            {
                CloseDesktop(desk);
                if (sendInputReturnedZero)
                {
                    nextState = "paused";
                    nextReason = "UIPI_ELEVATED_WINDOW";
                }
                else
                {
                    IntPtr fg = GetForegroundWindow();
                    if (fg != IntPtr.Zero)
                    {
                        uint fgPid;
                        GetWindowThreadProcessId(fg, out fgPid);
                        if (fgPid != 0 && !_helperIsElevated)
                        {
                            IntPtr hProc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, fgPid);
                            if (hProc == IntPtr.Zero)
                            {
                                int err = Marshal.GetLastWin32Error();
                                if (err == 5)
                                {
                                    nextState = "paused";
                                    nextReason = "UIPI_ELEVATED_WINDOW";
                                }
                            }
                            else
                            {
                                try
                                {
                                    if (IsProcessElevated(hProc))
                                    {
                                        nextState = "paused";
                                        nextReason = "UIPI_ELEVATED_WINDOW";
                                    }
                                }
                                finally
                                {
                                    CloseHandle(hProc);
                                }
                            }
                        }
                    }
                }
            }

            if (nextState != _lastStatusState || nextReason != _lastStatusReason)
            {
                _lastStatusState = nextState;
                _lastStatusReason = nextReason;
                if (nextReason != null)
                {
                    EmitJson(string.Format(
                        CultureInfo.InvariantCulture,
                        "{{\"type\":\"status\",\"state\":{0},\"reason\":{1}}}",
                        EscapeJson(nextState),
                        EscapeJson(nextReason)));
                }
                else
                {
                    EmitJson(string.Format(
                        CultureInfo.InvariantCulture,
                        "{{\"type\":\"status\",\"state\":{0}}}",
                        EscapeJson(nextState)));
                }
            }
        }

        private static bool DispatchInputs(INPUT[] inputs)
        {
            if (inputs == null || inputs.Length == 0) return true;
            if (_dryRun) return true;
            int cb = Marshal.SizeOf(typeof(INPUT));
            uint sent = SendInput((uint)inputs.Length, inputs, cb);
            if (sent == 0)
            {
                UpdateDesktopAndUipiStatus(true);
                return false;
            }
            return true;
        }

        private static INPUT MakeMouseButtonInput(string b, bool down)
        {
            var inp = new INPUT();
            inp.type = INPUT_MOUSE;
            uint flags = 0;
            uint mouseData = 0;
            switch (b)
            {
                case "l":
                    flags = down ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP;
                    break;
                case "r":
                    flags = down ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_RIGHTUP;
                    break;
                case "m":
                    flags = down ? MOUSEEVENTF_MIDDLEDOWN : MOUSEEVENTF_MIDDLEUP;
                    break;
                case "x1":
                    flags = down ? MOUSEEVENTF_XDOWN : MOUSEEVENTF_XUP;
                    mouseData = XBUTTON1;
                    break;
                case "x2":
                    flags = down ? MOUSEEVENTF_XDOWN : MOUSEEVENTF_XUP;
                    mouseData = XBUTTON2;
                    break;
            }
            inp.u.mi.dwFlags = flags;
            inp.u.mi.mouseData = mouseData;
            return inp;
        }

        private static INPUT MakeKeyScanInput(ScancodeSpec spec, bool down)
        {
            var inp = new INPUT();
            inp.type = INPUT_KEYBOARD;
            uint flags = KEYEVENTF_SCANCODE;
            if (spec.Extended) flags |= KEYEVENTF_EXTENDEDKEY;
            if (!down) flags |= KEYEVENTF_KEYUP;
            inp.u.ki.wVk = 0;
            inp.u.ki.wScan = spec.Scan;
            inp.u.ki.dwFlags = flags;
            return inp;
        }

        private static int ReleaseAllLocked(string reason)
        {
            var releaseBatch = new List<INPUT>();
            int count = HeldButtons.Count + HeldKeys.Count;

            foreach (string btn in HeldButtons)
            {
                releaseBatch.Add(MakeMouseButtonInput(btn, false));
            }
            HeldButtons.Clear();

            foreach (KeyValuePair<string, ScancodeSpec> kv in HeldKeys)
            {
                releaseBatch.Add(MakeKeyScanInput(kv.Value, false));
            }
            HeldKeys.Clear();

            if (releaseBatch.Count > 0 && !_dryRun)
            {
                int cb = Marshal.SizeOf(typeof(INPUT));
                SendInput((uint)releaseBatch.Count, releaseBatch.ToArray(), cb);
            }
            return count;
        }

        private static double ElapsedSinceLastHbMs()
        {
            long deltaTicks = Stopwatch.GetTimestamp() - _lastHeartbeatTicks;
            return (deltaTicks * 1000.0) / Stopwatch.Frequency;
        }

        private static void WatchdogLoop()
        {
            while (_running)
            {
                Thread.Sleep(50);
                if (!_running) break;
                int? releasedToEmit = null;
                lock (StateLock)
                {
                    if ((_watchdogArmed || HeldButtons.Count > 0 || HeldKeys.Count > 0) &&
                        ElapsedSinceLastHbMs() > _watchdogMs)
                    {
                        int released = ReleaseAllLocked("HEARTBEAT_TIMEOUT");
                        _watchdogArmed = false;
                        releasedToEmit = released;
                    }
                }
                if (releasedToEmit.HasValue)
                {
                    EmitJson(string.Format(
                        CultureInfo.InvariantCulture,
                        "{{\"type\":\"watchdog\",\"reason\":\"HEARTBEAT_TIMEOUT\",\"released\":{0},\"e\":{1}}}",
                        releasedToEmit.Value,
                        _currentEpoch));
                }
            }
        }

        private static void NormalizeVirtualCoords(int px, int py, out int normX, out int normY)
        {
            int vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
            int vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
            int vw = Math.Max(1, GetSystemMetrics(SM_CXVIRTUALSCREEN));
            int vh = Math.Max(1, GetSystemMetrics(SM_CYVIRTUALSCREEN));

            double rx = ((double)(px - vx) * 65535.0) / Math.Max(1, vw - 1);
            double ry = ((double)(py - vy) * 65535.0) / Math.Max(1, vh - 1);

            normX = (int)Math.Round(Math.Max(0.0, Math.Min(65535.0, rx)));
            normY = (int)Math.Round(Math.Max(0.0, Math.Min(65535.0, ry)));
        }

        private static bool GetOptLong(Dictionary<string, JsonValue> msg, string key, out long val)
        {
            val = 0;
            JsonValue jv;
            if (!msg.TryGetValue(key, out jv) || !jv.IsNumber) return false;
            val = (long)Math.Round(jv.Num);
            return true;
        }

        private static bool GetOptDouble(Dictionary<string, JsonValue> msg, string key, out double val)
        {
            val = 0;
            JsonValue jv;
            if (!msg.TryGetValue(key, out jv) || !jv.IsNumber) return false;
            val = jv.Num;
            return true;
        }

        private static string GetOptString(Dictionary<string, JsonValue> msg, string key)
        {
            JsonValue jv;
            if (!msg.TryGetValue(key, out jv) || !jv.IsString) return null;
            return jv.Str;
        }

        private static bool GetOptBool(Dictionary<string, JsonValue> msg, string key, out bool val)
        {
            val = false;
            JsonValue jv;
            if (!msg.TryGetValue(key, out jv) || !jv.IsBool) return false;
            val = jv.Bool;
            return true;
        }

        private static void ProcessCommandLine(string line)
        {
            if (string.IsNullOrWhiteSpace(line)) return;
            Dictionary<string, JsonValue> msg = ParseFlatJson(line);
            if (msg == null) return;

            string op = GetOptString(msg, "op");
            if (string.IsNullOrEmpty(op)) return;

            long seqNum;
            bool hasSeqNum = GetOptLong(msg, "s", out seqNum);
            if (!hasSeqNum) hasSeqNum = GetOptLong(msg, "seq", out seqNum);
            string seqSuffix = hasSeqNum
                ? string.Format(CultureInfo.InvariantCulture, ",\"s\":{0}", seqNum)
                : "";

            if (op == "epoch")
            {
                long nextEpoch;
                if (!GetOptLong(msg, "e", out nextEpoch) || nextEpoch < 0)
                {
                    EmitJson(string.Format(CultureInfo.InvariantCulture, "{{\"type\":\"dropped\",\"reason\":\"INVALID_EPOCH\"{0}}}", seqSuffix));
                    return;
                }
                int released = 0;
                lock (StateLock)
                {
                    if (nextEpoch < _currentEpoch)
                    {
                        EmitJson(string.Format(
                            CultureInfo.InvariantCulture,
                            "{{\"type\":\"dropped\",\"reason\":\"STALE_EPOCH\",\"e\":{0},\"currentEpoch\":{1}{2}}}",
                            nextEpoch,
                            _currentEpoch,
                            seqSuffix));
                        return;
                    }
                    if (nextEpoch != _currentEpoch)
                    {
                        released = ReleaseAllLocked("EPOCH_CHANGE");
                        _currentEpoch = nextEpoch;
                    }
                    _lastHeartbeatTicks = Stopwatch.GetTimestamp();
                    _watchdogArmed = _currentEpoch > 0;
                }
                EmitJson(string.Format(
                    CultureInfo.InvariantCulture,
                    "{{\"type\":\"epoch_ack\",\"e\":{0},\"released\":{1}{2}}}",
                    nextEpoch,
                    released,
                    seqSuffix));
                return;
            }

            if (op == "relall")
            {
                int released;
                lock (StateLock)
                {
                    released = ReleaseAllLocked("RELALL_CMD");
                }
                EmitJson(string.Format(
                    CultureInfo.InvariantCulture,
                    "{{\"type\":\"relall_ack\",\"released\":{0},\"e\":{1}{2}}}",
                    released,
                    _currentEpoch,
                    seqSuffix));
                return;
            }

            if (op == "hb")
            {
                lock (StateLock)
                {
                    _lastHeartbeatTicks = Stopwatch.GetTimestamp();
                    if (_currentEpoch > 0) _watchdogArmed = true;
                }
                UpdateDesktopAndUipiStatus(false);
                if (_dryRun || hasSeqNum)
                {
                    EmitJson(string.Format(
                        CultureInfo.InvariantCulture,
                        "{{\"type\":\"ack\",\"op\":\"hb\",\"e\":{0}{1}}}",
                        _currentEpoch,
                        seqSuffix));
                }
                return;
            }

            // All input injection commands require an active positive epoch matching msg.e
            long msgEpoch;
            if (!GetOptLong(msg, "e", out msgEpoch) || msgEpoch <= 0 || msgEpoch != _currentEpoch)
            {
                EmitJson(string.Format(
                    CultureInfo.InvariantCulture,
                    "{{\"type\":\"dropped\",\"reason\":\"STALE_EPOCH\",\"e\":{0},\"currentEpoch\":{1}{2}}}",
                    msgEpoch,
                    _currentEpoch,
                    seqSuffix));
                return;
            }

            if (op == "mv")
            {
                double pxD;
                double pyD;
                int px;
                int py;
                if (GetOptDouble(msg, "px", out pxD) && GetOptDouble(msg, "py", out pyD))
                {
                    px = (int)Math.Round(pxD);
                    py = (int)Math.Round(pyD);
                }
                else
                {
                    double nxD;
                    double nyD;
                    if (!GetOptDouble(msg, "x", out nxD) || !GetOptDouble(msg, "y", out nyD))
                    {
                        return;
                    }
                    int vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
                    int vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
                    int vw = Math.Max(1, GetSystemMetrics(SM_CXVIRTUALSCREEN));
                    int vh = Math.Max(1, GetSystemMetrics(SM_CYVIRTUALSCREEN));
                    px = vx + (int)Math.Round(Math.Max(0.0, Math.Min(1.0, nxD)) * Math.Max(1, vw - 1));
                    py = vy + (int)Math.Round(Math.Max(0.0, Math.Min(1.0, nyD)) * Math.Max(1, vh - 1));
                }

                if (IsSelfExcludedPidForPoint(px, py))
                {
                    EmitJson(string.Format(CultureInfo.InvariantCulture, "{{\"type\":\"dropped\",\"reason\":\"TARGET_IS_CYBERSHIELD_WINDOW\"{0}}}", seqSuffix));
                    return;
                }

                int normX;
                int normY;
                NormalizeVirtualCoords(px, py, out normX, out normY);

                var inp = new INPUT();
                inp.type = INPUT_MOUSE;
                inp.u.mi.dx = normX;
                inp.u.mi.dy = normY;
                inp.u.mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;
                DispatchInputs(new[] { inp });

                if (_dryRun)
                {
                    EmitJson(string.Format(
                        CultureInfo.InvariantCulture,
                        "{{\"type\":\"ack\",\"op\":\"mv\",\"px\":{0},\"py\":{1},\"normX\":{2},\"normY\":{3},\"e\":{4}{5}}}",
                        px,
                        py,
                        normX,
                        normY,
                        _currentEpoch,
                        seqSuffix));
                }
                return;
            }

            if (op == "btn")
            {
                string b = GetOptString(msg, "b");
                bool dn;
                if (string.IsNullOrEmpty(b) || !GetOptBool(msg, "dn", out dn)) return;
                if (b != "l" && b != "r" && b != "m" && b != "x1" && b != "x2") return;

                double pxD = 0;
                double pyD = 0;
                bool hasCoords = GetOptDouble(msg, "px", out pxD) && GetOptDouble(msg, "py", out pyD);

                if (dn)
                {
                    bool excluded = hasCoords
                        ? IsSelfExcludedPidForPoint((int)Math.Round(pxD), (int)Math.Round(pyD))
                        : IsSelfExcludedPidForCursor();
                    if (excluded)
                    {
                        EmitJson(string.Format(CultureInfo.InvariantCulture, "{{\"type\":\"dropped\",\"reason\":\"TARGET_IS_CYBERSHIELD_WINDOW\"{0}}}", seqSuffix));
                        return;
                    }
                }

                lock (StateLock)
                {
                    if (dn) HeldButtons.Add(b);
                    else HeldButtons.Remove(b);
                }

                DispatchInputs(new[] { MakeMouseButtonInput(b, dn) });

                if (_dryRun)
                {
                    EmitJson(string.Format(
                        CultureInfo.InvariantCulture,
                        "{{\"type\":\"ack\",\"op\":\"btn\",\"b\":{0},\"dn\":{1},\"e\":{2}{3}}}",
                        EscapeJson(b),
                        dn ? "true" : "false",
                        _currentEpoch,
                        seqSuffix));
                }
                return;
            }

            if (op == "wh")
            {
                double dxD = 0;
                double dyD = 0;
                GetOptDouble(msg, "dx", out dxD);
                GetOptDouble(msg, "dy", out dyD);
                int dx = (int)Math.Round(dxD);
                int dy = (int)Math.Round(dyD);

                double pxD = 0;
                double pyD = 0;
                bool excluded = (GetOptDouble(msg, "px", out pxD) && GetOptDouble(msg, "py", out pyD))
                    ? IsSelfExcludedPidForPoint((int)Math.Round(pxD), (int)Math.Round(pyD))
                    : IsSelfExcludedPidForCursor();
                if (excluded)
                {
                    EmitJson(string.Format(CultureInfo.InvariantCulture, "{{\"type\":\"dropped\",\"reason\":\"TARGET_IS_CYBERSHIELD_WINDOW\"{0}}}", seqSuffix));
                    return;
                }

                var list = new List<INPUT>();
                if (dy != 0)
                {
                    var v = new INPUT();
                    v.type = INPUT_MOUSE;
                    v.u.mi.dwFlags = MOUSEEVENTF_WHEEL;
                    v.u.mi.mouseData = unchecked((uint)dy);
                    list.Add(v);
                }
                if (dx != 0)
                {
                    var h = new INPUT();
                    h.type = INPUT_MOUSE;
                    h.u.mi.dwFlags = MOUSEEVENTF_HWHEEL;
                    h.u.mi.mouseData = unchecked((uint)dx);
                    list.Add(h);
                }
                DispatchInputs(list.ToArray());

                if (_dryRun)
                {
                    EmitJson(string.Format(
                        CultureInfo.InvariantCulture,
                        "{{\"type\":\"ack\",\"op\":\"wh\",\"dx\":{0},\"dy\":{1},\"e\":{2}{3}}}",
                        dx,
                        dy,
                        _currentEpoch,
                        seqSuffix));
                }
                return;
            }

            if (op == "key")
            {
                string code = GetOptString(msg, "code");
                bool dn;
                if (string.IsNullOrEmpty(code) || !GetOptBool(msg, "dn", out dn)) return;

                ScancodeSpec spec;
                if (!KeyMap.TryGetValue(code, out spec))
                {
                    EmitJson(string.Format(
                        CultureInfo.InvariantCulture,
                        "{{\"type\":\"dropped\",\"reason\":\"UNKNOWN_KEY_CODE\",\"code\":{0}{1}}}",
                        EscapeJson(code),
                        seqSuffix));
                    return;
                }

                if (dn && IsSelfExcludedPidForForeground())
                {
                    EmitJson(string.Format(CultureInfo.InvariantCulture, "{{\"type\":\"dropped\",\"reason\":\"TARGET_IS_CYBERSHIELD_WINDOW\"{0}}}", seqSuffix));
                    return;
                }

                lock (StateLock)
                {
                    bool ctrlHeld = HeldKeys.ContainsKey("ControlLeft") || HeldKeys.ContainsKey("ControlRight");
                    bool altHeld = HeldKeys.ContainsKey("AltLeft") || HeldKeys.ContainsKey("AltRight");
                    if (dn && code == "Delete" && ctrlHeld && altHeld)
                    {
                        EmitJson(string.Format(
                            CultureInfo.InvariantCulture,
                            "{{\"type\":\"dropped\",\"reason\":\"SAS_CTRL_ALT_DEL_BLOCKED\"{0}}}",
                            seqSuffix));
                        return;
                    }

                    if (dn) HeldKeys[code] = spec;
                    else HeldKeys.Remove(code);
                }

                DispatchInputs(new[] { MakeKeyScanInput(spec, dn) });

                if (_dryRun)
                {
                    EmitJson(string.Format(
                        CultureInfo.InvariantCulture,
                        "{{\"type\":\"ack\",\"op\":\"key\",\"code\":{0},\"dn\":{1},\"scan\":{2},\"extended\":{3},\"e\":{4}{5}}}",
                        EscapeJson(code),
                        dn ? "true" : "false",
                        spec.Scan,
                        spec.Extended ? "true" : "false",
                        _currentEpoch,
                        seqSuffix));
                }
                return;
            }

            if (op == "txt")
            {
                string text = GetOptString(msg, "s");
                if (string.IsNullOrEmpty(text)) return;
                if (text.Length > 64) text = text.Substring(0, 64);

                long txtSeq;
                bool hasTxtSeq = GetOptLong(msg, "seq", out txtSeq);
                string txtSeqSuffix = hasTxtSeq
                    ? string.Format(CultureInfo.InvariantCulture, ",\"s\":{0}", txtSeq)
                    : "";

                if (IsSelfExcludedPidForForeground())
                {
                    EmitJson(string.Format(CultureInfo.InvariantCulture, "{{\"type\":\"dropped\",\"reason\":\"TARGET_IS_CYBERSHIELD_WINDOW\"{0}}}", txtSeqSuffix));
                    return;
                }

                var batch = new List<INPUT>(text.Length * 2);
                for (int i = 0; i < text.Length; i++)
                {
                    ushort unit = (ushort)text[i];
                    var down = new INPUT();
                    down.type = INPUT_KEYBOARD;
                    down.u.ki.wVk = 0;
                    down.u.ki.wScan = unit;
                    down.u.ki.dwFlags = KEYEVENTF_UNICODE;
                    batch.Add(down);

                    var up = new INPUT();
                    up.type = INPUT_KEYBOARD;
                    up.u.ki.wVk = 0;
                    up.u.ki.wScan = unit;
                    up.u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
                    batch.Add(up);
                }

                DispatchInputs(batch.ToArray());

                if (_dryRun)
                {
                    EmitJson(string.Format(
                        CultureInfo.InvariantCulture,
                        "{{\"type\":\"ack\",\"op\":\"txt\",\"len\":{0},\"e\":{1}{2}}}",
                        text.Length,
                        _currentEpoch,
                        txtSeqSuffix));
                }
            }
        }

        private static string FormatUintArrayJson(HashSet<uint> pids)
        {
            var sb = new StringBuilder();
            sb.Append('[');
            bool first = true;
            foreach (uint p in pids)
            {
                if (!first) sb.Append(',');
                sb.Append(p.ToString(CultureInfo.InvariantCulture));
                first = false;
            }
            sb.Append(']');
            return sb.ToString();
        }

        public static int Main(string[] args)
        {
            Console.InputEncoding = Encoding.UTF8;
            Console.OutputEncoding = Encoding.UTF8;

            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i];
                if (a == "--dry-run")
                {
                    _dryRun = true;
                }
                else if (a == "--exclude-pid" && i + 1 < args.Length)
                {
                    string[] parts = args[++i].Split(',');
                    foreach (string part in parts)
                    {
                        uint pid;
                        if (uint.TryParse(part.Trim(), NumberStyles.Integer, CultureInfo.InvariantCulture, out pid) && pid > 0)
                        {
                            ExcludedPids.Add(pid);
                        }
                    }
                }
                else if (a == "--watchdog-ms" && i + 1 < args.Length)
                {
                    int w;
                    if (int.TryParse(args[++i], NumberStyles.Integer, CultureInfo.InvariantCulture, out w))
                    {
                        _watchdogMs = Math.Max(200, Math.Min(5000, w));
                    }
                }
            }

            try
            {
                using (Process self = Process.GetCurrentProcess())
                {
                    _helperIsElevated = IsProcessElevated(self.Handle);
                }
            }
            catch
            {
                _helperIsElevated = false;
            }

            var wdThread = new Thread(WatchdogLoop);
            wdThread.IsBackground = true;
            wdThread.Start();

            int inputStructSize = Marshal.SizeOf(typeof(INPUT));
            EmitJson(string.Format(
                CultureInfo.InvariantCulture,
                "{{\"type\":\"ready\",\"pid\":{0},\"dryRun\":{1},\"dpiAware\":\"PerMonitorV2\",\"inputStructSize\":{2},\"watchdogMs\":{3},\"excludedPids\":{4}}}",
                Process.GetCurrentProcess().Id,
                _dryRun ? "true" : "false",
                inputStructSize,
                _watchdogMs,
                FormatUintArrayJson(ExcludedPids)));

            try
            {
                string line;
                while ((line = Console.In.ReadLine()) != null)
                {
                    ProcessCommandLine(line);
                }
            }
            finally
            {
                _running = false;
                lock (StateLock)
                {
                    ReleaseAllLocked("STDIN_EOF");
                }
            }

            return 0;
        }
    }
}
