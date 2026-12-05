; Windows Firewall rule so a customer's phone can reach the phone catalog (inbound TCP to this program, every network profile).
; Adding a rule needs admin and the app installs per user, so the rule is added through one UAC prompt, and only when it is missing:
; a later silent update finds it and never asks again. Declining the prompt changes nothing else (the app still installs).
!macro customInstall
  nsExec::ExecToLog '"$SYSDIR\netsh.exe" advfirewall firewall show rule name="Movie Archive catalog"'
  Pop $0
  ${If} $0 != 0
    ExecShell "runas" "$SYSDIR\netsh.exe" 'advfirewall firewall add rule name="Movie Archive catalog" dir=in action=allow protocol=TCP program="$INSTDIR\${APP_EXECUTABLE_FILENAME}" profile=any enable=yes' SW_HIDE
  ${EndIf}
!macroend

; uninstall: the same prompt, unless this is the old version being replaced by an update (the new install keeps the rule)
!macro customUnInstall
  ${ifNot} ${isUpdated}
    nsExec::ExecToLog '"$SYSDIR\netsh.exe" advfirewall firewall show rule name="Movie Archive catalog"'
    Pop $0
    ${If} $0 == 0
      ExecShell "runas" "$SYSDIR\netsh.exe" 'advfirewall firewall delete rule name="Movie Archive catalog"' SW_HIDE
    ${EndIf}
  ${endIf}
!macroend
