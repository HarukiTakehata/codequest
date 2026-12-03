#!/bin/sh
# cq-inspector MVP agent. One HTTP request per BusyBox nc -e connection.
# Internal only: binds to the virtual NIC and requires the per-session bearer token.
set -u

TOKEN="${CQ_INSPECTOR_TOKEN:-}"
MAX_BODY="${CQ_INSPECTOR_MAX_BODY:-65536}"
TMP="${CQ_INSPECTOR_TMP:-/tmp/cq-inspector}"

mkdir -p "$TMP" 2>/dev/null || true

STATUS="200 OK"
OUT=""

json_escape() {
  awk 'BEGIN { ORS = "" } {
    gsub(/\\/, "\\\\")
    gsub(/"/, "\\\"")
    gsub(/\t/, "\\t")
    gsub(/\r/, "\\r")
    if (NR > 1) printf "\\n"
    printf "%s", $0
  }'
}

url_decode() {
  printf '%s' "$1" | sed 's/+/ /g' | sed 's/%/\\x/g' | xargs -0 printf '%b'
}

query_value() {
  key="$1"
  old_ifs="$IFS"
  IFS='&'
  for pair in ${QUERY_STRING:-}; do
    case "$pair" in
      "$key="*)
        IFS="$old_ifs"
        url_decode "${pair#*=}"
        return 0
        ;;
    esac
  done
  IFS="$old_ifs"
  return 1
}

form_value() {
  key="$1"
  old_ifs="$IFS"
  IFS='&'
  for pair in ${BODY:-}; do
    case "$pair" in
      "$key="*)
        IFS="$old_ifs"
        url_decode "${pair#*=}"
        return 0
        ;;
    esac
  done
  IFS="$old_ifs"
  return 1
}

safe_path() {
  case "$1" in
    /workspace|/workspace/*|/tmp|/tmp/*|/home/student|/home/student/*) ;;
    *) return 1 ;;
  esac
  case "/$1/" in
    *"/../"*) return 1 ;;
  esac
  return 0
}

kind_of() {
  if [ -L "$1" ]; then
    printf 'symlink'
  elif [ -d "$1" ]; then
    printf 'dir'
  elif [ -f "$1" ]; then
    printf 'file'
  elif [ -e "$1" ]; then
    printf 'other'
  fi
}

size_of() {
  if [ -f "$1" ]; then
    wc -c < "$1" 2>/dev/null | tr -d ' '
  else
    printf '0'
  fi
}

fail() {
  STATUS="$1"
  OUT="{\"error\":{\"code\":\"$2\",\"message\":\"$3\"}}"
}

read_http_request() {
  REQ_FILE="$TMP/request.$$"
  cat > "$REQ_FILE" 2>/dev/null || exit 0
  REQUEST_LINE="$(head -n 1 "$REQ_FILE" | tr -d '\r')"
  METHOD="${REQUEST_LINE%% *}"
  REST="${REQUEST_LINE#* }"
  TARGET="${REST%% *}"
  case "$TARGET" in
    *\?*)
      PATH_ONLY="${TARGET%%\?*}"
      QUERY_STRING="${TARGET#*\?}"
      ;;
    *)
      PATH_ONLY="$TARGET"
      QUERY_STRING=""
      ;;
  esac
  AUTH="$(awk '/^[Aa]uthorization:/ { sub(/^[Aa]uthorization:[ ]*/, ""); sub(/\r$/, ""); value = $0 } END { print value }' "$REQ_FILE")"
  CONTENT_LENGTH="$(awk '/^[Cc]ontent-[Ll]ength:/ { sub(/^[Cc]ontent-[Ll]ength:[ ]*/, ""); sub(/\r$/, ""); value = $0 } END { print value }' "$REQ_FILE")"
  case "$CONTENT_LENGTH" in
    ''|*[!0-9]*) CONTENT_LENGTH=0 ;;
  esac
  if [ "$CONTENT_LENGTH" -gt "$MAX_BODY" ]; then
    fail "413 Payload Too Large" "BODY_TOO_LARGE" "request body exceeds limit"
    rm -f "$REQ_FILE"
    return
  fi
  BODY="$(awk '
    BEGIN { body = 0 }
    {
      line = $0
      sub(/\r$/, "", line)
      if (body) { print line; next }
      if (line == "") { body = 1 }
    }
  ' "$REQ_FILE")"
  rm -f "$REQ_FILE"
}

dispatch() {
  ACTION="$(query_value action || true)"
  if [ -z "$ACTION" ]; then
    fail "400 Bad Request" "INVALID_ARGUMENT" "missing action"
    return
  fi

  case "$ACTION" in
    health)
      OUT='{"ok":true,"version":"0.1.0"}'
      ;;

    stat)
      PATH_VALUE="$(query_value path || true)"
      if ! safe_path "$PATH_VALUE"; then
        fail "403 Forbidden" "PATH_DENIED" "path is outside the allowed roots"
        return
      fi
      ESCAPED_PATH="$(printf '%s' "$PATH_VALUE" | json_escape)"
      if [ ! -e "$PATH_VALUE" ]; then
        OUT="{\"path\":\"$ESCAPED_PATH\",\"exists\":false}"
        return
      fi
      KIND="$(kind_of "$PATH_VALUE")"
      SIZE="$(size_of "$PATH_VALUE")"
      MODE="$(stat -c %a "$PATH_VALUE" 2>/dev/null || true)"
      MTIME="$(stat -c %Y "$PATH_VALUE" 2>/dev/null || printf '0')"
      OUT="{\"path\":\"$ESCAPED_PATH\",\"exists\":true,\"kind\":\"$KIND\",\"size\":$SIZE,\"mode\":\"$MODE\",\"mtimeMs\":${MTIME}000}"
      ;;

    list)
      DIR="$(query_value path || true)"
      if ! safe_path "$DIR" || [ ! -d "$DIR" ]; then
        fail "403 Forbidden" "PATH_DENIED" "directory is unavailable"
        return
      fi
      ESCAPED_DIR="$(printf '%s' "$DIR" | json_escape)"
      OUT="{\"path\":\"$ESCAPED_DIR\",\"entries\":["
      FIRST=1
      for ENTRY in "$DIR"/* "$DIR"/.[!.]* "$DIR"/..?*; do
        [ -e "$ENTRY" ] || continue
        NAME="$(basename "$ENTRY")"
        ESCAPED_NAME="$(printf '%s' "$NAME" | json_escape)"
        KIND="$(kind_of "$ENTRY")"
        SIZE="$(size_of "$ENTRY")"
        if [ "$FIRST" = "1" ]; then
          FIRST=0
        else
          OUT="$OUT,"
        fi
        OUT="$OUT{\"name\":\"$ESCAPED_NAME\",\"kind\":\"$KIND\",\"size\":$SIZE}"
      done
      OUT="$OUT]}"
      ;;

    read)
      FILE="$(query_value path || true)"
      MAX_BYTES="$(query_value maxBytes || true)"
      [ -n "$MAX_BYTES" ] || MAX_BYTES=65536
      if ! safe_path "$FILE" || [ ! -f "$FILE" ]; then
        fail "403 Forbidden" "PATH_DENIED" "file is unavailable"
        return
      fi
      SIZE="$(size_of "$FILE")"
      TRUNCATED=false
      if [ "$SIZE" -gt "$MAX_BYTES" ]; then TRUNCATED=true; fi
      CONTENT="$(head -c "$MAX_BYTES" "$FILE" | base64 | tr -d '\n')"
      OUT="{\"path\":\"$(printf '%s' "$FILE" | json_escape)\",\"size\":$SIZE,\"truncated\":$TRUNCATED,\"contentBase64\":\"$CONTENT\"}"
      ;;

    ports)
      OUT='{"ports":['
      FIRST=1
      for TABLE in /proc/net/tcp /proc/net/tcp6; do
        [ -r "$TABLE" ] || continue
        while read -r LINE; do
          case "$LINE" in
            *" local_address "*) continue ;;
          esac
          set -- $LINE
          [ "$#" -ge 4 ] || continue
          [ "$4" = "0A" ] || continue
          LOCAL="$2"
          HEX_PORT="${LOCAL##*:}"
          PORT=$((0x$HEX_PORT))
          if [ "$FIRST" = "1" ]; then
            FIRST=0
          else
            OUT="$OUT,"
          fi
          OUT="$OUT{\"protocol\":\"tcp\",\"address\":\"0.0.0.0\",\"port\":$PORT,\"state\":\"listen\"}"
        done < "$TABLE"
      done
      for TABLE in /proc/net/udp /proc/net/udp6; do
        [ -r "$TABLE" ] || continue
        while read -r LINE; do
          case "$LINE" in
            *" local_address "*) continue ;;
          esac
          set -- $LINE
          [ "$#" -ge 4 ] || continue
          [ "$4" = "07" ] || continue
          LOCAL="$2"
          HEX_PORT="${LOCAL##*:}"
          PORT=$((0x$HEX_PORT))
          if [ "$FIRST" = "1" ]; then
            FIRST=0
          else
            OUT="$OUT,"
          fi
          OUT="$OUT{\"protocol\":\"udp\",\"address\":\"0.0.0.0\",\"port\":$PORT,\"state\":\"listen\"}"
        done < "$TABLE"
      done
      OUT="$OUT]}"
      ;;

    processes)
      OUT='{"processes":['
      FIRST=1
      for DIR in /proc/[0-9]*; do
        [ -d "$DIR" ] || continue
        PID="${DIR##*/}"
        COMM="$(cat "$DIR/comm" 2>/dev/null || true)"
        CMD="$(tr '\000' ' ' < "$DIR/cmdline" 2>/dev/null || true)"
        if [ "$FIRST" = "1" ]; then
          FIRST=0
        else
          OUT="$OUT,"
        fi
        OUT="$OUT{\"pid\":$PID,\"command\":\"$(printf '%s' "$CMD" | json_escape)\",\"name\":\"$(printf '%s' "$COMM" | json_escape)\"}"
      done
      OUT="$OUT]}"
      ;;

    exec)
      CMD64="$(form_value cmd64 || true)"
      STDIN64="$(form_value stdin64 || true)"
      CWD="$(form_value cwd || true)"
      TIMEOUT_MS="$(form_value timeoutMs || true)"
      MAX_OUT="$(form_value maxStdoutBytes || true)"
      MAX_ERR="$(form_value maxStderrBytes || true)"
      if [ -z "$CMD64" ]; then
        fail "400 Bad Request" "INVALID_ARGUMENT" "missing cmd64"
        return
      fi
      [ -n "$TIMEOUT_MS" ] || TIMEOUT_MS=10000
      [ -n "$MAX_OUT" ] || MAX_OUT=1048576
      [ -n "$MAX_ERR" ] || MAX_ERR=1048576
      IN="$TMP/exec-in.$$"
      OUT_FILE="$TMP/exec-out.$$"
      ERR_FILE="$TMP/exec-err.$$"
      if [ -n "$STDIN64" ]; then
        printf '%s' "$STDIN64" | base64 -d > "$IN" 2>/dev/null || : > "$IN"
      else
        : > "$IN"
      fi
      CMD="$(printf '%s' "$CMD64" | base64 -d 2>/dev/null || true)"
      if [ -n "$CWD" ] && safe_path "$CWD"; then
        cd "$CWD" 2>/dev/null || true
      fi
      TIMEOUT_SEC=$(( (TIMEOUT_MS + 999) / 1000 ))
      STARTED="$(date +%s)"
      busybox timeout "${TIMEOUT_SEC}s" /bin/sh -c "$CMD" < "$IN" > "$OUT_FILE" 2> "$ERR_FILE"
      CODE=$?
      FINISHED="$(date +%s)"
      DURATION_MS=$(( (FINISHED - STARTED) * 1000 ))
      TIMED_OUT=false
      case "$CODE" in
        124|143|137) TIMED_OUT=true ;;
      esac
      OUT_SIZE="$(size_of "$OUT_FILE")"
      ERR_SIZE="$(size_of "$ERR_FILE")"
      OUT_TRUNC=false
      ERR_TRUNC=false
      if [ "$OUT_SIZE" -gt "$MAX_OUT" ]; then OUT_TRUNC=true; fi
      if [ "$ERR_SIZE" -gt "$MAX_ERR" ]; then ERR_TRUNC=true; fi
      OUT64="$(head -c "$MAX_OUT" "$OUT_FILE" | base64 | tr -d '\n')"
      ERR64="$(head -c "$MAX_ERR" "$ERR_FILE" | base64 | tr -d '\n')"
      OUT="{\"stdoutBase64\":\"$OUT64\",\"stderrBase64\":\"$ERR64\",\"exitCode\":$CODE,\"timedOut\":$TIMED_OUT,\"stdoutTruncated\":$OUT_TRUNC,\"stderrTruncated\":$ERR_TRUNC,\"durationMs\":$DURATION_MS}"
      rm -f "$IN" "$OUT_FILE" "$ERR_FILE"
      ;;

    import)
      TARGET="$(form_value path || true)"
      CONTENT64="$(form_value content64 || true)"
      MKDIRP="$(form_value mkdirp || true)"
      OVERWRITE="$(form_value overwrite || true)"
      if ! safe_path "$TARGET"; then
        fail "403 Forbidden" "PATH_DENIED" "path is outside the allowed roots"
        return
      fi
      if [ -e "$TARGET" ] && [ "$OVERWRITE" != "1" ]; then
        fail "409 Conflict" "ALREADY_EXISTS" "file already exists"
        return
      fi
      if [ "$MKDIRP" = "1" ]; then
        mkdir -p "$(dirname "$TARGET")" 2>/dev/null || true
      fi
      printf '%s' "$CONTENT64" | base64 -d > "$TARGET" 2>/dev/null || { fail "500 Internal Server Error" "WRITE_FAILED" "cannot write file"; return; }
      OUT="{\"ok\":true,\"path\":\"$(printf '%s' "$TARGET" | json_escape)\"}"
      ;;

    export)
      SOURCE="$(query_value path || true)"
      if ! safe_path "$SOURCE" || [ ! -f "$SOURCE" ]; then
        fail "403 Forbidden" "PATH_DENIED" "file is unavailable"
        return
      fi
      SIZE="$(size_of "$SOURCE")"
      CONTENT="$(base64 "$SOURCE" | tr -d '\n')"
      OUT="{\"path\":\"$(printf '%s' "$SOURCE" | json_escape)\",\"size\":$SIZE,\"format\":\"raw-base64\",\"contentBase64\":\"$CONTENT\"}"
      ;;

    *)
      fail "404 Not Found" "NOT_FOUND" "unknown inspector action"
      ;;
  esac
}

read_http_request

if [ -z "$TOKEN" ] || [ "$AUTH" != "Bearer $TOKEN" ]; then
  fail "401 Unauthorized" "UNAUTHORIZED" "missing or invalid inspector token"
else
  dispatch
fi

BODY_LENGTH=$(printf '%s' "$OUT" | wc -c | tr -d ' ')
printf 'HTTP/1.1 %s\r\nContent-Type: application/json\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: %s\r\n\r\n%s' \
  "$STATUS" "$BODY_LENGTH" "$OUT"
