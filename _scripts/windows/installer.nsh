!ifndef BUILD_UNINSTALLER
  Var preserveDesktopShortcut
!endif

!include "Win\COM.nsh"

# Check the current target, since a user can replace a previously created link.
!macro CheckShortcutTarget link target result
  Push $R0
  Push $R1
  Push $R2
  Push $R3
  Push $R4
  StrCpy ${result} "false"
  StrCpy $R0 0
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} R0 ""
  ${if} $R0 P<> 0
    StrCpy $R1 0
    ${IUnknown::QueryInterface} $R0 '("${IID_IPersistFile}",.R1)'
    ${if} $R1 P<> 0
      ${IPersistFile::Load} $R1 '("${link}",0).R2'
      ${if} $R2 == 0
        ${IShellLink::GetPath} $R0 '(.R3,${NSIS_MAX_STRLEN},0,0).R2'
        ${if} $R2 == 0
          # Windows gives this 32-bit process the path of the 32-bit Program
          # Files folder for shortcuts to the 64-bit one.
          StrLen $R2 "$PROGRAMFILES32\"
          StrCpy $R4 $R3 $R2
          ${if} $R4 == "$PROGRAMFILES32\"
          ${andIfNot} ${FileExists} "$R3"
            StrCpy $R4 $R3 "" $R2
            StrCpy $R3 "$PROGRAMFILES64\$R4"
          ${endif}
          ${if} $R3 == "${target}"
            StrCpy ${result} "true"
          ${endif}
        ${endif}
      ${endif}
      ${IUnknown::Release} $R1 ""
    ${endif}
    ${IUnknown::Release} $R0 ""
  ${endif}
  Pop $R4
  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
!macroend

!macro customHeader
  !include "${BUILD_RESOURCES_DIR}\installer-file-types.nsh"
  !ifndef BUILD_UNINSTALLER
    !include "${BUILD_RESOURCES_DIR}\installer-translations.nsh"

    # With a changeable installation directory, electron-builder keeps the
    # existing shortcuts only for runs with --updated, which only updates from
    # the app pass. winget and manually started installers then run
    # the old uninstaller without --keep-shortcuts, which unpins the app from
    # the taskbar and Start menu. customHeader comes after the directory page,
    # which still needs the define, and before the installer section, whose
    # shortcut handling reads it.
    !ifndef OPENTUBEX_DIRECTORY_PAGE
      !error "customHeader must come after the directory page"
    !endif
    !undef allowToChangeInstallationDirectory

    # electron-builder then keeps the shortcuts of a registered installation
    # whenever the selected directory contains the app, even a copy in another
    # directory. Keep them only for the installation being replaced in place;
    # the old uninstaller removes the others, and the installer creates new
    # ones. registryAddInstallInfo writes the value again.
    Function ForgetShortcutsOfOtherLocations
      ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${if} $0 != $INSTDIR
        DeleteRegValue SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" KeepShortcuts
      ${endif}
      # A per-machine installation also removes a per-user one.
      ${if} $installMode == "all"
        ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
        ${if} $0 != $INSTDIR
          DeleteRegValue HKCU "${INSTALL_REGISTRY_KEY}" KeepShortcuts
        ${endif}
      ${endif}
    FunctionEnd

    # Record the selected install scope before the old uninstaller removes links.
    Function RememberDesktopShortcut
      StrCpy $preserveDesktopShortcut "false"
      ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
      ReadRegStr $1 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" ShortcutName
      ${if} $1 == ""
        StrCpy $1 "${PRODUCT_FILENAME}"
      ${endif}
      ${if} $0 != ""
      ${andIf} ${FileExists} "$0\${APP_EXECUTABLE_FILENAME}"
      ${andIf} ${FileExists} "$DESKTOP\$1.lnk"
        !insertmacro CheckShortcutTarget "$DESKTOP\$1.lnk" "$0\${APP_EXECUTABLE_FILENAME}" $preserveDesktopShortcut
      ${endif}
    FunctionEnd

    # The app starts the installer with --updated and its own folder as /D. An
    # all-users installation needs administrator rights; the template would ask
    # for them too late to reopen the app when the user declines.
    Function PrepareUpdate
      # With a per-user installation too, the template picks that one.
      ${if} $perMachineInstallationFolder == $INSTDIR
        !insertmacro setInstallModePerAllUsers
      ${endif}
      ${if} $installMode == "all"
      ${andIfNot} ${UAC_IsAdmin}
        !insertmacro UAC_RunElevated
        ${if} $0 != 0
        ${orIf} $1 != 1
        ${orIf} $2 == 0x666666
          Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
        ${endif}
        Quit
      ${endif}
    FunctionEnd

    Function CreateDesktopShortcut
      ${ifNot} ${isNoDesktopShortcut}
      ${andIfNot} ${FileExists} "$newDesktopLink"
        ClearErrors
        CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
        ${ifNot} ${Errors}
          WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
          System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
        ${endif}
      ${endif}
    FunctionEnd
  !endif
!macroend

!macro customInit
  ${if} ${isUpdated}
    Call PrepareUpdate
  ${endif}
  # Silent updates do not visit the directory/installation pages.
  Call RememberDesktopShortcut
  # Interactive runs check after the directory page instead.
  ${if} ${Silent}
    Call ForgetShortcutsOfOtherLocations
  ${endif}
!macroend

# An update keeps the installation's scope, so it skips that page.
!macro customInstallMode
  ${if} ${isUpdated}
    ${if} $installMode == "all"
      StrCpy $isForceMachineInstall "1"
    ${else}
      StrCpy $isForceCurrentInstall "1"
    ${endif}
  ${endif}
!macroend

!macro customPageAfterChangeDir
  !define OPENTUBEX_DIRECTORY_PAGE
  # Keep electron-builder's directory sanitization, then capture the final scope.
  !define /redef MUI_PAGE_CUSTOMFUNCTION_PRE OpenTubeXInstFilesPre
  Function OpenTubeXInstFilesPre
    Call instFilesPre
    Call RememberDesktopShortcut
    Call ForgetShortcutsOfOtherLocations
  FunctionEnd
!macroend

# Lists the app under "Open with", without taking over any file type.
!define APPLICATION_REGISTRY_KEY "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"

# Entries in the file manager's context menu, which Windows shows for the file
# type whichever app opens it. Windows 11 lists them under "Show more options".
!macro WriteFileMenuEntry extension verb label arguments
  !define /redef FILE_MENU_KEY "Software\Classes\SystemFileAssociations\.${extension}\shell\${PRODUCT_FILENAME}.${verb}"
  WriteRegStr SHELL_CONTEXT "${FILE_MENU_KEY}" "MUIVerb" "${label}"
  WriteRegStr SHELL_CONTEXT "${FILE_MENU_KEY}" "Icon" "$appExe,0"
  WriteRegStr SHELL_CONTEXT "${FILE_MENU_KEY}" "MultiSelectModel" "Player"
  WriteRegStr SHELL_CONTEXT "${FILE_MENU_KEY}\command" "" '"$appExe" ${arguments}"%1"'
!macroend

!macro WriteFileMenu extension
  !insertmacro WriteFileMenuEntry "${extension}" "Play" "$(opentubexPlayFile)" ""
  !insertmacro WriteFileMenuEntry "${extension}" "Queue" "$(opentubexQueueFile)" "--add-to-queue "
!macroend

!macro DeleteFileMenu extension
  !define /redef FILE_MENU_KEY "Software\Classes\SystemFileAssociations\.${extension}"
  DeleteRegKey SHELL_CONTEXT "${FILE_MENU_KEY}\shell\${PRODUCT_FILENAME}.Play"
  DeleteRegKey SHELL_CONTEXT "${FILE_MENU_KEY}\shell\${PRODUCT_FILENAME}.Queue"
  # Other apps can have entries there too.
  DeleteRegKey /ifempty SHELL_CONTEXT "${FILE_MENU_KEY}\shell"
  DeleteRegKey /ifempty SHELL_CONTEXT "${FILE_MENU_KEY}"
!macroend

!macro customInstall
  WriteRegStr SHELL_CONTEXT "${APPLICATION_REGISTRY_KEY}" "FriendlyAppName" "${PRODUCT_NAME}"
  # Windows otherwise refuses to open more than 15 files at once.
  WriteRegStr SHELL_CONTEXT "${APPLICATION_REGISTRY_KEY}\shell\open" "MultiSelectModel" "Player"
  WriteRegStr SHELL_CONTEXT "${APPLICATION_REGISTRY_KEY}\shell\open\command" "" '"$appExe" "%1"'
  !insertmacro WriteSupportedFileTypes
  !insertmacro ForEachFileType WriteFileMenu
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'

  # Without the ID, Windows lists the shortcut that Electron creates for
  # notifications as a second app. Updates keep the existing shortcut, and
  # setting the ID of a new one can fail while another program reads the file.
  ${if} ${FileExists} "$newStartMenuLink"
    WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
  ${endif}

  ${if} $preserveDesktopShortcut == "true"
    Call CreateDesktopShortcut
  ${endif}
!macroend

# For notifications, Electron puts a shortcut into the Start menu of each user
# who runs the app. An all-users uninstallation only removes the shared one.
!macro DeleteNotificationShortcuts
  !define PROFILES_REGISTRY_KEY "SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList"
  StrCpy $1 0
  ${do}
    EnumRegKey $2 HKLM "${PROFILES_REGISTRY_KEY}" $1
    ${if} $2 == ""
      ${exitDo}
    ${endif}
    IntOp $1 $1 + 1
    ReadRegStr $2 HKLM "${PROFILES_REGISTRY_KEY}\$2" ProfileImagePath
    ExpandEnvStrings $2 "$2\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\${PRODUCT_NAME}.lnk"
    ${if} ${FileExists} "$2"
      !insertmacro CheckShortcutTarget "$2" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" $0
      ${if} $0 == "true"
        WinShell::UninstShortcut "$2"
        Delete "$2"
      ${endif}
    ${endif}
  ${loop}
!macroend

!macro customUnInstall
  DeleteRegKey SHELL_CONTEXT "${APPLICATION_REGISTRY_KEY}"
  !insertmacro ForEachFileType DeleteFileMenu
  ${ifNot} ${isKeepShortcuts}
    !insertmacro CheckShortcutTarget "$oldDesktopLink" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" $0
    ${if} $0 == "true"
      WinShell::UninstShortcut "$oldDesktopLink"
      Delete "$oldDesktopLink"
    ${endif}
    ${if} $installMode == "all"
      !insertmacro DeleteNotificationShortcuts
    ${endif}
  ${endif}
!macroend

!macro customFinishPage
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "$(opentubexCreateDesktopShortcut)"
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION CreateDesktopShortcut
  !define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
  !define MUI_PAGE_CUSTOMFUNCTION_PRE OpenTubeXFinishPagePre
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW OpenTubeXFinishPageShow
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE OpenTubeXFinishPageLeave

  # Preserve electron-builder's existing launch-after-install behavior.
  !ifndef HIDE_RUN_AFTER_FINISH
    Function StartApp
      ${if} ${isUpdated}
        StrCpy $1 "--updated"
      ${else}
        StrCpy $1 ""
      ${endif}
      ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" "$1"
    FunctionEnd
    !define MUI_FINISHPAGE_RUN
    !define MUI_FINISHPAGE_RUN_FUNCTION StartApp
  !endif
  !insertmacro MUI_PAGE_FINISH

  # An update that the app started reopens it without asking. Only an elevated
  # installer needs the help of Explorer, which can take minutes on a busy PC.
  Function OpenTubeXFinishPagePre
    ${if} ${isUpdated}
      ${if} ${UAC_IsAdmin}
        Call StartApp
      ${else}
        Exec '"$appExe"'
      ${endif}
      Abort
    ${endif}
  FunctionEnd

  Function OpenTubeXFinishPageShow
    ${if} ${RebootFlag}
      Return
    ${endif}
    ${if} $preserveDesktopShortcut == "true"
    ${andIf} ${FileExists} "$newDesktopLink"
      SendMessage $mui.FinishPage.ShowReadme ${BM_SETCHECK} ${BST_CHECKED} 0
    ${endif}
  FunctionEnd

  Function OpenTubeXFinishPageLeave
    ${if} ${RebootFlag}
      Return
    ${endif}
    SendMessage $mui.FinishPage.ShowReadme ${BM_GETCHECK} 0 0 $0
    ${if} $0 == ${BST_UNCHECKED}
    ${andIf} $preserveDesktopShortcut == "true"
    ${andIf} ${FileExists} "$newDesktopLink"
      !insertmacro CheckShortcutTarget "$newDesktopLink" "$appExe" $0
      ${if} $0 == "true"
        WinShell::UninstShortcut "$newDesktopLink"
        Delete "$newDesktopLink"
        System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
      ${endif}
    ${endif}
  FunctionEnd
!macroend
