import { spawn } from 'node:child_process';
import path from 'node:path';

const PREFIX = 'win-dpapi:v1:';
const MAX_BYTES = 32768;
const POWERSHELL = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe',
);

// Only static code is placed in the command line. Secrets travel through stdin,
// using base64 to preserve Unicode and whitespace without shell interpolation.
const setup = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$inputBytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())
$entropy = [Text.Encoding]::UTF8.GetBytes('dsh-usage-panel-pro/credentials/v1')
`;
const protectScript = `${setup}
$result = [Security.Cryptography.ProtectedData]::Protect($inputBytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($result))
`;
const unprotectScript = `${setup}
$result = [Security.Cryptography.ProtectedData]::Unprotect($inputBytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($result))
`;

function runProtection(script, input) {
  if (process.platform !== 'win32') {
    return Promise.reject(new Error('自动续期凭据的加密保存当前仅支持 Windows；仍可手填 access token'));
  }
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(POWERSHELL, [
        '-NoLogo', '-NoProfile', '-NonInteractive',
        '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
      ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch {
      reject(new Error('Windows 凭据保护操作失败，请在当前 Windows 账户重新填写凭据'));
      return;
    }
    const chunks = [];
    let size = 0;
    let failed = false;
    const fail = () => {
      if (failed) return;
      failed = true;
      clearTimeout(timer);
      child.kill();
      reject(new Error('Windows 凭据保护操作失败，请在当前 Windows 账户重新填写凭据'));
    };
    const timer = setTimeout(fail, 10000);
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.stderr.resume(); // Never include PowerShell output or secrets in errors.
    child.stdout.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BYTES * 4) fail();
      else chunks.push(chunk);
    });
    child.on('close', (code) => {
      if (failed) return;
      clearTimeout(timer);
      if (code !== 0) {
        fail();
        return;
      }
      const output = Buffer.concat(chunks).toString('ascii').trim();
      if (!output || !/^[A-Za-z0-9+/]+={0,2}$/.test(output)) {
        fail();
        return;
      }
      resolve(output);
    });
    child.stdin.end(input);
  });
}

export async function protectPassword(secret) {
  if (typeof secret !== 'string') throw new Error('凭据必须是字符串');
  if (!secret) return '';
  if (Buffer.byteLength(secret, 'utf8') > MAX_BYTES) throw new Error('凭据过长');
  return PREFIX + await runProtection(protectScript, Buffer.from(secret, 'utf8').toString('base64'));
}

export async function unprotectPassword(ciphertext) {
  if (!ciphertext) return '';
  if (typeof ciphertext !== 'string' || !ciphertext.startsWith(PREFIX)) {
    throw new Error('保存的凭据格式不支持，请重新填写');
  }
  const payload = ciphertext.slice(PREFIX.length);
  if (payload.length > MAX_BYTES * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) {
    throw new Error('保存的凭据格式异常，请重新填写');
  }
  const result = await runProtection(unprotectScript, payload);
  return Buffer.from(result, 'base64').toString('utf8');
}
