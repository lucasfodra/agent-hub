' Abre o HUB sem piscar console: roda o app-launch.ps1 escondido.
' Atalho aponta para: wscript.exe "<pasta>\ops\app-launch.vbs"
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
ps1 = fso.BuildPath(scriptDir, "app-launch.ps1")

sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & ps1 & """", 0, False
