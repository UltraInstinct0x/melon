/*
 * Windows stand-in for the `claude` / `codex` programs of the fake agents (see README.md): the Core can only start a real
 * .exe, so this one runs `node.exe fake-<own name>.mjs <arguments>` with the same standard handles and exit code.
 * node.exe's path is the first line of node.path beside this program (else "node.exe" from PATH).
 * Built by build-launcher.sh.
 */
#include <windows.h>
#include <stdio.h>
#include <wchar.h>

int wmain(void) {
  wchar_t self[MAX_PATH], dir[MAX_PATH], name[MAX_PATH], node[MAX_PATH] = L"node.exe", file[MAX_PATH];
  GetModuleFileNameW(NULL, self, MAX_PATH);
  wcscpy_s(dir, MAX_PATH, self);
  wchar_t *slash = wcsrchr(dir, L'\\');
  if (!slash) return 90;
  wcscpy_s(name, MAX_PATH, slash + 1);
  *slash = 0;
  wchar_t *dot = wcsrchr(name, L'.');
  if (dot) *dot = 0;
  swprintf_s(file, MAX_PATH, L"%s\\node.path", dir);
  FILE *f = NULL;
  if (_wfopen_s(&f, file, L"r") == 0 && f) {
    char line[MAX_PATH * 3] = {0};
    if (fgets(line, sizeof line, f)) {
      size_t n = strlen(line);
      while (n && (line[n - 1] == '\n' || line[n - 1] == '\r' || line[n - 1] == ' ')) line[--n] = 0;
      if (n) MultiByteToWideChar(CP_UTF8, 0, line, -1, node, MAX_PATH);
    }
    fclose(f);
  }
  /* Our own arguments, after the program name. */
  wchar_t *cmdline = GetCommandLineW(), *args = cmdline;
  if (*args == L'"') { args++; while (*args && *args != L'"') args++; if (*args) args++; }
  else while (*args && *args != L' ') args++;
  size_t cap = wcslen(args) + MAX_PATH * 3 + 32;
  wchar_t *cmd = (wchar_t *)malloc(cap * sizeof(wchar_t));
  swprintf_s(cmd, cap, L"\"%s\" \"%s\\fake-%s.mjs\"%s", node, dir, name, args);
  STARTUPINFOW si = {sizeof si};
  si.dwFlags = STARTF_USESTDHANDLES;
  si.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
  si.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
  si.hStdError = GetStdHandle(STD_ERROR_HANDLE);
  PROCESS_INFORMATION pi;
  if (!CreateProcessW(NULL, cmd, NULL, NULL, TRUE, CREATE_NO_WINDOW, NULL, NULL, &si, &pi)) return 91;
  WaitForSingleObject(pi.hProcess, INFINITE);
  DWORD code = 1;
  GetExitCodeProcess(pi.hProcess, &code);
  return (int)code;
}
