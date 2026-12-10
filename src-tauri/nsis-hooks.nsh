; Kill the running app before installation so locked DLLs (VCRUNTIME140.dll etc.) can be replaced
!macro PreInstall
  ExecWait '"$WINDIR\system32\taskkill.exe" /F /IM "buildup-desktop.exe"'
  Sleep 500
!macroend
