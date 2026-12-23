; The one-file Windows version. It unpacks itself once for each version and starts that copy from then on.
; Unpacking on every start took seconds, and opening a second file could remove the copy that was still running.
!include "common.nsh"
!include "extractAppPackage.nsh"
CRCCheck off
WindowIcon Off
AutoCloseWindow True
RequestExecutionLevel ${REQUEST_EXECUTION_LEVEL}
!define HOME "$LOCALAPPDATA\ProPixel Studio Portable"
Var lock

!macro isReady yes no
  IfFileExists "$INSTDIR\ready" 0 ${no}
  IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 ${no}
  IfFileExists "$INSTDIR\resources\app.asar" 0 ${no}
  IfFileExists "$INSTDIR\resources\bin\ffmpeg.exe" ${yes} ${no}
!macroend

Function .onInit
  !insertmacro check64BitAndSetRegView
  StrCpy $INSTDIR "${HOME}\${VERSION}"
  ; Two files opened at the same moment take turns.
  System::Call 'kernel32::CreateMutex(p 0, i 0, t "ProPixelStudioUnpack") p .r0'
  StrCpy $lock $0
  System::Call 'kernel32::WaitForSingleObject(p $lock, i 180000)'
  !insertmacro isReady quiet show
  quiet:
    SetSilent silent
  show:
FunctionEnd

Function .onGUIInit
  InitPluginsDir
  File /oname=$PLUGINSDIR\splash.bmp "${SPLASH_IMAGE}"
  BgImage::SetBg $PLUGINSDIR\splash.bmp
  BgImage::Redraw
FunctionEnd

Section
  HideWindow
  InitPluginsDir
  !insertmacro isReady start unpack
  unpack:
    RMDir /r "$INSTDIR"
    SetOutPath "$INSTDIR"
    !insertmacro extractEmbeddedAppPackage
    FileOpen $0 "$INSTDIR\ready" w
    FileWrite $0 "${VERSION}"
    FileClose $0
  start:
  System::Call 'kernel32::ReleaseMutex(p $lock)'
  System::Call 'kernel32::CloseHandle(p $lock)'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_DIR", "$EXEDIR").r0'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_FILE", "$EXEPATH").r0'
  System::Call 'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_APP_FILENAME", "${APP_FILENAME}").r0'
  ${StdUtils.GetAllParameters} $R0 0
  SetOutPath "$EXEDIR"
  Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" $R0'
  IfSilent +2
    BgImage::Destroy

  ; Copies of other versions go, unless one is still running. A folder in use cannot be renamed.
  FindFirst $1 $2 "${HOME}\*.*"
  next:
    StrCmp $2 "" done
    StrCmp $2 "." skip
    StrCmp $2 ".." skip
    StrCmp $2 "${VERSION}" skip
    ClearErrors
    Rename "${HOME}\$2" "${HOME}\old-$2"
    IfErrors skip
    RMDir /r "${HOME}\old-$2"
  skip:
    FindNext $1 $2
    Goto next
  done:
  FindClose $1
SectionEnd
