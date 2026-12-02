; The single exe (scripts/portable.ts builds it with makensis, NSIS 3, on the Mac; the kit's, F-229): one file the
; person double-clicks, which installs nothing. Defines from the builder: APP_NAME (the app's name, a variant's
; included: "<Name> <Word>"), APP_SLUG, VERSION (<date>-<commit>[-modified]), KEY (the build's folder:
; <date>-<commit>-<6 hex of the payload's hash>), SRC_DIR (the package: Node, the code, its libraries with Claude Code,
; settings.env with the secrets), HOST_DIR (the Windows program: "<name>.exe", the WebView2 libraries, desktop\), EXE
; ("<name>.exe"), ICON (portable/AppIcon.ico) and OUT_FILE.
; Each start: one launcher at a time (a mutex); another build's program running is said, not taken over; the other
; builds' folders are removed when nothing runs from them; then, when the build's folder
; %LOCALAPPDATA%\<name>\app\<KEY> holds its marker (.complete, written last), the program starts from it at once and
; the launcher quits with no window of its own. Otherwise (a first start, or an unpack cut off) the folder is unpacked
; again under one line of progress, the marker written last, and the program started.
; Nothing installed: the person's own rights, no shortcut, no Installed apps entry, no uninstaller, nothing in the
; registry. The person's settings.env, data and logs live in %APPDATA%\<name>, the window's cookies in
; %LOCALAPPDATA%\<name>\WebView2, as for the installer: an installed copy and this one share them, and the lock decides.
Unicode true
ManifestDPIAware true
ManifestSupportedOS all
XPStyle on
RequestExecutionLevel user
SetCompressor /SOLID lzma
; The whole file's checksum at every start: a damaged download is refused before anything is unpacked
CRCCheck on
; A file that cannot be written ends the unpack (Abort) or is retried, never skipped: the marker never follows a hole
AllowSkipFiles off

Name "${APP_NAME}"
OutFile "${OUT_FILE}"
Icon "${ICON}"
Caption "${APP_NAME}"
SubCaption 3 " "
SubCaption 4 " "
BrandingText "${APP_NAME} ${VERSION}"
ShowInstDetails nevershow
AutoCloseWindow true

; .onInit calls the System plugin (the mutex): reserved first in the solid block, so a later start reaches it without
; decompressing the payload before it
ReserveFile /plugin System.dll

LoadLanguageFile "${NSISDIR}\Contrib\Language files\English.nlf"
LoadLanguageFile "${NSISDIR}\Contrib\Language files\Italian.nlf"

; The version resource, which Task Manager and the file's properties show: the date's numbers (2026.12.1.0), the full
; version in its text. "1" before the month and the day, less 100, drops a leading zero without reading it as octal
!searchparse "${VERSION}" "" V_YEAR "-" V_MONTH "-" V_DAY "-"
!define /math V_MONTH_N "1${V_MONTH}" - 100
!define /math V_DAY_N "1${V_DAY}" - 100
VIProductVersion "${V_YEAR}.${V_MONTH_N}.${V_DAY_N}.0"
VIAddVersionKey /LANG=${LANG_ENGLISH} "ProductName" "${APP_NAME}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "FileDescription" "${APP_NAME}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_ENGLISH} "CompanyName" "MIA"
VIAddVersionKey /LANG=${LANG_ENGLISH} "LegalCopyright" "MIA"

; Its two texts, by Windows' display language (English otherwise); the script stays ASCII, ${U+...} writes the rest
LangString Preparing ${LANG_ENGLISH} "Preparing ${APP_NAME}, first start only${U+2026}"
LangString Preparing ${LANG_ITALIAN} "Preparazione di ${APP_NAME}, solo al primo avvio${U+2026}"
LangString OtherRunning ${LANG_ENGLISH} "${APP_NAME} is already running in another version. Quit it (its icon in the notification area, by the clock: right-click, Quit), then choose Retry."
LangString OtherRunning ${LANG_ITALIAN} "${APP_NAME} ${U+E8} gi${U+E0} aperto in un'altra versione. Chiudilo (la sua icona nell'area di notifica, accanto all'orologio: clic destro, Quit), poi scegli Riprova."

; The one page: the progress bar under its line, details hidden, closed by itself
Page instfiles

Var Root
Var Folder

; Push a program's path, Call Running, Pop "1" when that program runs. A running program cannot be opened for
; writing (it can be renamed, so that is no test); a missing one is not running, and is never created here
Function Running
  Exch $0
  Push $1
  IfFileExists "$0" 0 free
    ClearErrors
    FileOpen $1 "$0" a
    IfErrors busy
    FileClose $1
  free:
    StrCpy $0 ""
    Goto done
  busy:
    StrCpy $0 "1"
  done:
  Pop $1
  Exch $0
FunctionEnd

Function .onInit
  StrCpy $Root "$LOCALAPPDATA\${APP_NAME}\app"
  StrCpy $Folder "$Root\${KEY}"
  StrCpy $INSTDIR "$Folder"

  ; One launcher at a time: a second double-click during a first start waits for it (10 minutes at most, then goes
  ; on). The handle is never closed: Windows releases the mutex when this launcher ends
  System::Call 'kernel32::CreateMutexW(p 0, i 0, t "Local\mia-launch-${APP_SLUG}") p .r0'
  StrCmp $0 0 owned
    System::Call 'kernel32::WaitForSingleObject(p r0, i 600000) i .r1'
  owned:

  ; Another build's program running, or an installed copy's: said, not taken over (its lock would hand over to the
  ; older window with no word why). The same build running is not asked about: its own hand-over shows its window
  check:
    StrCpy $R2 ""
    ClearErrors
    FindFirst $R0 $R1 "$Root\*"
    others:
      StrCmp $R1 "" checked
      StrCmp $R1 "." nextOther
      StrCmp $R1 ".." nextOther
      StrCmp $R1 "${KEY}" nextOther
      Push "$Root\$R1\${EXE}"
      Call Running
      Pop $R3
      StrCmp $R3 "1" 0 nextOther
        StrCpy $R2 "1"
    nextOther:
      FindNext $R0 $R1
      Goto others
    checked:
    FindClose $R0
    Push "$LOCALAPPDATA\Programs\${APP_NAME}\${EXE}"
    Call Running
    Pop $R3
    StrCmp $R3 "1" 0 +2
      StrCpy $R2 "1"
    StrCmp $R2 "1" 0 clean
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(OtherRunning)" IDRETRY check
      Quit

  ; The other builds' folders, when nothing runs from them: the marker first, so a removal cut off is unpacked again
  ; if that build starts; a folder that cannot go now goes at a later start. Never ".", ".." (the app's whole folder,
  ; the window's cookies with it) or this build's own
  clean:
    ClearErrors
    FindFirst $R0 $R1 "$Root\*"
    builds:
      StrCmp $R1 "" cleaned
      StrCmp $R1 "." nextBuild
      StrCmp $R1 ".." nextBuild
      StrCmp $R1 "${KEY}" nextBuild
      IfFileExists "$Root\$R1\*.*" 0 nextBuild
      Push "$Root\$R1\${EXE}"
      Call Running
      Pop $R3
      StrCmp $R3 "1" nextBuild
      Delete "$Root\$R1\.complete"
      RMDir /r "$Root\$R1"
    nextBuild:
      FindNext $R0 $R1
      Goto builds
    cleaned:
    FindClose $R0

  ; Unpacked whole before: the program starts from its folder at once, with no window of the launcher's
  IfFileExists "$Folder\.complete" 0 unpack
    SetOutPath "$Folder"
    Exec '"$Folder\${EXE}"'
    Quit
  unpack:
FunctionEnd

; A first start, or an unpack cut off: the folder again from nothing, the marker last, then the program
Section
  SetDetailsPrint textonly
  DetailPrint "$(Preparing)"
  SetDetailsPrint none
  RMDir /r "$Folder"

  SetOutPath "$Folder"
  File /r /x .DS_Store "${HOST_DIR}/*"
  SetOutPath "$Folder\app"
  File /r /x .DS_Store "${SRC_DIR}/*"

  ClearErrors
  FileOpen $0 "$Folder\.complete" w
  IfErrors failed
  FileWrite $0 "${VERSION}"
  FileClose $0
  IfErrors failed

  SetOutPath "$Folder"
  Exec '"$Folder\${EXE}"'
  Return

  ; A marker that cannot be written (a full disk): none is left, so the next start unpacks again
  failed:
    Delete "$Folder\.complete"
    Abort
SectionEnd
