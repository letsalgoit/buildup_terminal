$env:PATH = [System.Environment]::GetEnvironmentVariable("PATH","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("PATH","User") + ";$env:USERPROFILE\.cargo\bin"
# Limit memory usage: 16 codegen units reduces peak RAM per crate; 2 parallel jobs caps total concurrency
$env:CARGO_BUILD_JOBS = "1"
Set-Location "C:\Users\Administrator\Desktop\manish\frontend"
npx tauri build
