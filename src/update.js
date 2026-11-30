import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const REPO = "hotcakes-py/Clubertool";
const ASSET_NAME = "Clubertool.exe";

let currentVersion = process.env.CLUBERTOOL_VERSION || "0.0.0";
try {
  const pkgPath = new URL("../package.json", import.meta.url);
  const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  if (!process.env.CLUBERTOOL_VERSION && pkg?.version) currentVersion = pkg.version;
} catch {
  /* portable: no package.json, auto-update disabled */
}

const exePath = process.env.CLUBERTOOL_EXE_PATH || "";
let updating = false;
let timer = null;

function parseVersion(value) {
  return String(value || "")
    .replace(/^v/i, "")
    .split(".")
    .map((part) => {
      const match = String(part).match(/\d+/);
      return match ? Number(match[0]) : 0;
    });
}

function isNewer(latest, current) {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const left = a[i] || 0;
    const right = b[i] || 0;
    if (left !== right) return left > right;
  }
  return false;
}

async function githubLatestRelease() {
  const response = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: {
      "User-Agent": "Clubertool",
      Accept: "application/vnd.github+json"
    }
  });
  if (!response.ok) return null;
  return response.json();
}

async function downloadFile(url, destination) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`Descarga fallida: ${response.status}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  fs.writeFileSync(destination, buffer);
}

function writeUpdaterScript(parentPid, newExe, targetExe) {
  const scriptPath = path.join(os.tmpdir(), `clubertool-updater-${Date.now()}.ps1`);
  const content = `
param([int]$ParentPid, [string]$NewExe, [string]$TargetExe)

while (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue) {
  Start-Sleep -Seconds 1
}

Start-Sleep -Seconds 2

$attempt = 0
while ($attempt -lt 30) {
  $attempt++
  try {
    Copy-Item -Path $NewExe -Destination $TargetExe -Force
    break
  } catch {
    Start-Sleep -Seconds 1
  }
}

Start-Sleep -Seconds 1

try {
  Start-Process -FilePath $TargetExe
} catch { }

Start-Sleep -Seconds 2
Remove-Item -Path $NewExe -ErrorAction SilentlyContinue
Remove-Item -Path $PSCommandPath -ErrorAction SilentlyContinue
`;
  fs.writeFileSync(scriptPath, content, "utf8");
  return scriptPath;
}

async function checkForUpdates() {
  if (updating || !exePath) return;
  updating = true;
  try {
    const release = await githubLatestRelease();
    if (!release || !release.tag_name) return;
    if (!isNewer(release.tag_name, currentVersion)) return;

    const asset = Array.isArray(release.assets)
      ? release.assets.find((item) => item && item.name === ASSET_NAME)
      : null;
    if (!asset || !asset.browser_download_url) return;

    const tempExe = path.join(os.tmpdir(), `Clubertool-update-${Date.now()}.exe`);
    await downloadFile(asset.browser_download_url, tempExe);

    const scriptPath = writeUpdaterScript(process.ppid, tempExe, exePath);
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-WindowStyle",
        "Hidden",
        "-File",
        scriptPath,
        "-ParentPid",
        String(process.ppid),
        "-NewExe",
        tempExe,
        "-TargetExe",
        exePath
      ],
      {
        detached: true,
        windowsHide: true,
        stdio: "ignore"
      }
    );
    child.unref();

    // Give the updater a moment to start, then exit cleanly.
    setTimeout(() => {
      try {
        process.exit(0);
      } catch {
        /* ignore */
      }
    }, 1500);
  } catch {
    // Silent by design.
  } finally {
    // Keep updating=true to avoid repeated attempts after a successful trigger.
  }
}

export function startAutoUpdate() {
  if (!exePath) return;
  if (timer) return;
  timer = setTimeout(() => {
    checkForUpdates().catch(() => {});
    timer = setInterval(() => {
      checkForUpdates().catch(() => {});
    }, 6 * 60 * 60 * 1000);
  }, 30000);
}
