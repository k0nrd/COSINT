; Personnalisation NSIS de COSINT (v1.3, §5).
;
; À la désinstallation, propose de SUPPRIMER ou CONSERVER les données locales
; (tableaux IndexedDB, profil, paramètres — %APPDATA%\COSINT). Conservation par
; défaut (bouton « Non » présélectionné) : désinstaller puis réinstaller ne doit
; jamais faire perdre les enquêtes par accident.
;
; Cette macro n'est PAS exécutée lors des mises à jour (l'installeur de mise à
; jour ne passe pas par la désinstallation interactive) : les données locales
; survivent à toute mise à jour.

; Question de désinstallation, dans les trois langues de l'installeur (v2.0, I18).
; LCID numériques (1036 français, 1033 anglais, 1045 polonais) : ce fichier est inclus dans
; l'en-tête du script, AVANT « !insertmacro addLangs » (MUI_LANGUAGE). Les constantes de
; langue de NSIS n'y existent donc pas encore. electron-builder écrit ses propres LangString
; de la même façon (app-builder-lib, nsisLang.js).
; makensis tourne avec -WX : une langue oubliée fait échouer la construction.
; $APPDATA est remplacé à l'exécution, après le SetShellVarContext de la macro : le message
; montre le vrai dossier de l'utilisateur. Pas de guillemets droits dans ces textes.
LangString cosintAskDeleteData 1036 "Supprimer aussi les données locales de COSINT ?$\r$\n$\r$\nTout le dossier $APPDATA\COSINT sera effacé définitivement :$\r$\n- tableaux, profil et paramètres ;$\r$\n- modules personnels (cosint-modules) ;$\r$\n- environnement Python (python-env) et add-ons installés (addons) : réinstallables, parfois plusieurs centaines de Mo ;$\r$\n- journaux d’erreurs (logs).$\r$\n$\r$\nChoisissez « Non » pour tout conserver (recommandé)."
LangString cosintAskDeleteData 1033 "Also delete COSINT’s local data?$\r$\n$\r$\nThe whole $APPDATA\COSINT folder will be permanently erased:$\r$\n- boards, profile and settings;$\r$\n- your own modules (cosint-modules);$\r$\n- the Python environment (python-env) and installed add-ons (addons): they can be reinstalled and may take several hundred MB;$\r$\n- error logs (logs).$\r$\n$\r$\nChoose “No” to keep everything (recommended)."
LangString cosintAskDeleteData 1045 "Usunąć także lokalne dane COSINT?$\r$\n$\r$\nCały folder $APPDATA\COSINT zostanie trwale usunięty:$\r$\n- tablice, profil i ustawienia;$\r$\n- własne moduły (cosint-modules);$\r$\n- środowisko Python (python-env) i zainstalowane dodatki (addons): można je zainstalować ponownie, mogą zajmować kilkaset MB;$\r$\n- dzienniki błędów (logs).$\r$\n$\r$\nWybierz „Nie”, aby zachować wszystko (zalecane)."

; Insérée UNE seule fois, dans la section « un.Uninstall » du désinstallateur
; (app-builder-lib, templates/nsis/uninstaller.nsh) : les étiquettes cosint_* y sont uniques.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ; Les données sont celles de l'utilisateur, même si l'application est installée « pour tous » :
    ; sans cela, $APPDATA désigne C:\ProgramData. Même précaution que le gabarit d'electron-builder
    ; (templates/nsis/uninstaller.nsh : « electron always uses per user app data »).
    ${if} $installMode == "all"
      SetShellVarContext current
    ${endif}
    ; « Non » reste le choix par défaut : bouton présélectionné (MB_DEFBUTTON2) et réponse
    ; du mode silencieux (/SD IDNO).
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$(cosintAskDeleteData)" /SD IDNO IDYES cosint_delete_data IDNO cosint_keep_data
  cosint_delete_data:
    RMDir /r "$APPDATA\COSINT"
  cosint_keep_data:
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endif}
  ${endIf}
!macroend
