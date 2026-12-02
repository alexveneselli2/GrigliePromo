; The Windows installer (scripts/portable.ts builds it with makensis, NSIS 3, on the Mac). Defines from the builder:
; APP_NAME (the app's name, a variant's included: "<Name> 0.5"), APP_SLUG, VERSION, SRC_DIR (the package: Node, the
; code, its libraries with Claude Code, settings.env with the secrets), ICON (portable/AppIcon.ico), SIZE_KB, OUT_FILE,
; and for the Windows app (the default, F-170) HOST_DIR (the app: "<name>.exe", the WebView2 libraries, desktop\) and
; EXE ("<name>.exe").
; For the person who runs it: no administrator rights, installed in %LOCALAPPDATA%\Programs\<name>, a shortcut in the
; Start menu and on the desktop with the app's icon, an entry in Installed apps. With HOST_DIR the shortcut starts the
; app, which shows itself in a window of its own and starts its server; without it, the launcher in a minimised window,
; which opens the browser (F-157). The installed files are never written to: the person's settings.env, the data and
; the logs live in %APPDATA%\<name>, the window's cookies in %LOCALAPPDATA%\<name>, and neither an update nor the
; uninstaller touches them.
Unicode true
ManifestDPIAware true
!include "MUI2.nsh"

Name "${APP_NAME}"
OutFile "${OUT_FILE}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\${APP_NAME}"
SetCompressor /SOLID lzma
BrandingText "${APP_NAME} ${VERSION}"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Start ${APP_NAME}"
!define MUI_FINISHPAGE_RUN_FUNCTION StartApp
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_SLUG}"
!define RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"

Function StartApp
!ifdef HOST_DIR
  Exec '"$INSTDIR\${EXE}"'
!else
  ExecShell "" "$SMPROGRAMS\${APP_NAME}.lnk"
!endif
FunctionEnd

; A running copy holds its program and node.exe: ask to quit it rather than leave a half-updated app. A running
; program cannot be opened for writing (it can be renamed, so that is no test). The Windows app keeps running in the
; notification area when its window is closed, so the message says where to quit it
!macro WaitUntilClosed
  retry:
  ClearErrors
!ifdef HOST_DIR
  IfFileExists "$INSTDIR\${EXE}" 0 node
    FileOpen $0 "$INSTDIR\${EXE}" a
    IfErrors busy
    FileClose $0
  node:
!endif
  Delete "$INSTDIR\app\runtime\node.exe"
  IfErrors busy done
  busy:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${APP_NAME} is running. Quit it (its icon in the notification area, by the clock: right-click, Quit), then choose Retry." IDRETRY retry
    Abort
  done:
!macroend

Section "Install"
  !insertmacro WaitUntilClosed
  ; Only the program's own files are replaced; the person's settings, data and sign-in are elsewhere
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\desktop"
  RMDir /r "$INSTDIR\runtimes"

  SetOutPath "$INSTDIR\app"
  File /r /x .DS_Store "${SRC_DIR}/*"
!ifdef HOST_DIR
  SetOutPath "$INSTDIR"
  File /r /x .DS_Store "${HOST_DIR}/*"
!endif
  SetOutPath "$INSTDIR"
  File "/oname=${APP_SLUG}.ico" "${ICON}"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

!ifdef HOST_DIR
  ; The shortcuts start the app; its window and its icon are the program's own
  CreateShortcut "$SMPROGRAMS\${APP_NAME}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0 SW_SHOWNORMAL "" "${APP_NAME}"
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0 SW_SHOWNORMAL "" "${APP_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\${EXE}"
!else
  ; The shortcuts start in the app's folder, in a minimised window that carries the app's icon
  SetOutPath "$INSTDIR\app"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}.lnk" "$INSTDIR\app\runtime\node.exe" '"$INSTDIR\app\start.mjs"' "$INSTDIR\${APP_SLUG}.ico" 0 SW_SHOWMINIMIZED "" "${APP_NAME}"
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\app\runtime\node.exe" '"$INSTDIR\app\start.mjs"' "$INSTDIR\${APP_SLUG}.ico" 0 SW_SHOWMINIMIZED "" "${APP_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\${APP_SLUG}.ico"
!endif

  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "MIA"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" ${SIZE_KB}
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  !insertmacro WaitUntilClosed
  Delete "$SMPROGRAMS\${APP_NAME}.lnk"
  Delete "$DESKTOP\${APP_NAME}.lnk"
  ; Start with Windows, if the person turned it on in the app's Settings
  DeleteRegValue HKCU "${RUN_KEY}" "${APP_NAME}"
  ; Only what the installer put there; the folder itself goes only when empty
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\desktop"
  RMDir /r "$INSTDIR\runtimes"
!ifdef HOST_DIR
  Delete "$INSTDIR\${EXE}"
  Delete "$INSTDIR\${EXE}.config"
  Delete "$INSTDIR\Microsoft.Web.WebView2.Core.dll"
  Delete "$INSTDIR\Microsoft.Web.WebView2.WinForms.dll"
  Delete "$INSTDIR\WebView2Loader.dll"
!endif
  Delete "$INSTDIR\${APP_SLUG}.ico"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
SectionEnd
