'use strict';
const { execFile } = require('node:child_process');

// Windows only: if File Explorer already shows this folder (a window, or a tab of the Windows 11 Explorer), bring it to the front and resolve
// true; resolve false when there is none (or on another system), and the caller opens the folder as usual. The path travels in an
// environment variable, never inside the script text.
const SCRIPT = `
$p = $env:MOVIE_ARCHIVE_FOLDER.TrimEnd('\\')
$hit = $null
foreach ($w in (New-Object -ComObject Shell.Application).Windows()) {
  try { $f = $w.Document.Folder.Self.Path } catch { continue }
  if ($f -and $f.TrimEnd('\\') -ieq $p) { $hit = $w; break }
}
if (-not $hit) { exit 1 }
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class MaWin{[DllImport("user32.dll")]public static extern bool ShowWindowAsync(IntPtr h,int c);[DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr h);[DllImport("user32.dll")]public static extern bool IsIconic(IntPtr h);}'
$h = [IntPtr]$hit.HWND
if ([MaWin]::IsIconic($h)) { [MaWin]::ShowWindowAsync($h, 9) | Out-Null }
[MaWin]::SetForegroundWindow($h) | Out-Null
try {
  Add-Type -AssemblyName UIAutomationClient
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($h)
  $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
  $name = Split-Path $p -Leaf
  foreach ($t in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)) {
    if ($t.Current.Name -eq $name) { $t.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select(); break }
  }
} catch {}
exit 0
`;

function focusFolderWindow(dir, { platform = process.platform, run = execFile } = {}) {
  if (platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    // -EncodedCommand (UTF-16LE base64): the script has quotes in it, which command-line quoting would mangle
    run('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')],
      { windowsHide: true, timeout: 8000, env: { ...process.env, MOVIE_ARCHIVE_FOLDER: dir } },
      (err) => resolve(!err));
  });
}

module.exports = { focusFolderWindow };
