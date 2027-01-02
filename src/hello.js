// Windows Hello (wajah, sidik jari, atau PIN Windows) untuk halaman Kode.
// Dipakai kunci KeyCredential: tanda tangannya atas tantangan yang sama selalu sama, dan hanya keluar setelah Hello lolos.
// Data wajah tidak pernah sampai ke Kina Pro.
const PS_HELLO = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  Add-Type -Namespace Kina -Name Win -MemberDefinition '[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern System.IntPtr FindWindow(string cls, string title); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h); [DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra);'
  $asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
  $script:front = '-'
  # Windows hanya mengizinkan wajah kalau jendela Hello sedang aktif saat memindai. Kalau fokus masih di panel Kina,
  # wajah tetap dikenali tetapi berakhir "Something went wrong". Jadi jendelanya diberi fokus begitu muncul.
  # Ketukan Alt membuat Windows mengizinkan pindah fokus; dicoba sebentar saja supaya tidak berebut dengan pengguna.
  function Wait-Op($op, $type) {
    $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
    $seen = $null
    while (-not $t.Wait(25)) {
      $h = [Kina.Win]::FindWindow('Credential Dialog Xaml Host', $null)
      if ($h -eq [IntPtr]::Zero) { continue }
      if (-not $seen) { $seen = [Diagnostics.Stopwatch]::StartNew() }
      if ($seen.ElapsedMilliseconds -gt 1500) { continue }
      if ([Kina.Win]::GetForegroundWindow() -ne $h) {
        [Kina.Win]::keybd_event(0x12, 0, 0, [UIntPtr]::Zero)
        [Kina.Win]::keybd_event(0x12, 0, 2, [UIntPtr]::Zero)
        $null = [Kina.Win]::SetForegroundWindow($h)
      }
      $script:front = [int]([Kina.Win]::GetForegroundWindow() -eq $h)
    }
    $t.Result
  }
  $null = [Windows.Security.Credentials.KeyCredentialManager,Windows.Security.Credentials,ContentType=WindowsRuntime]
  $KCM = [Windows.Security.Credentials.KeyCredentialManager]
  $op = $env:KINA_HELLO_OP
  $name = $env:KINA_HELLO_NAME
  if ($op -eq 'supported') {
    $ok = Wait-Op ($KCM::IsSupportedAsync()) ([bool])
    [Console]::Out.Write($(if ($ok) { 'Success' } else { 'NotSupported' }))
    exit 0
  }
  if ($op -eq 'delete') {
    $t = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and -not $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } | Select-Object -First 1
    $null = $t.Invoke($null, @($KCM::DeleteAsync($name))).Wait(10000)
    [Console]::Out.Write('Success')
    exit 0
  }
  $resultType = [Windows.Security.Credentials.KeyCredentialRetrievalResult]
  if ($op -eq 'create') {
    $r = Wait-Op ($KCM::RequestCreateAsync($name, [Windows.Security.Credentials.KeyCredentialCreationOption]::ReplaceExisting)) ($resultType)
  } else {
    $r = Wait-Op ($KCM::OpenAsync($name)) ($resultType)
  }
  if ([string]$r.Status -ne 'Success') { [Console]::Out.Write([string]$r.Status + " - $script:front"); exit 0 }
  $bytes = [Convert]::FromBase64String($env:KINA_HELLO_CHALLENGE)
  $buf = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($bytes)
  $s = Wait-Op ($r.Credential.RequestSignAsync($buf)) ([Windows.Security.Credentials.KeyCredentialOperationResult])
  if ([string]$s.Status -ne 'Success') { [Console]::Out.Write([string]$s.Status + " - $script:front"); exit 0 }
  # Hasilnya __ComObject yang tidak bisa dikonversi PowerShell secara langsung, jadi dipanggil lewat reflection
  $null = [Windows.Storage.Streams.IBuffer,Windows.Storage.Streams,ContentType=WindowsRuntime]
  $toArray = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions].GetMethod('ToArray', [type[]]@([Windows.Storage.Streams.IBuffer]))
  [Console]::Out.Write('Success ' + [Convert]::ToBase64String([byte[]]$toArray.Invoke($null, [object[]]@($s.Result))) + " $script:front")
} catch { [Console]::Error.Write([string]$_.Exception.Message); exit 1 }
`;

const TIMEOUT_MS = 90 * 1000;

function createHello({ runPowerShell, log }) {
  let supported = null;

  async function run(op, name = '', challenge = '') {
    const started = Date.now();
    const r = await runPowerShell(PS_HELLO, { KINA_HELLO_OP: op, KINA_HELLO_NAME: name, KINA_HELLO_CHALLENGE: challenge }, TIMEOUT_MS);
    // "status tanda_tangan depan": depan = 1 kalau jendela Hello berhasil aktif
    const [status, sig, front] = String(r.stdout || '').trim().split(' ');
    if (r.err || !status) {
      // keluaran tidak dicatat: bisa memuat tanda tangan
      // menghapus kunci yang memang tidak ada bukan masalah
      if (log && op !== 'delete') log('Windows Hello gagal: ' + String(r.stderr || (r.err && r.err.code) || '').slice(0, 200));
      return { status: 'Error' };
    }
    // hanya status dan lamanya yang dicatat, tidak pernah tanda tangannya
    if (log && (op === 'create' || op === 'sign')) log(`Windows Hello ${op}: ${status} (${Math.round((Date.now() - started) / 1000)} dtk, jendela Hello aktif: ${front || '?'})`);
    return { status, signature: sig && sig !== '-' ? Buffer.from(sig, 'base64') : null };
  }

  return {
    async supported() {
      if (supported === null) {
        const r = await run('supported');
        if (r.status === 'Error') return false;
        supported = r.status === 'Success';
      }
      return supported;
    },
    // Membuat kunci lalu menandatangani; Windows bisa meminta wajah dua kali
    create: (name, challenge) => run('create', name, challenge.toString('base64')),
    sign: (name, challenge) => run('sign', name, challenge.toString('base64')),
    remove: (name) => run('delete', name)
  };
}

module.exports = { createHello };
