export const ALPINE_IMAGE = "docker.io/library/alpine:3.22";
export const ALPINE_MIRROR_IMAGE = "docker.1ms.run/library/alpine:3.22";
export const APK_MIRROR = "https://mirrors.tuna.tsinghua.edu.cn/alpine";

const VIM_DOC_TRIMMED =
  'test -z "$(find /usr/share/vim -type d -name doc -print -quit 2>/dev/null)"';

export const LANGUAGES = [
  {
    id: "shell",
    name: "Shell",
    image: "cq-dev-shell:cn",
    memoryMb: 128,
    packages: ["bash", "coreutils", "findutils", "grep", "sed", "git", "vim", "nano", "procps", "iproute2"],
    command: ["/bin/bash"],
    smoke: "command -v bash && command -v sort && command -v find && command -v ps && command -v ss && command -v ip && bash -c 'printf \"CQ_SHELL_OK\\n\"'",
    trimCheck: VIM_DOC_TRIMMED,
    expect: "CQ_SHELL_OK",
  },
  {
    id: "cpp",
    name: "C/C++",
    image: "cq-dev-cpp:cn",
    memoryMb: 256,
    packages: ["build-base", "cmake", "gdb", "git", "vim", "nano"],
    command: ["/bin/sh"],
    smoke: `cat >/tmp/main.cpp <<'EOF'
#include <iostream>
int main() { std::cout << "CQ_CPP_OK\\n"; }
EOF
g++ -std=c++17 /tmp/main.cpp -o /tmp/main && /tmp/main \
&& command -v ctest && command -v cpack && command -v lto-dump \
&& ctest --version >/dev/null && cpack --version >/dev/null && lto-dump --version >/dev/null`,
    trimCheck: `${VIM_DOC_TRIMMED} && test ! -d /usr/share/cmake/Help`,
    expect: "CQ_CPP_OK",
  },
  {
    id: "java",
    name: "Java",
    image: "cq-dev-java:cn",
    memoryMb: 512,
    packages: ["openjdk21-jdk", "git", "vim", "nano"],
    command: ["/bin/sh"],
    smoke: `cat >/tmp/Main.java <<'EOF'
public class Main { public static void main(String[] args) { System.out.println("CQ_JAVA_OK"); } }
EOF
javac --release 17 /tmp/Main.java && java -cp /tmp Main \
&& jlink --version && test -d "$JAVA_HOME/jmods" && test -f "$JAVA_HOME/lib/ct.sym"`,
    trimCheck: `${VIM_DOC_TRIMMED} && test ! -e /usr/lib/jvm/java-21-openjdk/lib/libawt_xawt.so && test ! -e /usr/lib/jvm/java-21-openjdk/lib/libfontmanager.so && test ! -e /usr/lib/libX11.so.6`,
    expect: "CQ_JAVA_OK",
  },
  {
    id: "python",
    name: "Python",
    image: "cq-dev-python:cn",
    memoryMb: 256,
    packages: ["python3", "py3-pip", "python3-dev", "build-base", "git", "vim", "nano"],
    command: ["/bin/sh"],
    smoke: `python3 -c 'print("CQ_PYTHON_OK")' && python3 -m pip --version \
&& command -v gcc && test -f "$(python3 -c 'import sysconfig; print(sysconfig.get_paths()["include"])')/Python.h"`,
    trimCheck: VIM_DOC_TRIMMED,
    expect: "CQ_PYTHON_OK",
  },
  {
    id: "javascript",
    name: "JavaScript",
    image: "cq-dev-javascript:cn",
    memoryMb: 256,
    packages: ["nodejs", "npm", "git", "vim", "nano"],
    command: ["/bin/sh"],
    smoke: "node -e 'console.log(\"CQ_JS_OK\")' && npm --version",
    trimCheck: VIM_DOC_TRIMMED,
    expect: "CQ_JS_OK",
  },
];

const aliases = new Map([
  ["sh", "shell"],
  ["c", "cpp"],
  ["c++", "cpp"],
  ["c-cpp", "cpp"],
  ["gcc", "cpp"],
  ["g++", "cpp"],
  ["jd", "java"],
  ["openjdk", "java"],
  ["py", "python"],
  ["js", "javascript"],
  ["node", "javascript"],
  ["nodejs", "javascript"],
]);

export function resolveLanguage(input) {
  const key = String(input ?? "").trim().toLowerCase();
  const id = aliases.get(key) ?? key;
  const language = LANGUAGES.find((item) => item.id === id);
  if (!language) throw new Error(`未知语言: ${input}；可选: ${LANGUAGES.map((item) => item.id).join(", ")}, all`);
  return language;
}

export function printLanguageList() {
  console.log("可用语言开发环境：");
  for (const [index, language] of LANGUAGES.entries()) {
    console.log(`  ${index + 1}. ${language.id.padEnd(10)} ${language.name.padEnd(10)} ${language.image}`);
    console.log(`     ${language.packages.join(", ")} · guest ${language.memoryMb} MiB`);
  }
}
