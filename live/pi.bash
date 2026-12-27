# Only bare, interactive pi uses the session picker. `command pi` bypasses this function.
pi() {
    if [[ $- == *i* && $# == 0 && -t 0 && -t 1 && -z ${PI_LIVE:-} ]]; then
        "${BASH_SOURCE[0]%/*}/../pi-live"
    else
        command pi "$@"
    fi
}
