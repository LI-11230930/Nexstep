; Nexstep NSIS custom installer hook: optional Edge Companion Extension setup
!macro customInstall
  IfSilent skip_edge_ext
  MessageBox MB_YESNO|MB_ICONQUESTION "是否同时配置「Nexstep Edge 伴侣扩展」？（可选附属插件：支持在 Edge 当前招聘页一键采集岗位与网申表单回填）" IDYES install_edge_ext IDNO skip_edge_ext
  install_edge_ext:
    CreateDirectory "$INSTDIR\Nexstep-Edge-Extension"
    CopyFiles /SILENT "$INSTDIR\resources\extensions\job_auto_collector\*.*" "$INSTDIR\Nexstep-Edge-Extension"
    ExecShell "open" "$INSTDIR\Nexstep-Edge-Extension"
    ExecShell "open" "msedge.exe" "edge://extensions"
  skip_edge_ext:
!macroend
