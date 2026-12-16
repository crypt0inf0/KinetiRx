Unicode true
RequestExecutionLevel admin
SetCompressor /SOLID lzma
SetCompressorDictSize 64

!include "LogicLib.nsh"
!include "x64.nsh"

Name "KinetiRx"
OutFile "packaging/windows/dist/KinetiRx-Setup-x64.exe"
InstallDir "$PROGRAMFILES64\KinetiRx"
InstallDirRegKey HKLM "Software\KinetiRx" "InstallDir"
ShowInstDetails nevershow
ShowUninstDetails nevershow

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "KinetiRx's standalone installer requires 64-bit Windows 10 or later."
    Abort
  ${EndIf}

  IfFileExists "$INSTDIR\scripts\Uninstall-KinetiRx.ps1" 0 done
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\Uninstall-KinetiRx.ps1" -StopOnly' $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "Could not stop the existing KinetiRx services. Check C:\ProgramData\KinetiRx\logs\uninstall.log."
    Abort
  ${EndIf}
done:
FunctionEnd

Section "Install"
  SetOutPath "$INSTDIR"
  File /r "packaging/windows/build/payload/*"

  CreateDirectory "$SMPROGRAMS\KinetiRx"
  CreateShortCut "$SMPROGRAMS\KinetiRx\Open KinetiRx.lnk" "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" "-NoProfile -ExecutionPolicy Bypass -File $\"$INSTDIR\scripts\Open-KinetiRx.ps1$\""
  WriteRegStr HKLM "Software\KinetiRx" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\KinetiRx" "DisplayName" "KinetiRx"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\KinetiRx" "UninstallString" "$\"$INSTDIR\Uninstall.exe$\""
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\KinetiRx" "InstallLocation" "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\Install-KinetiRx.ps1"' $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "KinetiRx setup did not finish. Check C:\ProgramData\KinetiRx\logs\install.log, then rerun the installer as Administrator."
    Abort
  ${EndIf}
SectionEnd

Section "Uninstall"
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\scripts\Uninstall-KinetiRx.ps1"' $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "KinetiRx services could not be removed. Check C:\ProgramData\KinetiRx\logs\uninstall.log; application files were left in place."
    Abort
  ${EndIf}
  Delete "$SMPROGRAMS\KinetiRx\Open KinetiRx.lnk"
  RMDir "$SMPROGRAMS\KinetiRx"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\KinetiRx"
  DeleteRegKey HKLM "Software\KinetiRx"
  RMDir /r "$INSTDIR"
SectionEnd
